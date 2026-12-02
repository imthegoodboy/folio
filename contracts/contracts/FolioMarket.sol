// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {HybridTx} from "./HybridTx.sol";
import {IFolioMarket} from "./IFolioMarket.sol";

/// QoreChain PQC precompiles (active on the qorechain-diana testnet).
interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey);
}

/// @title FolioMarket: escrow, listings and licence deliveries for Folio
/// @notice Sell and share files that only the buyer can open. The files and
///         their keys live off chain (sealed with ML-KEM-1024); this contract
///         holds the payments in escrow and records who bought what, which
///         licence was delivered to which Folio key, disputes and payouts.
///
///         Identity: an owner (QoreX account) links Folio keys (browser or bot
///         accounts) with a hybrid-signed native transaction whose ML-DSA-87
///         signature this contract checks (`HybridTx` + `pqcVerify`). Every
///         call from a Folio key carries a one-time ML-DSA-87 signed intent
///         (QoreSign message format, see IFolioMarket) checked against the
///         key registered on chain (`pqcKeyStatus`).
///
///         Money: `buy` escrows the exact price. Delivery within the delivery
///         window starts the dispute window (or releases at once without one);
///         after it, or on the buyer's confirmation, the seller is credited.
///         Undelivered purchases can be refunded by anyone after the delivery
///         window. An arbiter chosen by the seller splits disputed prices.
///         Credits are pulled with `withdraw(owner)`, which only ever pays `owner`.
///
///         There is no admin, owner, pause, fee or upgrade path.
contract FolioMarket is IFolioMarket, ReentrancyGuard {
    // ───────────────────────────── Storage layouts ─────────────────────────────

    /// Three slots. `Listing` (the view) keeps the specification's field order.
    struct ListingRecord {
        // slot 0
        address seller;
        uint32 version;
        uint32 supply;
        uint32 sold;
        // slot 1
        address arbiter;
        uint32 deliveryWindow;
        uint32 disputeWindow;
        bool active;
        // slot 2
        uint128 price;
        uint64 createdAt;
    }

    /// Five slots; the seller is read from the listing (it never changes).
    /// `buy` writes slots 0-2, the first delivery slots 1, 3 and 4.
    struct PurchaseRecord {
        // slot 0
        address buyer;
        uint64 paidAt;
        uint32 version;
        // slot 1
        address recipient;
        uint64 deliveredAt;
        Status status;
        uint16 buyerBps;
        // slot 2
        uint128 price;
        uint64 listingId;
        // slot 3
        address deliverer;
        // slot 4
        bytes32 envelopeHash;
    }

    // ───────────────────────────── Constants ─────────────────────────────

    /// @notice QoreSign message domain: every signed intent starts with it.
    string public constant MESSAGE_DOMAIN = "qorechain-msg-v1|";
    /// @notice The pqcVerify precompile.
    address public constant PQC_VERIFY = address(0x0a01);
    /// @notice The pqcKeyStatus precompile.
    address public constant PQC_KEY_STATUS = address(0x0a02);
    /// @notice Algorithm id of ML-DSA-87 in the PQC module.
    uint8 public constant ALG_ML_DSA_87 = 1;
    /// @notice FIPS 204: every ML-DSA-87 public key is exactly this long.
    uint256 public constant ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
    /// @notice FIPS 204: every ML-DSA-87 signature is exactly this long.
    uint256 public constant ML_DSA_87_SIGNATURE_BYTES = 4627;
    /// @notice Shortest delivery window a listing may set.
    uint32 public constant MIN_DELIVERY_WINDOW = 60;
    /// @notice Longest delivery window a listing may set.
    uint32 public constant MAX_DELIVERY_WINDOW = 7 days;
    /// @notice Longest dispute window a listing may set.
    uint32 public constant MAX_DISPUTE_WINDOW = 30 days;
    /// @notice Furthest an intent's deadline may lie after the current block time.
    uint256 public constant MAX_INTENT_AHEAD = 1 hours;
    /// @notice Most owners one share may name.
    uint256 public constant MAX_SHARE_RECIPIENTS = 32;
    /// @notice 100% in basis points.
    uint16 public constant BPS = 10_000;
    /// @notice Longest native chain id accepted by the constructor, in bytes.
    uint256 public constant MAX_CHAIN_ID_BYTES = 48;

    bytes private constant PREFIX = "folio:v1:";

    // ───────────────────────────── Storage ─────────────────────────────

    /// @notice The QoreChain native chain id every signature is bound to ("qorechain-diana" on testnet).
    string public nativeChainId;

    /// @notice The Folio key linked last by each owner (0 after it is unlinked).
    mapping(address owner => address account) public latestAccount;
    /// @notice The next intent nonce of each Folio key.
    mapping(address account => uint256) public nonces;
    /// @notice Deliverers (bot Folio keys) each seller allowed explicitly.
    mapping(address seller => mapping(address deliverer => bool)) public deliverers;
    /// @notice Wei each owner can withdraw.
    mapping(address owner => uint256) public credit;
    /// @notice Owner proofs already used, keyed on keccak256 of the bytes the
    ///         owner's ML-DSA-87 key signed (the classical signature, and so
    ///         the transaction hash, can be varied by a relayer).
    mapping(bytes32 proofId => bool) public proofUsed;

    mapping(address account => AccountInfo) private _accounts;
    mapping(uint256 listingId => ListingRecord) private _listings;
    mapping(uint256 listingId => mapping(uint32 version => Version)) private _versions;
    mapping(uint256 purchaseId => PurchaseRecord) private _purchases;
    /// The buyer's live purchase of a listing (0 = none, or refunded); read through activePurchase().
    mapping(uint256 listingId => mapping(address buyer => uint256 purchaseId)) private _activePurchase;

    // One slot of counters, one for the volume.
    uint64 private _listingCount;
    uint64 private _purchaseCount;
    uint64 private _shareCount;
    uint64 private _deliveredCount;
    uint256 private _volume;

    /// @param nativeChainId_ The QoreChain native chain id ("qorechain-diana" on testnet).
    ///        Letters, digits, ".", "_" and "-" only, like QoreSign requires:
    ///        "|" separates the fields of a signed message and must never appear in it.
    constructor(string memory nativeChainId_) {
        _checkChainId(bytes(nativeChainId_));
        nativeChainId = nativeChainId_;
    }

    // ───────────────────────────── Accounts ─────────────────────────────

    /// @inheritdoc IFolioMarket
    function linkAccount(address owner, bytes calldata body, bytes calldata authInfo, bytes calldata classicalSig)
        external
        nonReentrant
    {
        if (owner == address(0)) revert ZeroOwner();
        if (owner == msg.sender) revert SelfLink(msg.sender);
        AccountInfo storage acc = _accounts[msg.sender];
        address current = acc.owner;
        if (current != address(0) && current != owner) revert AccountLinkedToOtherOwner(msg.sender, current);
        // Unlinking is final: link proofs are public on chain, so an unused one
        // must never let a key back in once its owner cut it off.
        if (current != address(0) && !acc.active) revert AccountRevoked(msg.sender);
        if (_accounts[owner].owner != address(0)) revert OwnerIsLinkedAccount(owner);
        // The Folio key signs every later intent with its own registered key.
        _registeredKey(msg.sender);

        bytes32 nativeTx = _authenticateOwner(owner, _memo("link:", msg.sender), body, authInfo, classicalSig);

        acc.owner = owner;
        acc.linkedAt = uint64(block.timestamp);
        acc.active = true;
        latestAccount[owner] = msg.sender;
        emit AccountLinked(owner, msg.sender, nativeTx);
    }

    /// @inheritdoc IFolioMarket
    function unlinkAccount(
        address account,
        address owner,
        bytes calldata body,
        bytes calldata authInfo,
        bytes calldata classicalSig
    ) external nonReentrant {
        AccountInfo storage acc = _accounts[account];
        if (owner == address(0) || acc.owner != owner) revert NotAccountOwner(account, owner);
        if (!acc.active) revert AccountNotActive(account);

        bytes32 nativeTx = _authenticateOwner(owner, _memo("unlink:", account), body, authInfo, classicalSig);

        acc.active = false;
        if (latestAccount[owner] == account) delete latestAccount[owner];
        emit AccountUnlinked(owner, account, nativeTx);
    }

    /// @inheritdoc IFolioMarket
    function setDeliverer(address deliverer, bool allowed, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        nonReentrant
    {
        _useIntent(nonce, deadline, sig);
        address seller = _ownerOf(msg.sender);
        if (deliverer == address(0)) revert ZeroDeliverer();
        if (allowed) {
            _registeredKey(deliverer);
            AccountInfo storage d = _accounts[deliverer];
            if (d.owner != address(0) && !d.active) revert AccountRevoked(deliverer);
        }

        _verifyIntent(bytes.concat(_head("deliverer", nonce, deadline), "|", _addr(deliverer), "|", _bool(allowed)), sig);

        deliverers[seller][deliverer] = allowed;
        emit DelivererSet(seller, deliverer, allowed);
    }

    // ───────────────────────────── Listings ─────────────────────────────

    /// @inheritdoc IFolioMarket
    function createListing(ListingInput calldata input, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        nonReentrant
        returns (uint256 listingId)
    {
        _useIntent(nonce, deadline, sig);
        address seller = _ownerOf(msg.sender);
        _checkTerms(input, seller);

        _verifyIntent(
            bytes.concat(
                _head("list", nonce, deadline),
                bytes.concat("|", _uint(input.price), "|", _uint(input.supply), "|", _uint(input.deliveryWindow)),
                bytes.concat("|", _uint(input.disputeWindow), "|", _addr(input.arbiter)),
                bytes.concat("|", _b32(input.contentRoot), "|", _b32(input.keyCommitment), "|", _b32(input.metaHash))
            ),
            sig
        );

        listingId = ++_listingCount;
        ListingRecord storage l = _listings[listingId];
        l.seller = seller;
        l.version = 1;
        l.supply = input.supply;
        l.arbiter = input.arbiter;
        l.deliveryWindow = input.deliveryWindow;
        l.disputeWindow = input.disputeWindow;
        l.active = true;
        l.price = input.price;
        l.createdAt = uint64(block.timestamp);
        _versions[listingId][1] = Version({
            contentRoot: input.contentRoot,
            keyCommitment: input.keyCommitment,
            metaHash: input.metaHash,
            publishedAt: uint64(block.timestamp)
        });

        emit ListingCreated(listingId, seller, input.price, input.metaHash);
        emit VersionPublished(listingId, 1, input.contentRoot, input.keyCommitment, input.metaHash);
    }

    /// @inheritdoc IFolioMarket
    function updateListing(
        uint256 listingId,
        uint128 price,
        uint32 supply,
        bool active,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external nonReentrant {
        _useIntent(nonce, deadline, sig);
        ListingRecord storage l = _listing(listingId);
        _requireSeller(l.seller);
        uint32 sold = l.sold;
        if (supply != 0 && supply < sold) revert SupplyBelowSold(supply, sold);

        _verifyIntent(
            bytes.concat(
                _head("update", nonce, deadline),
                "|",
                _uint(listingId),
                "|",
                _uint(price),
                "|",
                _uint(supply),
                "|",
                _bool(active)
            ),
            sig
        );

        l.price = price;
        l.supply = supply;
        l.active = active;
        emit ListingUpdated(listingId, price, supply, active);
    }

    /// @inheritdoc IFolioMarket
    function publishVersion(
        uint256 listingId,
        bytes32 contentRoot,
        bytes32 keyCommitment,
        bytes32 metaHash,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external nonReentrant returns (uint32 version) {
        _useIntent(nonce, deadline, sig);
        ListingRecord storage l = _listing(listingId);
        _requireSeller(l.seller);
        if (contentRoot == 0 || keyCommitment == 0 || metaHash == 0) revert ZeroHash();

        _verifyIntent(
            bytes.concat(
                _head("version", nonce, deadline),
                bytes.concat("|", _uint(listingId), "|", _b32(contentRoot)),
                bytes.concat("|", _b32(keyCommitment), "|", _b32(metaHash))
            ),
            sig
        );

        version = l.version + 1;
        l.version = version;
        _versions[listingId][version] = Version({
            contentRoot: contentRoot,
            keyCommitment: keyCommitment,
            metaHash: metaHash,
            publishedAt: uint64(block.timestamp)
        });
        emit VersionPublished(listingId, version, contentRoot, keyCommitment, metaHash);
    }

    // ───────────────────────────── Purchases ─────────────────────────────

    /// @inheritdoc IFolioMarket
    function buy(uint256 listingId, uint32 version, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        payable
        nonReentrant
        returns (uint256 purchaseId)
    {
        _useIntent(nonce, deadline, sig);
        address buyer = _ownerOf(msg.sender);
        ListingRecord storage l = _listing(listingId);
        if (!l.active) revert ListingInactive(listingId);
        uint128 price = l.price;
        if (msg.value != price) revert PriceMismatch(price, msg.value);
        uint32 current = l.version;
        if (version != current) revert VersionMismatch(version, current);
        uint32 supply = l.supply;
        uint32 sold = l.sold;
        if (supply != 0 && sold >= supply) revert SoldOut(listingId, supply);
        address seller = l.seller;
        if (buyer == seller) revert SelfPurchase(buyer);
        if (buyer == l.arbiter) revert BuyerIsArbiter(buyer);
        uint256 live = _activePurchase[listingId][buyer];
        if (live != 0) revert AlreadyPurchased(listingId, live);

        _verifyIntent(
            bytes.concat(
                _head("buy", nonce, deadline), "|", _uint(listingId), "|", _uint(msg.value), "|", _uint(version)
            ),
            sig
        );

        purchaseId = ++_purchaseCount;
        PurchaseRecord storage p = _purchases[purchaseId];
        p.buyer = buyer;
        p.paidAt = uint64(block.timestamp);
        p.version = version;
        p.recipient = msg.sender;
        p.status = Status.Paid;
        p.price = price;
        p.listingId = uint64(listingId); // ids come from a uint64 counter
        l.sold = sold + 1;
        _activePurchase[listingId][buyer] = purchaseId;
        _volume += price;

        emit Purchased(purchaseId, listingId, buyer, msg.sender, seller, price, version);
    }

    /// @inheritdoc IFolioMarket
    function deliver(
        uint256 purchaseId,
        address recipient,
        uint32 version,
        bytes32 envelopeHash,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external nonReentrant {
        _useIntent(nonce, deadline, sig);
        PurchaseRecord storage p = _purchase(purchaseId);
        ListingRecord storage l = _listings[p.listingId];
        address seller = l.seller;
        if (!_isDeliverer(seller, msg.sender)) revert NotDeliverer(msg.sender, seller);

        Status status = p.status;
        bool first = status == Status.Paid;
        if (first) {
            uint256 closedAt = uint256(p.paidAt) + l.deliveryWindow;
            // slither-disable-next-line timestamp -- minutes-to-days windows; validator drift is irrelevant
            if (block.timestamp > closedAt) revert DeliveryWindowClosed(purchaseId, closedAt);
        } else if (
            !(
                status == Status.Delivered || status == Status.Disputed || status == Status.Released
                    || (status == Status.Resolved && p.buyerBps < BPS)
            )
        ) {
            revert NotDeliverable(purchaseId, status);
        }

        address buyer = p.buyer;
        AccountInfo storage r = _accounts[recipient];
        if (!r.active || r.owner != buyer) revert RecipientNotBuyerAccount(recipient, buyer);
        uint32 latest = l.version;
        if (version > latest) revert VersionNotPublished(version, latest);
        uint32 minimum = p.version;
        if (version < minimum) revert VersionTooOld(version, minimum);
        if (envelopeHash == 0) revert ZeroHash();

        _verifyIntent(
            bytes.concat(
                _head("deliver", nonce, deadline),
                bytes.concat("|", _uint(purchaseId), "|", _addr(recipient)),
                bytes.concat("|", _uint(version), "|", _b32(envelopeHash))
            ),
            sig
        );

        p.version = version;
        bool released = false;
        if (first) {
            p.deliveredAt = uint64(block.timestamp);
            p.deliverer = msg.sender;
            p.envelopeHash = envelopeHash;
            ++_deliveredCount;
            released = l.disputeWindow == 0;
            p.status = released ? Status.Released : Status.Delivered;
        }
        emit Delivered(purchaseId, recipient, msg.sender, version, envelopeHash, first);
        if (released) _creditSeller(purchaseId, seller, p.price);
    }

    /// @inheritdoc IFolioMarket
    function confirm(uint256 purchaseId, uint256 nonce, uint64 deadline, bytes calldata sig) external nonReentrant {
        _useIntent(nonce, deadline, sig);
        PurchaseRecord storage p = _purchase(purchaseId);
        _requireBuyer(p.buyer);
        Status status = p.status;
        if (status != Status.Delivered) revert NotDelivered(purchaseId, status);

        _verifyIntent(bytes.concat(_head("confirm", nonce, deadline), "|", _uint(purchaseId)), sig);

        p.status = Status.Released;
        emit Confirmed(purchaseId);
        _creditSeller(purchaseId, _listings[p.listingId].seller, p.price);
    }

    /// @inheritdoc IFolioMarket
    function dispute(uint256 purchaseId, bytes32 reasonHash, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        nonReentrant
    {
        _useIntent(nonce, deadline, sig);
        PurchaseRecord storage p = _purchase(purchaseId);
        _requireBuyer(p.buyer);
        uint256 listingId = p.listingId;
        ListingRecord storage l = _listings[listingId];
        if (l.arbiter == address(0)) revert NoArbiter(listingId);
        Status status = p.status;
        if (status != Status.Delivered) revert NotDelivered(purchaseId, status);
        uint256 closedAt = uint256(p.deliveredAt) + l.disputeWindow;
        // slither-disable-next-line timestamp -- days-scale window
        if (block.timestamp >= closedAt) revert DisputeWindowClosed(purchaseId, closedAt);

        _verifyIntent(
            bytes.concat(_head("dispute", nonce, deadline), "|", _uint(purchaseId), "|", _b32(reasonHash)), sig
        );

        p.status = Status.Disputed;
        emit Disputed(purchaseId, reasonHash);
    }

    /// @inheritdoc IFolioMarket
    function resolve(uint256 purchaseId, uint16 buyerBps, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        nonReentrant
    {
        _useIntent(nonce, deadline, sig);
        PurchaseRecord storage p = _purchase(purchaseId);
        uint256 listingId = p.listingId;
        ListingRecord storage l = _listings[listingId];
        address arbiter = l.arbiter;
        address caller = _ownerOf(msg.sender);
        if (caller != arbiter) revert NotArbiter(msg.sender, arbiter);
        Status status = p.status;
        if (status != Status.Disputed) revert NotDisputed(purchaseId, status);
        if (buyerBps > BPS) revert BpsOutOfRange(buyerBps);

        _verifyIntent(
            bytes.concat(_head("resolve", nonce, deadline), "|", _uint(purchaseId), "|", _uint(buyerBps)), sig
        );

        uint256 price = p.price;
        uint256 toBuyer = (price * buyerBps) / BPS;
        address buyer = p.buyer;
        p.status = Status.Resolved;
        p.buyerBps = buyerBps;
        if (buyerBps == BPS) _freeCopy(l, listingId, buyer);
        credit[buyer] += toBuyer;
        credit[l.seller] += price - toBuyer;
        emit Resolved(purchaseId, buyerBps);
    }

    /// @inheritdoc IFolioMarket
    function release(uint256 purchaseId) external nonReentrant {
        PurchaseRecord storage p = _purchase(purchaseId);
        Status status = p.status;
        if (status != Status.Delivered) revert NotDelivered(purchaseId, status);
        ListingRecord storage l = _listings[p.listingId];
        uint256 closesAt = uint256(p.deliveredAt) + l.disputeWindow;
        // slither-disable-next-line timestamp -- days-scale window
        if (block.timestamp < closesAt) revert DisputeWindowOpen(purchaseId, closesAt);

        p.status = Status.Released;
        _creditSeller(purchaseId, l.seller, p.price);
    }

    /// @inheritdoc IFolioMarket
    function refund(uint256 purchaseId) external nonReentrant {
        PurchaseRecord storage p = _purchase(purchaseId);
        Status status = p.status;
        if (status != Status.Paid) revert NotPaid(purchaseId, status);
        uint256 listingId = p.listingId;
        ListingRecord storage l = _listings[listingId];
        uint256 closesAt = uint256(p.paidAt) + l.deliveryWindow;
        // slither-disable-next-line timestamp -- minutes-to-days window
        if (block.timestamp <= closesAt) revert DeliveryWindowOpen(purchaseId, closesAt);

        _refundBuyer(p, l, purchaseId, listingId, false);
    }

    /// @inheritdoc IFolioMarket
    function cancelPurchase(uint256 purchaseId, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        nonReentrant
    {
        _useIntent(nonce, deadline, sig);
        PurchaseRecord storage p = _purchase(purchaseId);
        uint256 listingId = p.listingId;
        ListingRecord storage l = _listings[listingId];
        _requireSeller(l.seller);
        Status status = p.status;
        if (status != Status.Paid && status != Status.Delivered) revert NotCancellable(purchaseId, status);

        _verifyIntent(bytes.concat(_head("cancel", nonce, deadline), "|", _uint(purchaseId)), sig);

        _refundBuyer(p, l, purchaseId, listingId, true);
    }

    /// @inheritdoc IFolioMarket
    function withdraw(address owner) external nonReentrant {
        uint256 amount = credit[owner];
        if (amount == 0) revert NothingToWithdraw(owner);
        credit[owner] = 0;
        emit Withdrawn(owner, amount);

        bool ok;
        // A plain value call that copies no return data, so a receiver cannot
        // make the caller pay for a large revert reason.
        // slither-disable-next-line low-level-calls,arbitrary-send-eth -- pays only `owner` its own credit
        assembly ("memory-safe") {
            ok := call(gas(), owner, amount, 0, 0, 0, 0)
        }
        if (!ok) revert TransferFailed(owner, amount);
    }

    // ───────────────────────────── Sharing ─────────────────────────────

    /// @inheritdoc IFolioMarket
    function share(
        address[] calldata recipients,
        bytes32 envelopeHash,
        bytes32 contentRoot,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external nonReentrant returns (uint256 shareId) {
        _useIntent(nonce, deadline, sig);
        address from = _ownerOf(msg.sender);
        uint256 n = recipients.length;
        if (n == 0 || n > MAX_SHARE_RECIPIENTS) revert BadRecipientCount(n);
        if (envelopeHash == 0 || contentRoot == 0) revert ZeroHash();
        for (uint256 i = 0; i < n; ++i) {
            address to = recipients[i];
            if (to == address(0)) revert ZeroRecipient(i);
            // Shares go to owners; the envelope is sealed to the owner's Folio keys.
            if (_accounts[to].owner != address(0)) revert RecipientIsLinkedAccount(to);
            for (uint256 j = 0; j < i; ++j) {
                if (recipients[j] == to) revert DuplicateRecipient(to);
            }
        }

        _verifyIntent(
            bytes.concat(
                _head("share", nonce, deadline),
                bytes.concat("|", _b32(keccak256(abi.encodePacked(recipients)))),
                bytes.concat("|", _b32(envelopeHash), "|", _b32(contentRoot))
            ),
            sig
        );

        shareId = ++_shareCount;
        for (uint256 i = 0; i < n; ++i) {
            emit Shared(shareId, from, recipients[i], msg.sender, envelopeHash, contentRoot);
        }
    }

    // ───────────────────────────── Views ─────────────────────────────

    /// @inheritdoc IFolioMarket
    function accounts(address account) external view returns (AccountInfo memory) {
        return _accounts[account];
    }

    /// @inheritdoc IFolioMarket
    function isDeliverer(address seller, address account) external view returns (bool) {
        return _isDeliverer(seller, account);
    }

    /// @inheritdoc IFolioMarket
    function getListing(uint256 listingId) external view returns (Listing memory) {
        ListingRecord storage l = _listing(listingId);
        return Listing({
            seller: l.seller,
            price: l.price,
            version: l.version,
            supply: l.supply,
            sold: l.sold,
            deliveryWindow: l.deliveryWindow,
            disputeWindow: l.disputeWindow,
            arbiter: l.arbiter,
            active: l.active,
            createdAt: l.createdAt
        });
    }

    /// @inheritdoc IFolioMarket
    function getVersion(uint256 listingId, uint32 version) external view returns (Version memory) {
        uint32 latest = _listing(listingId).version;
        // Versions 1..latest are the only ones ever written.
        if (version == 0 || version > latest) revert UnknownVersion(listingId, version);
        return _versions[listingId][version];
    }

    /// @inheritdoc IFolioMarket
    function getPurchase(uint256 purchaseId) external view returns (Purchase memory) {
        PurchaseRecord storage p = _purchase(purchaseId);
        return Purchase({
            listingId: p.listingId,
            buyer: p.buyer,
            recipient: p.recipient,
            seller: _listings[p.listingId].seller,
            price: p.price,
            version: p.version,
            status: p.status,
            paidAt: p.paidAt,
            deliveredAt: p.deliveredAt,
            deliverer: p.deliverer,
            envelopeHash: p.envelopeHash,
            buyerBps: p.buyerBps
        });
    }

    /// @inheritdoc IFolioMarket
    function activePurchase(uint256 listingId, address buyer) external view returns (uint256 purchaseId) {
        _listing(listingId);
        return _activePurchase[listingId][buyer];
    }

    /// @inheritdoc IFolioMarket
    function listingCount() external view returns (uint256) {
        return _listingCount;
    }

    /// @inheritdoc IFolioMarket
    function purchaseCount() external view returns (uint256) {
        return _purchaseCount;
    }

    /// @inheritdoc IFolioMarket
    function shareCount() external view returns (uint256) {
        return _shareCount;
    }

    /// @inheritdoc IFolioMarket
    function stats() external view returns (uint256 listings, uint256 purchases, uint256 volumeWei, uint256 delivered) {
        return (_listingCount, _purchaseCount, _volume, _deliveredCount);
    }

    // ───────────────────────────── Internal: roles and state ─────────────────────────────

    /// The owner of an active Folio key.
    function _ownerOf(address account) private view returns (address owner) {
        AccountInfo storage a = _accounts[account];
        if (!a.active) revert AccountNotActive(account);
        owner = a.owner;
    }

    function _requireSeller(address seller) private view {
        if (_ownerOf(msg.sender) != seller) revert NotSeller(msg.sender, seller);
    }

    function _requireBuyer(address buyer) private view {
        if (_ownerOf(msg.sender) != buyer) revert NotBuyer(msg.sender, buyer);
    }

    function _isDeliverer(address seller, address account) private view returns (bool) {
        AccountInfo storage a = _accounts[account];
        if (a.active) return a.owner == seller || deliverers[seller][account];
        // A never-linked bot key the seller allowed. An unlinked Folio key was
        // cut off by its owner and delivers for no one, allowed or not.
        return a.owner == address(0) && deliverers[seller][account];
    }

    function _listing(uint256 listingId) private view returns (ListingRecord storage l) {
        l = _listings[listingId];
        if (l.seller == address(0)) revert UnknownListing(listingId);
    }

    function _purchase(uint256 purchaseId) private view returns (PurchaseRecord storage p) {
        p = _purchases[purchaseId];
        if (p.buyer == address(0)) revert UnknownPurchase(purchaseId);
    }

    function _checkTerms(ListingInput calldata input, address seller) private view {
        uint32 dw = input.deliveryWindow;
        if (dw < MIN_DELIVERY_WINDOW || dw > MAX_DELIVERY_WINDOW) {
            revert DeliveryWindowOutOfRange(dw, MIN_DELIVERY_WINDOW, MAX_DELIVERY_WINDOW);
        }
        if (input.disputeWindow > MAX_DISPUTE_WINDOW) revert DisputeWindowTooLong(input.disputeWindow, MAX_DISPUTE_WINDOW);
        if (input.disputeWindow > 0 && input.arbiter == address(0)) revert DisputeWindowWithoutArbiter();
        if (input.arbiter == seller) revert ArbiterIsSeller(input.arbiter);
        // An arbiter resolves through its own Folio keys; a Folio key cannot own keys.
        if (input.arbiter != address(0) && _accounts[input.arbiter].owner != address(0)) {
            revert ArbiterIsLinkedAccount(input.arbiter);
        }
        if (input.contentRoot == 0 || input.keyCommitment == 0 || input.metaHash == 0) revert ZeroHash();
    }

    function _creditSeller(uint256 purchaseId, address seller, uint256 amount) private {
        credit[seller] += amount;
        emit Released(purchaseId, amount);
    }

    /// Full refund: the copy is free again and the buyer may buy again.
    function _refundBuyer(
        PurchaseRecord storage p,
        ListingRecord storage l,
        uint256 purchaseId,
        uint256 listingId,
        bool bySeller
    ) private {
        address buyer = p.buyer;
        uint256 amount = p.price;
        p.status = Status.Refunded;
        _freeCopy(l, listingId, buyer);
        credit[buyer] += amount;
        emit Refunded(purchaseId, amount, bySeller);
    }

    function _freeCopy(ListingRecord storage l, uint256 listingId, address buyer) private {
        l.sold -= 1;
        delete _activePurchase[listingId][buyer];
    }

    // ───────────────────────────── Internal: signatures ─────────────────────────────

    /// Checks the intent's deadline, signature length and nonce, and consumes the nonce.
    function _useIntent(uint256 nonce, uint64 deadline, bytes calldata sig) private {
        // slither-disable-next-line timestamp -- minutes-scale deadline
        if (deadline <= block.timestamp) revert IntentExpired(deadline, block.timestamp);
        uint256 maxDeadline = block.timestamp + MAX_INTENT_AHEAD;
        if (deadline > maxDeadline) revert DeadlineTooFar(deadline, maxDeadline);
        if (sig.length != ML_DSA_87_SIGNATURE_BYTES) revert InvalidSignatureLength(sig.length);
        uint256 expected = nonces[msg.sender];
        if (nonce != expected) revert WrongNonce(nonce, expected);
        nonces[msg.sender] = expected + 1;
    }

    /// Verify msg.sender's ML-DSA-87 signature over the QoreSign message bytes
    /// "qorechain-msg-v1|" + nativeChainId + "|" + data.
    function _verifyIntent(bytes memory data, bytes calldata sig) private view {
        bytes memory pubkey = _registeredKey(msg.sender);
        bytes memory message = bytes.concat(bytes(MESSAGE_DOMAIN), bytes(nativeChainId), "|", data);
        if (!_pqcVerify(pubkey, sig, message)) revert InvalidPqcSignature(msg.sender);
    }

    /// "folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>"; the fields follow, each after "|".
    function _head(bytes memory action, uint256 nonce, uint64 deadline) private view returns (bytes memory) {
        return bytes.concat(
            PREFIX, action, "|", _addr(address(this)), "|", _addr(msg.sender), "|", _uint(nonce), "|", _uint(deadline)
        );
    }

    /// "folio:v1:<kind><account>:<this contract>", kind = "link:" or "unlink:".
    function _memo(bytes memory kind, address account) private view returns (bytes memory) {
        return bytes.concat(PREFIX, kind, _addr(account), ":", _addr(address(this)));
    }

    /// Verify that `owner` signed the native transaction with its registered
    /// ML-DSA-87 key and that its memo is `expectedMemo`. Burns the signed
    /// bytes so they can never authorise anything again.
    function _authenticateOwner(
        address owner,
        bytes memory expectedMemo,
        bytes calldata body,
        bytes calldata authInfo,
        bytes calldata classicalSig
    ) private returns (bytes32 nativeTx) {
        HybridTx.Parsed memory p = HybridTx.parse(body, authInfo, classicalSig, bytes(nativeChainId));

        // Keyed on what the owner's key signed, not on the TxRaw hash: the
        // classical signature is not verified here, so a relayer could vary it.
        bytes32 proofId = keccak256(p.signBytes);
        if (proofUsed[proofId]) revert ProofAlreadyUsed(proofId);

        bytes calldata memo = body[p.memoStart:p.memoEnd];
        // Equal keccak256 digests mean equal bytes (collision resistance).
        if (keccak256(memo) != keccak256(expectedMemo)) revert WrongMemo(memo, expectedMemo);

        bytes memory pubkey = _registeredKey(owner);
        if (!_pqcVerify(pubkey, body[p.sigStart:p.sigEnd], p.signBytes)) revert InvalidPqcSignature(owner);

        proofUsed[proofId] = true;
        nativeTx = p.txHash;
    }

    /// The account's registered ML-DSA-87 public key, or a revert saying why there is none.
    function _registeredKey(address account) private view returns (bytes memory pubkey) {
        (bool registered, uint8 algorithmId, bytes memory key) = _keyStatus(account);
        if (!registered) revert PqcKeyNotRegistered(account);
        if (algorithmId != ALG_ML_DSA_87) revert UnsupportedKeyAlgorithm(account, algorithmId);
        if (key.length != ML_DSA_87_PUBLIC_KEY_BYTES) revert UnexpectedPqcKey(account, key.length);
        pubkey = key;
    }

    function _keyStatus(address account) private view returns (bool registered, uint8 algorithmId, bytes memory pubkey) {
        // slither-disable-next-line low-level-calls -- precompile; the answer is length-checked below
        (bool ok, bytes memory ret) = PQC_KEY_STATUS.staticcall(abi.encodeCall(IQorePQC.pqcKeyStatus, (account)));
        // No code at the address answers ok with empty data: the precompile is off.
        if (!ok || ret.length < 96) revert PqcPrecompileUnavailable();
        (registered, algorithmId, pubkey) = abi.decode(ret, (bool, uint8, bytes));
    }

    function _pqcVerify(bytes memory pubkey, bytes calldata signature, bytes memory message)
        private
        view
        returns (bool)
    {
        // slither-disable-next-line low-level-calls -- precompile; the answer is length-checked below
        (bool ok, bytes memory ret) =
            PQC_VERIFY.staticcall(abi.encodeCall(IQorePQC.pqcVerify, (pubkey, signature, message)));
        if (!ok) return false; // the precompile rejects malformed input by reverting
        // Exactly one ABI-encoded bool. abi.decode also reverts on any word
        // other than 0 or 1, so a misbehaving precompile can never read as valid.
        if (ret.length != 32) revert PqcPrecompileUnavailable();
        return abi.decode(ret, (bool));
    }

    // ───────────────────────────── Internal: encoding ─────────────────────────────

    /// Lower-case 0x hex, 40 digits.
    function _addr(address a) private pure returns (bytes memory) {
        return bytes(Strings.toHexString(a));
    }

    /// Lower-case 0x hex, 64 digits.
    function _b32(bytes32 v) private pure returns (bytes memory) {
        return bytes(Strings.toHexString(uint256(v), 32));
    }

    /// Decimal, no leading zeros.
    function _uint(uint256 v) private pure returns (bytes memory) {
        return bytes(Strings.toString(v));
    }

    function _bool(bool b) private pure returns (bytes memory) {
        return b ? bytes("1") : bytes("0");
    }

    function _checkChainId(bytes memory id) private pure {
        uint256 n = id.length;
        if (n == 0 || n > MAX_CHAIN_ID_BYTES) revert InvalidNativeChainId();
        for (uint256 i = 0; i < n; ++i) {
            bytes1 c = id[i];
            bool ok = (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || (c >= "0" && c <= "9") || c == "."
                || c == "_" || c == "-";
            if (!ok) revert InvalidNativeChainId();
        }
    }
}
