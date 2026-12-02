// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title IFolioMarket
/// @notice Types, events, errors and functions of FolioMarket (docs/SPEC.md section 2).
///
///         Every call from a Folio key carries `nonce`, `deadline` and `sig`:
///         a 4,627-byte ML-DSA-87 signature by `msg.sender`'s registered key
///         over the QoreSign message bytes
///             "qorechain-msg-v1|" + nativeChainId + "|" + data
///         where
///             data = "folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>|<field>|<field>..."
///         Addresses and bytes32 are lower-case 0x hex, integers decimal,
///         bools "1" / "0". The fields of each action are listed on its function.
interface IFolioMarket {
    // ───────────────────────────── Types ─────────────────────────────

    /// @notice Where a purchase stands.
    /// None: no such purchase. Paid: escrowed, waiting for delivery.
    /// Delivered: first licence delivered, dispute window running.
    /// Disputed: waiting for the arbiter. Released: the seller was credited.
    /// Refunded: the buyer was credited in full. Resolved: the arbiter split the price.
    enum Status {
        None,
        Paid,
        Delivered,
        Disputed,
        Released,
        Refunded,
        Resolved
    }

    /// @notice A Folio key and the owner (QoreX account) it acts for.
    struct AccountInfo {
        address owner;
        uint64 linkedAt;
        bool active;
    }

    /// @notice A listing as `getListing` returns it.
    struct Listing {
        /// Owner address of the seller.
        address seller;
        /// Price in wei; 0 = free.
        uint128 price;
        /// Current version, from 1.
        uint32 version;
        /// Most purchases that may be live at once; 0 = unlimited.
        uint32 supply;
        /// Purchases not refunded.
        uint32 sold;
        /// Seconds after payment the seller has to deliver; after that the buyer can be refunded.
        uint32 deliveryWindow;
        /// Seconds after delivery the buyer may dispute; 0 = released on delivery.
        uint32 disputeWindow;
        /// Owner address of the arbiter; 0 = no disputes possible.
        address arbiter;
        /// False: no new purchases.
        bool active;
        uint64 createdAt;
    }

    /// @notice What `createListing` takes (also the field order of the `list` intent).
    struct ListingInput {
        uint128 price;
        uint32 supply;
        uint32 deliveryWindow;
        uint32 disputeWindow;
        address arbiter;
        bytes32 contentRoot;
        bytes32 keyCommitment;
        bytes32 metaHash;
    }

    /// @notice One published version of a listing's file.
    struct Version {
        bytes32 contentRoot;
        bytes32 keyCommitment;
        bytes32 metaHash;
        uint64 publishedAt;
    }

    /// @notice A purchase as `getPurchase` returns it.
    struct Purchase {
        uint256 listingId;
        /// Owner address of the buyer.
        address buyer;
        /// The Folio key that bought.
        address recipient;
        /// Owner address of the seller.
        address seller;
        /// Price paid, in wei.
        uint128 price;
        /// Version bought, raised by every later delivery of a newer version.
        uint32 version;
        Status status;
        uint64 paidAt;
        /// Time of the first delivery (0 before).
        uint64 deliveredAt;
        /// Who made the first delivery.
        address deliverer;
        /// SHA3-256 of the first licence envelope.
        bytes32 envelopeHash;
        /// The buyer's share in basis points, set by `resolve`.
        uint16 buyerBps;
    }

    // ───────────────────────────── Events ─────────────────────────────

    event AccountLinked(address indexed owner, address indexed account, bytes32 nativeTx);
    event AccountUnlinked(address indexed owner, address indexed account, bytes32 nativeTx);
    event DelivererSet(address indexed seller, address indexed deliverer, bool allowed);
    event ListingCreated(uint256 indexed listingId, address indexed seller, uint256 price, bytes32 metaHash);
    event ListingUpdated(uint256 indexed listingId, uint256 price, uint32 supply, bool active);
    event VersionPublished(
        uint256 indexed listingId, uint32 version, bytes32 contentRoot, bytes32 keyCommitment, bytes32 metaHash
    );
    event Purchased(
        uint256 indexed purchaseId,
        uint256 indexed listingId,
        address indexed buyer,
        address recipient,
        address seller,
        uint256 price,
        uint32 version
    );
    event Delivered(
        uint256 indexed purchaseId,
        address indexed recipient,
        address indexed deliverer,
        uint32 version,
        bytes32 envelopeHash,
        bool first
    );
    event Confirmed(uint256 indexed purchaseId);
    event Disputed(uint256 indexed purchaseId, bytes32 reasonHash);
    event Resolved(uint256 indexed purchaseId, uint16 buyerBps);
    event Released(uint256 indexed purchaseId, uint256 amount);
    event Refunded(uint256 indexed purchaseId, uint256 amount, bool bySeller);
    event Withdrawn(address indexed owner, uint256 amount);
    event Shared(
        uint256 indexed shareId,
        address indexed from,
        address indexed to,
        address senderAccount,
        bytes32 envelopeHash,
        bytes32 contentRoot
    );

    // ───────────────────────────── Errors ─────────────────────────────

    // deployment
    /// @notice The constructor's native chain id is empty, longer than 48 bytes or has a character other than [A-Za-z0-9._-].
    error InvalidNativeChainId();

    // signed intents
    /// @notice The intent's deadline is not after the current block time.
    error IntentExpired(uint64 deadline, uint256 blockTime);
    /// @notice The intent's deadline is more than MAX_INTENT_AHEAD after the current block time.
    error DeadlineTooFar(uint64 deadline, uint256 maxDeadline);
    /// @notice The intent's nonce is not the sender's next nonce.
    error WrongNonce(uint256 nonce, uint256 expected);
    /// @notice The intent signature is not ML_DSA_87_SIGNATURE_BYTES long.
    error InvalidSignatureLength(uint256 length);

    // PQC keys and precompiles
    /// @notice The account has no registered PQC key.
    error PqcKeyNotRegistered(address account);
    /// @notice The account's PQC key is not ML-DSA-87.
    error UnsupportedKeyAlgorithm(address account, uint8 algorithmId);
    /// @notice The account's PQC key is not ML_DSA_87_PUBLIC_KEY_BYTES long.
    error UnexpectedPqcKey(address account, uint256 length);
    /// @notice The ML-DSA-87 signature does not verify under the account's registered key.
    error InvalidPqcSignature(address account);
    /// @notice A PQC precompile is missing or answered malformed data (fails closed).
    error PqcPrecompileUnavailable();

    // owner proofs (link / unlink)
    /// @notice The owner's signed bytes already authorised a link or unlink.
    error ProofAlreadyUsed(bytes32 proofId);
    /// @notice The owner's transaction memo is not the expected one.
    error WrongMemo(bytes memo, bytes expected);
    /// @notice The owner is the zero address.
    error ZeroOwner();
    /// @notice A Folio key cannot be its own owner.
    error SelfLink(address account);
    /// @notice The owner named is itself a Folio key linked to an owner.
    error OwnerIsLinkedAccount(address owner);
    /// @notice The Folio key is (or was) linked to another owner and can never be relinked to a new one.
    error AccountLinkedToOtherOwner(address account, address currentOwner);
    /// @notice The Folio key was unlinked: unlinking is final, the owner links a new Folio key instead.
    error AccountRevoked(address account);
    /// @notice The account was never linked to this owner.
    error NotAccountOwner(address account, address owner);
    /// @notice The account is not an active (linked) Folio key.
    error AccountNotActive(address account);

    // roles
    /// @notice The sender is not an active Folio key of the listing's seller.
    error NotSeller(address account, address seller);
    /// @notice The sender is not an active Folio key of the purchase's buyer.
    error NotBuyer(address account, address buyer);
    /// @notice The sender is not an active Folio key of the listing's arbiter.
    error NotArbiter(address account, address arbiter);
    /// @notice The sender is neither an active Folio key of the seller nor a deliverer the seller allowed.
    error NotDeliverer(address account, address seller);
    /// @notice The delivery recipient is not an active Folio key of the buyer.
    error RecipientNotBuyerAccount(address recipient, address buyer);
    /// @notice The deliverer is the zero address.
    error ZeroDeliverer();

    // listings
    /// @notice No listing has this id.
    error UnknownListing(uint256 listingId);
    /// @notice The listing has no such version (versions run from 1 to the listing's current version).
    error UnknownVersion(uint256 listingId, uint32 version);
    /// @notice The delivery window is not within [MIN_DELIVERY_WINDOW, MAX_DELIVERY_WINDOW].
    error DeliveryWindowOutOfRange(uint256 deliveryWindow, uint256 min, uint256 max);
    /// @notice The dispute window is longer than MAX_DISPUTE_WINDOW.
    error DisputeWindowTooLong(uint256 disputeWindow, uint256 max);
    /// @notice A dispute window needs an arbiter.
    error DisputeWindowWithoutArbiter();
    /// @notice The seller cannot be the arbiter of their own listing.
    error ArbiterIsSeller(address arbiter);
    /// @notice The arbiter must be an owner address, not a Folio key (a Folio key can never resolve).
    error ArbiterIsLinkedAccount(address arbiter);
    /// @notice A content root, key commitment, metadata hash or envelope hash is zero.
    error ZeroHash();
    /// @notice The new supply is below the number of live purchases.
    error SupplyBelowSold(uint32 supply, uint32 sold);

    // buy
    /// @notice The listing does not accept purchases.
    error ListingInactive(uint256 listingId);
    /// @notice msg.value is not the listing's price.
    error PriceMismatch(uint256 price, uint256 value);
    /// @notice The buyer signed for another version than the listing's current one.
    error VersionMismatch(uint32 version, uint32 current);
    /// @notice Every copy of the listing is sold.
    error SoldOut(uint256 listingId, uint32 supply);
    /// @notice The seller cannot buy their own listing.
    error SelfPurchase(address buyer);
    /// @notice The listing's arbiter cannot buy it (they would judge their own dispute).
    error BuyerIsArbiter(address buyer);
    /// @notice The buyer already has a live purchase of this listing.
    error AlreadyPurchased(uint256 listingId, uint256 purchaseId);

    // purchases
    /// @notice No purchase has this id.
    error UnknownPurchase(uint256 purchaseId);
    /// @notice The purchase cannot receive a delivery in this status.
    error NotDeliverable(uint256 purchaseId, Status status);
    /// @notice The purchase is not Delivered (confirm, dispute, release).
    error NotDelivered(uint256 purchaseId, Status status);
    /// @notice The purchase is not Disputed (resolve).
    error NotDisputed(uint256 purchaseId, Status status);
    /// @notice The purchase is not Paid (refund).
    error NotPaid(uint256 purchaseId, Status status);
    /// @notice The purchase is neither Paid nor Delivered (cancelPurchase).
    error NotCancellable(uint256 purchaseId, Status status);
    /// @notice The delivery window closed at `closedAt`: the purchase can only be refunded.
    error DeliveryWindowClosed(uint256 purchaseId, uint256 closedAt);
    /// @notice The delivery window is open until `closesAt`: no refund before then.
    error DeliveryWindowOpen(uint256 purchaseId, uint256 closesAt);
    /// @notice The delivered version is newer than the listing's latest version.
    error VersionNotPublished(uint32 version, uint32 latest);
    /// @notice The delivered version is older than the version bought or delivered before.
    error VersionTooOld(uint32 version, uint32 minimum);
    /// @notice The listing has no arbiter, so its purchases cannot be disputed.
    error NoArbiter(uint256 listingId);
    /// @notice The dispute window closed at `closedAt`.
    error DisputeWindowClosed(uint256 purchaseId, uint256 closedAt);
    /// @notice The dispute window is open until `closesAt`: no release before then.
    error DisputeWindowOpen(uint256 purchaseId, uint256 closesAt);
    /// @notice The buyer's share is more than 10,000 basis points.
    error BpsOutOfRange(uint256 buyerBps);

    // withdraw
    /// @notice The owner has no credit.
    error NothingToWithdraw(address owner);
    /// @notice The owner refused the transfer; the credit stays.
    error TransferFailed(address owner, uint256 amount);

    // share
    /// @notice A share needs 1 to MAX_SHARE_RECIPIENTS recipients.
    error BadRecipientCount(uint256 count);
    /// @notice A share recipient is the zero address.
    error ZeroRecipient(uint256 index);
    /// @notice A share recipient appears twice.
    error DuplicateRecipient(address recipient);
    /// @notice A share recipient is a Folio key; shares go to owner addresses.
    error RecipientIsLinkedAccount(address recipient);

    // ───────────────────────────── Accounts ─────────────────────────────

    /// @notice Link `msg.sender` (a Folio key) to `owner`.
    /// @dev The owner proves it with a hybrid-signed native transaction (from QoreX) whose memo is
    ///      `folio:v1:link:<msg.sender>:<this contract>` (lower-case 0x hex); its ML-DSA-87 signature
    ///      is checked against the owner's registered key. The signed bytes can authorise one
    ///      link or unlink only. `msg.sender` needs its own registered ML-DSA-87 key. A Folio key
    ///      linked to one owner can never be linked to another, and an unlinked Folio key can never
    ///      be linked again: link transactions are public on chain, so an unused one (a retried
    ///      top-up) must not let a stolen key back in after its owner cut it off. Linking an active
    ///      key again (same owner, new proof) makes it the owner's latest account.
    /// @param owner        The owner (QoreX account, EVM form).
    /// @param body         TxRaw.body_bytes of the owner's transaction (with its PQC extension).
    /// @param authInfo     TxRaw.auth_info_bytes.
    /// @param classicalSig TxRaw.signatures[0].
    function linkAccount(address owner, bytes calldata body, bytes calldata authInfo, bytes calldata classicalSig)
        external;

    /// @notice Unlink `account` from `owner` for good; anyone may relay the owner's proof.
    /// @dev Memo `folio:v1:unlink:<account>:<this contract>`, signed with the owner's registered
    ///      ML-DSA-87 key; the account must be an active Folio key of `owner`. Clears
    ///      `latestAccount[owner]` when it pointed at `account`. The account can never be linked again.
    function unlinkAccount(
        address account,
        address owner,
        bytes calldata body,
        bytes calldata authInfo,
        bytes calldata classicalSig
    ) external;

    /// @notice Allow or revoke a deliverer (a bot's Folio key) for the sender's owner.
    /// @dev Intent `deliverer`, fields: deliverer, allowed. An allowed deliverer needs a registered
    ///      ML-DSA-87 key and must not be an unlinked Folio key. The seller's own active Folio keys
    ///      are always deliverers; an unlinked Folio key never is, even if it was allowed.
    function setDeliverer(address deliverer, bool allowed, uint256 nonce, uint64 deadline, bytes calldata sig)
        external;

    // ───────────────────────────── Listings ─────────────────────────────

    /// @notice Create a listing sold by the sender's owner; stores version 1.
    /// @dev Intent `list`, fields: price, supply, deliveryWindow, disputeWindow, arbiter,
    ///      contentRoot, keyCommitment, metaHash. deliveryWindow in [60 s, 7 days];
    ///      disputeWindow <= 30 days and > 0 only with an arbiter; the arbiter is neither the seller
    ///      nor a Folio key (it must be an owner address); hashes nonzero.
    ///      Emits ListingCreated and VersionPublished(version 1).
    /// @return listingId The new listing's id (from 1).
    function createListing(ListingInput calldata input, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        returns (uint256 listingId);

    /// @notice Change a listing's price, supply and whether it accepts purchases.
    /// @dev Intent `update`, fields: listingId, price, supply, active. Sender: an active Folio key of
    ///      the seller. `supply == 0 || supply >= sold`. Live purchases keep the price they paid.
    function updateListing(
        uint256 listingId,
        uint128 price,
        uint32 supply,
        bool active,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external;

    /// @notice Publish a new version of a listing's file (version + 1).
    /// @dev Intent `version`, fields: listingId, contentRoot, keyCommitment, metaHash. Sender: an
    ///      active Folio key of the seller. Hashes nonzero.
    /// @return version The new version number.
    function publishVersion(
        uint256 listingId,
        bytes32 contentRoot,
        bytes32 keyCommitment,
        bytes32 metaHash,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external returns (uint32 version);

    // ───────────────────────────── Purchases ─────────────────────────────

    /// @notice Buy the current version of a listing; msg.value (the exact price) stays in escrow.
    /// @dev Intent `buy`, fields: listingId, msg.value, version. Buyer: the owner of the active
    ///      sender, which becomes the purchase's recipient. Listing active; version current;
    ///      not sold out; buyer neither the seller nor the arbiter; no live purchase of this listing.
    /// @return purchaseId The new purchase's id (from 1).
    function buy(uint256 listingId, uint32 version, uint256 nonce, uint64 deadline, bytes calldata sig)
        external
        payable
        returns (uint256 purchaseId);

    /// @notice Record the delivery of a licence (the file key sealed to `recipient`).
    /// @dev Intent `deliver`, fields: purchaseId, recipient, version, envelopeHash. Sender: an active
    ///      Folio key of the seller or an allowed deliverer. `recipient`: an active Folio key of the
    ///      buyer. purchase.version <= version <= listing.version. Paid and within the delivery
    ///      window: first delivery (Delivered, or Released at once when the listing has no dispute
    ///      window). Delivered, Disputed, Released, or Resolved with buyerBps < 10000: redelivery
    ///      (event, and the purchase's version is raised).
    function deliver(
        uint256 purchaseId,
        address recipient,
        uint32 version,
        bytes32 envelopeHash,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external;

    /// @notice The buyer accepts the delivery: Delivered -> Released, the seller is credited.
    /// @dev Intent `confirm`, fields: purchaseId. Sender: an active Folio key of the buyer.
    function confirm(uint256 purchaseId, uint256 nonce, uint64 deadline, bytes calldata sig) external;

    /// @notice The buyer disputes a delivery before the dispute window closes: Delivered -> Disputed.
    /// @dev Intent `dispute`, fields: purchaseId, reasonHash. Sender: an active Folio key of the
    ///      buyer. The listing must have an arbiter; block time < deliveredAt + disputeWindow.
    function dispute(uint256 purchaseId, bytes32 reasonHash, uint256 nonce, uint64 deadline, bytes calldata sig)
        external;

    /// @notice The arbiter splits a disputed price: the buyer is credited price * buyerBps / 10000,
    ///         the seller the rest. Disputed -> Resolved.
    /// @dev Intent `resolve`, fields: purchaseId, buyerBps. Sender: an active Folio key of the
    ///      listing's arbiter. buyerBps <= 10000. A full refund (10000) frees the copy (sold - 1)
    ///      and lets the buyer buy again.
    function resolve(uint256 purchaseId, uint16 buyerBps, uint256 nonce, uint64 deadline, bytes calldata sig)
        external;

    /// @notice Release a delivered purchase to the seller once the dispute window is over. Anyone may call.
    function release(uint256 purchaseId) external;

    /// @notice Refund a purchase that was not delivered within the delivery window. Anyone may call.
    /// @dev Paid and block time > paidAt + deliveryWindow. Frees the copy (sold - 1).
    function refund(uint256 purchaseId) external;

    /// @notice The seller refunds a purchase in full: Paid or Delivered -> Refunded.
    /// @dev Intent `cancel`, fields: purchaseId. Sender: an active Folio key of the seller.
    ///      Frees the copy (sold - 1) and lets the buyer buy again.
    function cancelPurchase(uint256 purchaseId, uint256 nonce, uint64 deadline, bytes calldata sig) external;

    /// @notice Send `owner` all of its credit. Anyone may call; the value only ever goes to `owner`.
    function withdraw(address owner) external;

    // ───────────────────────────── Sharing ─────────────────────────────

    /// @notice Announce a file key envelope shared with up to 32 owners.
    /// @dev Intent `share`, fields: recipientsHash, envelopeHash, contentRoot, where recipientsHash =
    ///      keccak256(abi.encodePacked(recipients)) (each address left-padded to 32 bytes). Sender: an
    ///      active Folio key; `from` is its owner. Recipients nonzero, distinct and not Folio keys
    ///      (owner addresses). Emits one Shared per recipient.
    /// @return shareId The new share's id (from 1).
    function share(
        address[] calldata recipients,
        bytes32 envelopeHash,
        bytes32 contentRoot,
        uint256 nonce,
        uint64 deadline,
        bytes calldata sig
    ) external returns (uint256 shareId);

    // ───────────────────────────── Views ─────────────────────────────

    /// @notice The Folio key's owner, link time and whether it is active (zeros if never linked).
    function accounts(address account) external view returns (AccountInfo memory);

    /// @notice True for the seller's active Folio keys and the deliverers the seller allowed
    ///         (except unlinked Folio keys: their owner cut them off).
    function isDeliverer(address seller, address account) external view returns (bool);

    /// @notice A listing. Reverts UnknownListing when no listing has this id.
    function getListing(uint256 listingId) external view returns (Listing memory);

    /// @notice A published version (1..listing.version). Reverts UnknownListing for an unknown
    ///         listing and UnknownVersion for any other version number.
    function getVersion(uint256 listingId, uint32 version) external view returns (Version memory);

    /// @notice A purchase. Reverts UnknownPurchase when no purchase has this id.
    function getPurchase(uint256 purchaseId) external view returns (Purchase memory);

    /// @notice The buyer's live purchase of a listing: 0 when there is none (never bought, refunded,
    ///         or refunded in full by the arbiter). Reverts UnknownListing for an unknown listing.
    function activePurchase(uint256 listingId, address buyer) external view returns (uint256 purchaseId);

    /// @notice Number of listings (ids run from 1 to this).
    function listingCount() external view returns (uint256);

    /// @notice Number of purchases (ids run from 1 to this).
    function purchaseCount() external view returns (uint256);

    /// @notice Number of shares (ids run from 1 to this).
    function shareCount() external view returns (uint256);

    /// @notice Listings, purchases, wei paid into purchases (refunds included) and first deliveries.
    function stats() external view returns (uint256 listings, uint256 purchases, uint256 volumeWei, uint256 delivered);
}
