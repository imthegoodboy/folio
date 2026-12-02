# Folio build specification

Folio: sell and share files that only the buyer can open. Files are encrypted in the
seller's browser; keys are sealed to buyers with ML-KEM-1024 (QoreSeal); every action is
signed with ML-DSA-87 and checked on chain; payments sit in an escrow contract on the
QoreChain testnet until delivery.

This file is the contract between everyone working on the repo. If code and this spec
disagree, fix one of them in the same change. **No mock data, placeholders or fake
values in shipped code**: everything shown comes from the chain or from storage.

## 0. Facts verified on the live testnet (scripts/spike.ts)

- Network: native chain id `qorechain-diana`, EVM chain id 9800.
  REST `https://api-testnet.qore.host`, RPC `https://rpc-testnet.qore.host`,
  EVM `https://evm-testnet.qore.host`, explorer `https://explore.qore.network`.
  All send CORS `*`. 1 QOR = 1e6 uqor = 1e18 wei (EVM `msg.value`).
- The chain refuses classical-only transactions. A new account must first register its
  ML-DSA-87 key (`buildRegisterPqcKeyMsg` + `signProofOfPossession`, signed in
  `classical` mode, ~900k gas); after that every tx is hybrid (`EthNativeSigner`,
  `signMode: "hybrid"`).
- ML-KEM key: `msg.pqc.registerKemKey({ sender, algorithmId: 2, publicKey })` from
  `@qorechain/sdk`, hybrid-signed. (QoreSeal's `buildRegisterKemKeyMessage` returns a
  pre-encoded Any that the SDK signer does not accept: do not use it.) Read back with
  `fetchKemKey` from `@qorechain/qoreseal/network` (`/qorechain/pqc/v1/kem/{address}`).
- Seal keys: `deriveSealKeys({ mnemonic, index: 0 })`. Recipient card:
  `signRecipientCard({ chainId, address, keys, classicalKey, pqKey: { secretKey } })` with
  `classicalKeyFromPrivate(privBytes, "eth_secp256k1")` from `@qorechain/qoresign`.
  Senders call `resolveRecipient({ rest, chainId, address, card })`, which verifies the
  card against both keys on chain. Hybrid mode (ML-KEM-1024 + X25519) is the default.
- `seal`/`open` with `aad`: opening with other `aad` fails with `DECRYPTION_FAILED`.
- `sealBatch` / `openBatch` (AES-256-GCM, SHA3-256 commitments): 5 MiB in 1 MiB chunks
  seals in ~0.5 s and opens in ~0.5 s in Node.
- QoreX today (`@qorechain/qorex-wallet-mock` profile `current`, and Purser's real-wallet
  testing): `window.qorex.native.signAndBroadcast` works (hybrid-signed, broadcast,
  returns `{ txHash, code, height }`). `signArbitrary`, `eth_sendTransaction` and
  `personal_sign` are **not** available. QoreX refuses key-registration messages,
  EVM windows and authz from websites. **So the owner's wallet only ever signs native
  bank sends with a memo.**
- An EVM transaction needs an open EVM window (opened by a hybrid native tx of the same
  account). Scoped windows limit targets, tx count, value and blocks.
- PQC precompiles active on testnet: `pqcVerify` `0x0000000000000000000000000000000000000a01`,
  `pqcKeyStatus` `0x0000000000000000000000000000000000000a02` (lower case in Solidity).

Reference implementation to copy from (same author, MIT): `C:\Users\uer\qoreguard`
(Purser). Useful files: `contracts/contracts/HybridTx.sol` (+ tests), Purser.sol's
`_verifyAgent` / `_registeredKey` / `_keyStatus` / `_pqcVerify` / `_verifyOwnerTx`,
`contracts/test/helpers/hybrid.ts`, `contracts/contracts/test/MockQorePQC.sol`,
`contracts/scripts/deploy.ts`, `core/src/native.ts` (broadcast, sequence lock, error
classification), `core/src/evm.ts` (scoped window + sendContractTx),
`core/src/messages.ts` (`rawTx`, `registeredPqKey`), `core/src/owner.ts` (`splitTxRaw`),
`core/src/agent.ts` (how the agent signs contract intents with ML-DSA-87),
`web/src/lib/qorex.ts` (QoreX connect + signAndBroadcast + error mapping),
`web/scripts/ui-e2e.ts` (Playwright + QoreX mock against the live chain).

## 1. Accounts

| Name | What it is | Keys held by |
| --- | --- | --- |
| **Owner** | The person's QoreX account (`qor1…` / `0x…`). Identity for buying, selling, payouts, refunds. | QoreX |
| **Folio key** (a.k.a. account) | An account created in the browser from a fresh BIP-39 mnemonic. Registers its own ML-DSA-87 and ML-KEM-1024 keys, publishes a recipient card, opens its own EVM window scoped to FolioMarket, and sends every contract call. One owner can have several (devices). | The browser (passphrase-encrypted) or a bot server |
| **Deliverer** | Any Folio key allowed to deliver for a seller: the seller's own active Folio keys always, plus bots the seller authorised. | Seller browser / bot |

Linking: the owner sends, through QoreX, one hybrid-signed `MsgSend` owner → Folio key
(the top-up, default 3 QOR) with memo `folio:v1:link:<folioKeyEvm>:<market>` (both
lower-case 0x hex). The Folio key then calls `linkAccount(owner, body, authInfo,
classicalSig)` with that transaction's TxRaw (fetched from RPC `/tx?hash=0x…`); the
contract checks the memo and the owner's ML-DSA-87 signature with `HybridTx` +
`pqcVerify`. Unlinking uses memo `folio:v1:unlink:<folioKeyEvm>:<market>` (a 1 uqor send
to self), relayed by anyone.

Recovery: a lost Folio key is replaced by linking a new one; deliverers redeliver every
purchase of that owner to the new key. A stolen device is cut off with unlink.

## 2. Contract `FolioMarket.sol` (Solidity 0.8.28, viaIR)

No admin, no owner, no pause, no fee, no upgradability. ReentrancyGuard (OpenZeppelin)
on every function that moves value. Pull payments only.

### Constants
- `MESSAGE_DOMAIN = "qorechain-msg-v1|"`, `nativeChainId` set in the constructor
  (`"qorechain-diana"`).
- `ML_DSA_87_PUBLIC_KEY_BYTES = 2592`, `ML_DSA_87_SIGNATURE_BYTES = 4627`, `ALG_ML_DSA_87 = 1`.
- `MIN_DELIVERY_WINDOW = 60`, `MAX_DELIVERY_WINDOW = 7 days`, `MAX_DISPUTE_WINDOW = 30 days`,
  `MAX_INTENT_AHEAD = 1 hours`, `MAX_SHARE_RECIPIENTS = 32`.

### Types
```solidity
enum Status { None, Paid, Delivered, Disputed, Released, Refunded, Resolved }
struct AccountInfo { address owner; uint64 linkedAt; bool active; }
struct Listing {
  address seller;          // owner address
  uint128 price;           // wei; 0 = free
  uint32 version;          // current version, from 1
  uint32 supply;           // 0 = unlimited
  uint32 sold;             // purchases not refunded
  uint32 deliveryWindow;   // seconds after payment to deliver, else refundable
  uint32 disputeWindow;    // seconds after delivery the buyer may dispute; 0 = released on delivery
  address arbiter;         // owner address; 0 = no disputes possible
  bool active;
  uint64 createdAt;
}
struct Version { bytes32 contentRoot; bytes32 keyCommitment; bytes32 metaHash; uint64 publishedAt; }
struct Purchase {
  uint256 listingId; address buyer; address recipient; address seller;
  uint128 price; uint32 version; Status status;
  uint64 paidAt; uint64 deliveredAt; address deliverer; bytes32 envelopeHash; uint16 buyerBps;
}
```
Rules: `disputeWindow > 0` requires `arbiter != 0`; arbiter != seller.

### Signed intents
Every call from a Folio key carries `nonce`, `deadline` (unix seconds, `> block.timestamp`
and `<= block.timestamp + MAX_INTENT_AHEAD`) and `sig` (4627-byte ML-DSA-87 signature by
`msg.sender`'s registered key, read with `pqcKeyStatus`). `nonce` must equal
`nonces[msg.sender]`, which then increments. The signed bytes are the QoreSign message
bytes `"qorechain-msg-v1|" + nativeChainId + "|" + data` where `data` is:

```
folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>|<field>|<field>…
```
addresses and bytes32 as lower-case `0x` hex (`Strings.toHexString`), integers in decimal,
bools as `1`/`0`. Actions and their fields, in order:

| action | function | fields |
| --- | --- | --- |
| `deliverer` | `setDeliverer(deliverer, allowed, nonce, deadline, sig)` | deliverer, allowed |
| `list` | `createListing(ListingInput, nonce, deadline, sig)` | price, supply, deliveryWindow, disputeWindow, arbiter, contentRoot, keyCommitment, metaHash |
| `update` | `updateListing(listingId, price, supply, active, nonce, deadline, sig)` | listingId, price, supply, active |
| `version` | `publishVersion(listingId, contentRoot, keyCommitment, metaHash, nonce, deadline, sig)` | listingId, contentRoot, keyCommitment, metaHash |
| `buy` | `buy(listingId, version, nonce, deadline, sig)` payable | listingId, msg.value (price), version |
| `deliver` | `deliver(purchaseId, recipient, version, envelopeHash, nonce, deadline, sig)` | purchaseId, recipient, version, envelopeHash |
| `confirm` | `confirm(purchaseId, nonce, deadline, sig)` | purchaseId |
| `dispute` | `dispute(purchaseId, reasonHash, nonce, deadline, sig)` | purchaseId, reasonHash |
| `resolve` | `resolve(purchaseId, buyerBps, nonce, deadline, sig)` | purchaseId, buyerBps |
| `cancel` | `cancelPurchase(purchaseId, nonce, deadline, sig)` | purchaseId |
| `share` | `share(recipients[], envelopeHash, contentRoot, nonce, deadline, sig)` | recipientsHash (keccak256(abi.encodePacked(recipients))), envelopeHash, contentRoot |

The contract exposes `intentData(...)`-style views is NOT required; instead
`core/src/intents.ts` builds the same strings and the contract tests sign them with real
ML-DSA-87 keys, so both sides are tested against this table.

### Functions
- `linkAccount(address owner, bytes body, bytes authInfo, bytes classicalSig)`:
  `msg.sender` is the Folio key; expected memo `folio:v1:link:<msg.sender>:<this>`;
  owner's ML-DSA-87 key signed it (HybridTx + pqcVerify); proof not used before
  (`proofUsed[keccak256(signBytes)]`); `msg.sender` has a registered ML-DSA-87 key;
  an account already linked to another owner cannot be relinked. Sets
  `accounts[msg.sender] = {owner, now, true}`, `latestAccount[owner] = msg.sender`.
- `unlinkAccount(address account, address owner, bytes body, bytes authInfo, bytes classicalSig)`:
  memo `folio:v1:unlink:<account>:<this>`, signed by `owner`, `accounts[account].owner == owner`.
  Anyone may relay. Sets `active = false`; clears `latestAccount` if it pointed there.
- `setDeliverer`: seller = owner of `msg.sender` (active). Deliverer must have a
  registered ML-DSA-87 key.
- `createListing(ListingInput in, …)` returns `id` (from 1). `version = 1`, stores Version 1.
- `updateListing`: seller's account; `supply == 0 || supply >= sold`.
- `publishVersion`: seller's account; `version++`.
- `buy`: buyer = owner of active `msg.sender`; listing active; `msg.value == price`;
  `version == listing.version`; `supply == 0 || sold < supply`; buyer != seller; buyer has
  no live purchase of this listing (`activePurchase[listingId][buyer] == 0`). Records
  `recipient = msg.sender`, `status = Paid`, `sold++`.
- `deliver`: `msg.sender` is an active account of the seller or an allowed deliverer of
  the seller; `recipient` is an active account of the buyer; `version <= listing.version`
  and `>= purchase.version`.
  - status `Paid` and `now <= paidAt + deliveryWindow`: first delivery → `Delivered`,
    stores deliverer / envelopeHash / deliveredAt / version; if `disputeWindow == 0` it is
    released at once.
  - status `Delivered`, `Disputed`, `Released`, or `Resolved` with `buyerBps < 10000`:
    redelivery (new device or new version), event only (and stores the latest version).
- `confirm`: buyer's account, status `Delivered` → `Released` (seller credited).
- `dispute`: buyer's account, status `Delivered`, arbiter set, `now < deliveredAt + disputeWindow`.
- `resolve`: `msg.sender` is an active account of the listing's arbiter; status `Disputed`;
  `buyerBps <= 10000`; credits buyer `price*bps/10000` and seller the rest; `Resolved`.
- `release(purchaseId)`: anyone; status `Delivered`, `now >= deliveredAt + disputeWindow`.
- `refund(purchaseId)`: anyone; status `Paid`, `now > paidAt + deliveryWindow`; buyer
  credited; `sold--`; `activePurchase` cleared.
- `cancelPurchase`: seller's account; status `Paid` or `Delivered` → `Refunded` (buyer credited).
- `withdraw(address owner)`: anyone; sends `credit[owner]` to `owner` (CEI + nonReentrant).
- `share(address[] recipients, …)`: recipients are owner addresses (1..32); emits one
  `Shared` per recipient; returns `shareId` (from 1).

### Views
`accounts(address)`, `latestAccount(address)`, `nonces(address)`,
`deliverers(address seller, address deliverer)`, `getListing(id)`, `getVersion(id, v)`,
`getPurchase(id)`, `listingCount()`, `purchaseCount()`, `shareCount()`,
`credit(address)`, `activePurchase(listingId, buyer)`, `isDeliverer(seller, account)`
(true for the seller's active accounts and allowed deliverers), `stats()` returning
(listings, purchases, volumeWei, delivered).

### Events
```solidity
event AccountLinked(address indexed owner, address indexed account, bytes32 nativeTx);
event AccountUnlinked(address indexed owner, address indexed account, bytes32 nativeTx);
event DelivererSet(address indexed seller, address indexed deliverer, bool allowed);
event ListingCreated(uint256 indexed listingId, address indexed seller, uint256 price, bytes32 metaHash);
event ListingUpdated(uint256 indexed listingId, uint256 price, uint32 supply, bool active);
event VersionPublished(uint256 indexed listingId, uint32 version, bytes32 contentRoot, bytes32 keyCommitment, bytes32 metaHash);
event Purchased(uint256 indexed purchaseId, uint256 indexed listingId, address indexed buyer, address recipient, address seller, uint256 price, uint32 version);
event Delivered(uint256 indexed purchaseId, address indexed recipient, address indexed deliverer, uint32 version, bytes32 envelopeHash, bool first);
event Confirmed(uint256 indexed purchaseId);
event Disputed(uint256 indexed purchaseId, bytes32 reasonHash);
event Resolved(uint256 indexed purchaseId, uint16 buyerBps);
event Released(uint256 indexed purchaseId, uint256 amount);
event Refunded(uint256 indexed purchaseId, uint256 amount, bool bySeller);
event Withdrawn(address indexed owner, uint256 amount);
event Shared(uint256 indexed shareId, address indexed from, address indexed to, address senderAccount, bytes32 envelopeHash, bytes32 contentRoot);
```
Custom errors with clear names for every refusal (decoded into plain sentences by core).

## 3. Cryptography and formats (`@folio/core`)

All hashes SHA3-256 unless noted. Hex is lower case with `0x`.

- **File key**: random 32 bytes per file version, used as QoreSeal `EpochKey { epoch: version, key }`.
- **fileId**: random 16 bytes (hex) chosen by the uploader; storage namespace.
- **Chunks**: plaintext split in 1 MiB chunks; chunk `i` (from 1) =
  `sealBatch({ epochKey, context: "folio:file:" + fileId, batchIndex: i, data })`.
- **Manifest** (chunk index 0, sealed the same way): JSON
  `{ v: 1, name, type, size, chunkSize, chunks: [{ i, size, ct, pt }], fingerprint? }`
  where `ct`/`pt` are the batch's ciphertext/plaintext commitments and `fingerprint` the
  SHA3-256 of the whole plaintext (only when the seller allows public authenticity checks).
- **contentRoot** = SHA3-256( "folio-content-v1" ‖ fileId(16) ‖ ct(manifest) ‖ ct(1) ‖ … ‖ ct(n) ).
- **keyCommitment** = SHA3-256( "folio-key-v1" ‖ fileId(16) ‖ be32(version) ‖ key(32) ).
- **File key sealed to the seller's own keys and bots**: `seal({ purpose: "folio-filekey",
  aad: "folio:v1:filekey|" + chainId + "|" + fileId + "|" + version, recipients, plaintext:
  encodeEpochKey(k) })`.
- **Licence** (file key sealed to a buyer's Folio key): `seal({ purpose: "folio-license",
  aad: "folio:v1:license|" + chainId + "|" + market + "|" + purchaseId + "|" + listingId +
  "|" + version + "|" + recipient, recipients: [resolveRecipient(recipient, card)],
  plaintext: encodeEpochKey(k) })`. `envelopeHash = SHA3-256(envelope bytes)`.
- **Share**: one envelope to every active Folio key of every recipient owner, purpose
  `folio-share`, aad `"folio:v1:share|" + chainId + "|" + market + "|" + senderAccount + "|" + contentRoot`.
- Buyers verify: envelopeHash matches the `Delivered` event, the opened key matches
  `keyCommitment`, the manifest and every chunk match `ct` and `contentRoot`, and (when
  present) the plaintext matches `fingerprint`. Any mismatch is shown, never ignored.

### Folio key storage in the browser
Mnemonic encrypted with AES-256-GCM under a key from Argon2id (hash-wasm; m = 64 MiB,
t = 3, p = 1, 16-byte salt), stored in IndexedDB keyed by owner address. Decrypted only in
a Web Worker; the UI never holds the mnemonic after setup. Auto-lock after 15 minutes idle.
Recovery kit: a downloadable text file with the mnemonic, owner, Folio key address and
instructions, shown once at creation (the user must confirm they saved it).

## 4. Storage (Vercel Blob, public read, writes only through `/api/upload`)

Every path starts with the signing Folio key's lower-case EVM address, so no one can
overwrite another account's objects:

| Path | Content |
| --- | --- |
| `<acct>/files/<fileId>/<i>` | sealed manifest (0) and chunks (1..n) |
| `<acct>/meta/<metaHash>.json` | public listing metadata (hash checked against chain) |
| `<acct>/previews/<sha3>.<ext>` | public preview image |
| `<acct>/keys/<fileId>/v<version>` | file key sealed to the seller's keys and bots |
| `<acct>/licenses/<purchaseId>/<recipient>/v<version>` | licence envelope |
| `<acct>/shares/<contentRoot>` | share key envelope |
| `<acct>/card.json` | recipient card (the only path that may be overwritten) |

Listing metadata JSON (`metaHash` = SHA3-256 of its exact bytes):
`{ v: 1, title, description, category, tags[], fileId, fileName?, fileType, fileSize,
pages?, preview?: { path, sha3, type }, fingerprint?, botUrl?, createdAt }` with limits
(title ≤ 120, description ≤ 4000 chars, tags ≤ 8).

Upload API `POST /api/upload` with raw body and headers:
`x-folio-account` (0x), `x-folio-path` (path without the account prefix),
`x-folio-expires` (unix seconds, ≤ 10 min ahead), `x-folio-signature` (base64url JSON
QoreSign `MessageSignature`) over the message
`folio:v1:upload|<account>|<path>|<sha3 of body>|<size>|<expires>`.
The server verifies the signature against the account's registered keys
(`verifyMessageWithChain`, `requirePq: true`), checks the account is linked and active in
FolioMarket, the path pattern, size limits (chunk ≤ 1 MiB + overhead, json ≤ 64 KiB, preview
≤ 2 MiB) and per-account/IP rate limits, then `put` with `allowOverwrite` only for
`card.json`. Reads use the public Blob base URL (`VITE_BLOB_BASE`).

## 5. Delivery (`core/src/delivery.ts`, used by the bot and the seller's browser)

`deliverPending({ deliverer: FolioKey, sellers?: Address[] })`: for each `Purchased` of a
listing whose seller has this deliverer (`isDeliverer`) and whose purchase is `Paid` within
its window, plus each redelivery need (a buyer's newer active account without a delivery,
a listing version newer than the last delivered one): read the recipient card from storage,
`resolveRecipient` against chain keys, open the file key sealed to the deliverer, check it
against `keyCommitment`, seal the licence, upload it, call `deliver`. Idempotent.

Bot: `bot/` package. CLI `folio-bot watch|once|status` (polls every 20 s) and the same
code behind `web/api/bot/[action].ts` (`deliver?purchaseId=`, `sweep`, `health`) for the
demo seller's bot when `BOT_MNEMONIC` is set. A GitHub Actions schedule calls `sweep`
every 5 minutes. The buyer's browser pings the listing's `botUrl` right after `buy`.

## 6. Web app (Vite + React 18 + TypeScript, React Router, TanStack Query)

Pure black and white: background `#000`, text `#fff`, greys only for borders and muted
text, no colour accents. Status is shown with words and icons, never colour alone.
Self-hosted fonts (Inter variable, JetBrains Mono). Strict CSP, no third-party scripts.

Routes: `/` landing · `/explore` · `/l/:id` listing + checkout · `/library` · `/view/:purchaseId`
viewer · `/sell` · `/dashboard` (seller) · `/send` · `/inbox` · `/account` · `/verify` ·
`/inspect/:listingId` (what the server and chain store) · `/arbiter` · `/how-it-works` ·
`/status` · 404.

Wallet: QoreX via `@qorechain/qorex-types` (`window.qorex.native`), as in Purser.
E2E: Playwright + `@qorechain/qorex-wallet-mock` (profile `current`) against the live
testnet, using `FOLIO_E2E_SELLER_MNEMONIC` / `FOLIO_E2E_BUYER_MNEMONIC` from `.env`.

## 7. Repo layout

```
contracts/   Hardhat 3 + viem: FolioMarket.sol, HybridTx.sol, tests, deploy
core/        @folio/core: isomorphic TS library (browser + Node)
web/         Vite app + Vercel functions (api/)
bot/         @folio/bot: delivery bot CLI
scripts/     accounts, spike, live end-to-end runs
docs/        SPEC, ARCHITECTURE, THREAT_MODEL, AUDIT
```
Secrets live only in `.env` (git-ignored): `FOLIO_DEPLOYER_MNEMONIC`, `FOLIO_BOT_MNEMONIC`,
`FOLIO_DEMO_SELLER_MNEMONIC`, `FOLIO_E2E_SELLER_MNEMONIC`, `FOLIO_E2E_BUYER_MNEMONIC`.
Never print or commit them.
