# @folio/core

The Folio library: Folio keys, QoreSeal file encryption, licences and shares,
signed FolioMarket intents and calls, storage paths and signed uploads,
delivery, and the buyer's verified open. It runs in the browser and in Node
20+ and implements [docs/SPEC.md](../docs/SPEC.md) sections 0, 1, 3, 4 and 5.

```ts
import { configFrom, createFolioKey, ensureKeysRegistered } from "@folio/core";   // browser + Node
import { verifyUploadRequest, httpStatusFor } from "@folio/core/server";           // Node only (upload API)
```

- `@folio/core` (`src/index.ts`) reaches no Node built-in. A unit test walks
  its import graph and fails on `node:*`, a Node built-in, `server.ts` or an
  undeclared package.
- `@folio/core/server` (`src/server.ts`) re-exports everything in
  `@folio/core` and adds the upload API helpers.
- Nothing in the library logs. `FolioKey.mnemonic`, `FolioKey.account`
  (secret keys), `FolioKey.seal` and every `EpochKey` are secrets: never log,
  store in the clear or send them. Errors never carry them.
- Every failure Folio throws on purpose is a `FolioError` with a stable
  `code` and a one-sentence `message`. `explain(err)` turns any error
  (Folio, QoreSeal, QoreSign, viem, network, FolioMarket revert) into one
  sentence for people.
- Amounts: native amounts are `bigint` uqor, EVM amounts (`price`,
  `msg.value`) are `bigint` wei. 1 QOR = 10^6 uqor = 10^18 wei.
- Addresses are accepted as `qor1…` or `0x…` everywhere. Everything signed,
  hashed or used in a path is lower-case `0x` hex.

## Scripts

| Command | What it does |
| --- | --- |
| `pnpm --filter @folio/core typecheck` | `tsc --noEmit` |
| `pnpm --filter @folio/core test` | unit tests (`test/*.test.ts`), no network, no secrets |
| `pnpm --filter @folio/core test:live` | live tests on the testnet (`test/live/*.test.ts`); each run funds a fresh Folio key with 3 QOR from `FOLIO_E2E_BUYER_MNEMONIC` in the repository's `.env` (plus about 0.2 QOR of fees) and prints only addresses and transaction hashes |

## Formats

### Intents (FolioMarket calls from a Folio key)

The Folio key's ML-DSA-87 key signs the QoreSign message bytes
`"qorechain-msg-v1|" + chainId + "|" + data` (raw 4627-byte signature), where

```
data = folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>|<field>|<field>…
```

`market` and `sender` (the Folio key) are lower-case `0x` hex, integers are
decimal, bools are `1` / `0`, bytes32 values lower-case `0x` hex. `nonce` is
`nonces(sender)`; `deadline` is chain time + 600 s by default (at most 3600 s).

| action | function | fields, in order |
| --- | --- | --- |
| `deliverer` | `setDeliverer` | deliverer, allowed |
| `list` | `createListing` | price, supply, deliveryWindow, disputeWindow, arbiter, contentRoot, keyCommitment, metaHash |
| `update` | `updateListing` | listingId, price, supply, active |
| `version` | `publishVersion` | listingId, contentRoot, keyCommitment, metaHash |
| `buy` | `buy` (payable) | listingId, price (= `msg.value`, wei), version |
| `deliver` | `deliver` | purchaseId, recipient, version, envelopeHash |
| `confirm` | `confirm` | purchaseId |
| `dispute` | `dispute` | purchaseId, reasonHash |
| `resolve` | `resolve` | purchaseId, buyerBps |
| `cancel` | `cancelPurchase` | purchaseId |
| `share` | `share` | recipientsHash = `keccak256(abi.encodePacked(recipients))`, envelopeHash, contentRoot |

### Owner memos (QoreX bank sends)

| Memo | Transaction |
| --- | --- |
| `folio:v1:link:<folioKeyEvm>:<market>` | owner → Folio key `MsgSend` (the top-up, default 3 QOR), hybrid-signed in QoreX; then the Folio key calls `linkAccount` with its TxRaw |
| `folio:v1:unlink:<folioKeyEvm>:<market>` | owner → owner 1 uqor `MsgSend`; anyone relays it to `unlinkAccount`. Unlinking is final |

### Files

- File key: 32 random bytes per file version, as QoreSeal `EpochKey { epoch: version, key }`.
- `fileId`: 16 random bytes, lower-case `0x` hex.
- Chunks: plaintext in 1 MiB (1,048,576-byte) chunks; chunk `i` (from 1) is
  `sealBatch({ epochKey, context: "folio:file:" + fileId, batchIndex: i, data })`.
- Manifest: chunk index 0, sealed the same way, JSON with keys in this order:
  `{ "v": 1, "name", "type", "size", "chunkSize": 1048576, "chunks": [{ "i", "size", "ct", "pt" }], "fingerprint"? }`.
  `ct` = SHA3-256 of the sealed chunk, `pt` = QoreSeal plaintext commitment,
  `fingerprint` = SHA3-256 of the whole plaintext (only when the seller allows it).
- `contentRoot = SHA3-256("folio-content-v1" ‖ fileId(16 bytes) ‖ ct(manifest) ‖ ct(1) ‖ … ‖ ct(n))`.
- `keyCommitment = SHA3-256("folio-key-v1" ‖ fileId(16 bytes) ‖ be32(version) ‖ key(32 bytes))`.
- Opening checks the manifest and every chunk against `ct` / `pt` and
  `contentRoot`, each chunk's context, index and epoch, and the plaintext
  against `fingerprint`. Any mismatch throws.

### Sealed keys (QoreSeal, hybrid ML-KEM-1024 + X25519)

| Envelope | purpose | aad | plaintext |
| --- | --- | --- | --- |
| file key for the seller's keys and bots | `folio-filekey` | `folio:v1:filekey\|<chainId>\|<fileId>\|<version>` | `encodeEpochKey(fileKey)` |
| licence (one buyer Folio key) | `folio-license` | `folio:v1:license\|<chainId>\|<market>\|<purchaseId>\|<listingId>\|<version>\|<recipient>` | `encodeEpochKey(fileKey)` |
| share (every active Folio key of every recipient owner, plus the sender) | `folio-share` | `folio:v1:share\|<chainId>\|<market>\|<senderAccount>\|<contentRoot>` | JSON `{ "v": 1, "epochKey": "0x<encodeEpochKey>", "fileId", "storage": "<0x Folio key holding the file>", "name"? }` |

`envelopeHash = SHA3-256(envelope bytes)`. Recipients are always resolved
from their recipient card and checked against the ML-DSA-87 and ML-KEM-1024
keys they registered on chain (`verifiedRecipient` / `recipientFor`).

### Storage paths (inside `<folioKeyEvm>/`, public read)

| Path | Content | Overwrite |
| --- | --- | --- |
| `files/<fileId>/<i>` | sealed manifest (0) and chunks (1..n) | no |
| `meta/<metaHash>.json` | listing metadata (canonical bytes) | no |
| `previews/<sha3>.<png\|jpg\|jpeg\|webp\|gif\|avif>` | public preview image | no |
| `keys/<fileId>/v<version>/<delivererEvm>` | file key sealed to one deliverer (the seller's own Folio keys and allowed bots) | no |
| `licenses/<purchaseId>/<recipientEvm>/v<version>` | licence envelope | no |
| `shares/<contentRoot>` | share envelope | no |
| `card.json` | recipient card | yes |

Size limits (`LIMITS`): chunk = one sealed 1 MiB chunk + 4 KiB, meta / card /
fileKey / licence 64 KiB, preview 2 MiB, share 512 KiB.

### Listing metadata (`meta/<metaHash>.json`, `metaHash` = SHA3-256 of the exact bytes)

`{ v: 1, title, description, category, tags[], fileId, fileName?, fileType, fileSize, pages?, preview?: { path, sha3, type }, fingerprint?, botUrl?, createdAt }`,
keys in this order, absent optional fields omitted, no whitespace. Limits:
title 1-120 characters, description 0-4000, category 1-40, at most 8 distinct
tags of 1-32, fileName 255, fileType 127, botUrl `https://` (or
`http://localhost`), `createdAt` `YYYY-MM-DDTHH:MM:SSZ`, 64 KiB in total.

### Signed uploads (`POST <apiBase>/api/upload`, raw body)

| Header | Value |
| --- | --- |
| `x-folio-account` | the Folio key, lower-case `0x` |
| `x-folio-path` | path without the account prefix |
| `x-folio-expires` | unix seconds, at most 600 s ahead |
| `x-folio-signature` | base64url (no padding) of the JSON QoreSign `MessageSignature` (secp256k1 + ML-DSA-87) |

Signed message: `folio:v1:upload|<account>|<path>|<sha3 of body>|<size>|<expires>`.
The server (`verifyUploadRequest`) checks the headers, the path pattern, the
size limit, the expiry, the signature against the account's keys on chain
(`verifyMessageWithChain`, `requirePq: true`) and that the account is an
active Folio key in FolioMarket. It returns the Blob `pathname` and
`allowOverwrite` (true only for `card.json`).

### Mnemonic encryption (`EncryptedMnemonic`)

Argon2id (hash-wasm; m = 65536 KiB = 64 MiB, t = 3, p = 1, 16-byte random
salt, 32-byte key) and AES-256-GCM (WebCrypto, 12-byte random IV, 128-bit
tag, aad `folio:v1:mnemonic`), stored as JSON
`{ v: 1, kdf: { name: "argon2id", m, t, p, salt }, cipher: { name: "AES-256-GCM", iv }, ct }`
with base64url `salt`, `iv` and `ct`. Passphrases have at least 10 characters.

## API

Signatures as exported. `Uint` is `bigint | number`. `Cfg` is `FolioConfig`;
functions that need less take a `Pick<FolioConfig, …>`, so a full config always works.

### config

| Export | Description |
| --- | --- |
| `NETWORK` | Testnet constants: `chainId` `qorechain-diana`, `evmChainId` 9800, `rest`, `rpc`, `evmRpc`, `explorer`, `faucet`, `denom` `uqor`. |
| `PRECOMPILES` | `{ pqcVerify: "0x…0a01", pqcKeyStatus: "0x…0a02" }`. |
| `GAS_PRICE_UQOR = 0.12` | Native fee per gas unit, in uqor. |
| `interface FolioConfig { rest; rpc; evmRpc; chainId; evmChainId; explorer; market: Address; deployBlock: bigint; blobBase; apiBase }` | What every chain or storage call takes. |
| `configFrom(env?: Record<string, string \| undefined>): FolioConfig` | Config from `VITE_*` / plain env names (`VITE_QORE_REST\|QORE_REST`, `…_RPC`, `…_EVM_RPC`, `VITE_FOLIO_MARKET\|FOLIO_MARKET`, `VITE_FOLIO_DEPLOY_BLOCK\|FOLIO_DEPLOY_BLOCK`, `VITE_BLOB_BASE\|FOLIO_BLOB_BASE\|BLOB_BASE`, `VITE_API_BASE\|FOLIO_API_BASE`), defaulting to SPEC section 0 and `src/generated/market.ts`. |
| `marketDeployed(cfg): boolean` | True when `cfg.market` is not the zero address. |
| `requireMarket(cfg): Address` | The market address; throws `NOT_DEPLOYED` when there is none. |
| `txUrl(cfg, hash)`, `addressUrl(cfg, address)`, `blockUrl(cfg, height)` | Explorer links. |
| `FOLIO_MARKET` | `{ address, deployBlock, chainId, nativeChainId, abi }` from `src/generated/market.ts` (written by `contracts/scripts/generated.ts`). |

### units

| Export | Description |
| --- | --- |
| `UQOR_PER_QOR`, `WEI_PER_UQOR`, `WEI_PER_QOR` | `10^6n`, `10^12n`, `10^18n`. |
| `toUqor(qor: string \| number): bigint` | Parse "1.5" (at most 6 decimals) to uqor; throws `RangeError`. |
| `qorToWei(qor): bigint`, `uqorToWei(uqor): bigint` | To wei. |
| `weiToUqor(wei): bigint` | Exact; throws when the amount has sub-uqor precision. |
| `weiToUqorFloor(wei): bigint` | Rounded down. |
| `formatQor(uqor, unit = true): string`, `formatWei(wei, unit = true): string` | "1,234.5 QOR". |

### address

| Export | Description |
| --- | --- |
| `type Address`, `ZERO_ADDRESS` | viem's `0x` address type, the zero address. |
| `toEvm(addr): Address` | EIP-55 form of `qor1…` or `0x…`; throws `TypeError`. |
| `toQor(addr): string` | `qor1…` form. |
| `lower(addr): Address` | Lower-case `0x` form (intents, memos, aad, paths). |
| `isZeroAddress(addr)`, `sameAddress(a, b)`, `isQoreAddress(x)` | Checks. |
| `shortAddress(addr, chars = 4)` | `0x1234…abcd`. |

### hex (bytes)

| Export | Description |
| --- | --- |
| `type Hex` | `` `0x${string}` `` |
| `utf8(s)`, `fromUtf8(bytes)` | UTF-8 (strict decode). |
| `toHex(bytes): Hex`, `fromHex(h, expectedBytes?)`, `lowerHex(h)` | Lower-case `0x` hex. |
| `isHex32(x)`, `isHex16(x)` | Lower-case `0x` + 64 / 32 hex characters. |
| `concatBytes(...parts)`, `be32(n)`, `equalBytes(a, b)` | Byte helpers (`equalBytes` is constant time). |
| `sha3(data)`, `sha3Hex(data)`, `sha3Stream()` | SHA3-256 (bytes, hex, incremental `{ update, digestHex }`). |
| `randomBytes(n)` | From `globalThis.crypto`. |
| `toBase64`, `fromBase64`, `toBase64Url`, `fromBase64Url` | Base64 and strict unpadded base64url. |

### errors

| Export | Description |
| --- | --- |
| `type FolioErrorCode` | `INVALID_ARGUMENT`, `INVALID_MNEMONIC`, `WRONG_PASSPHRASE`, `WEAK_PASSPHRASE`, `MALFORMED_KEY_BLOB`, `NOT_DEPLOYED`, `NOT_CONFIGURED`, `NETWORK`, `TX_REFUSED`, `TX_PENDING`, `TX_NOT_FOUND`, `INSUFFICIENT_FUNDS`, `PQC_KEY_MISSING`, `PQC_KEY_MISMATCH`, `KEM_KEY_MISSING`, `KEM_KEY_MISMATCH`, `CARD_MISSING`, `CARD_INVALID`, `EVM_WINDOW`, `CONTRACT_REFUSED`, `NOT_LINKED`, `ACCOUNT_REVOKED`, `WRONG_OWNER_TX`, `STORAGE`, `ALREADY_EXISTS`, `NOT_FOUND`, `UPLOAD_REJECTED`, `SIGNATURE_INVALID`, `UPLOAD_EXPIRED`, `PATH_NOT_ALLOWED`, `TOO_LARGE`, `MANIFEST_INVALID`, `CONTENT_ROOT_MISMATCH`, `CHUNK_TAMPERED`, `CHUNK_MISSING`, `FINGERPRINT_MISMATCH`, `KEY_COMMITMENT_MISMATCH`, `ENVELOPE_MISMATCH`, `DECRYPTION_FAILED`, `META_INVALID`, `META_HASH_MISMATCH`, `NOT_DELIVERED`, `NOT_YOURS`. |
| `class FolioError extends Error { code; details?; name: "FolioError" }` | `new FolioError(code, message, details?, { cause }?)`. |
| `isFolioError(err, code?): err is FolioError` | Works across package copies. |
| `explain(err: unknown): string` | One sentence for any error. |
| `contractErrorSentence(errorName, args = []): string` | Sentence for a FolioMarket / HybridTx / OpenZeppelin custom error (arguments in declared order); unknown names are spelled out. |
| `KNOWN_CONTRACT_ERRORS: readonly string[]` | The error names with a written sentence. |
| `interface DecodedRevert { errorName; args; sentence; data? }` | |
| `decodeRevertData(data: Hex): DecodedRevert \| undefined` | Decode revert data against the FolioMarket ABI. |
| `decodeMarketError(err): DecodedRevert \| undefined` | Find and decode revert data in a viem / RPC error. |

### rest

| Export | Description |
| --- | --- |
| `getJson<T>(url, { retries = 2, timeoutMs = 15000 }?): Promise<T \| null>` | GET JSON; 404 and gRPC "not found" are `null`; 5xx / 429 / network errors are retried, then `NETWORK`. |

### txraw

| Export | Description |
| --- | --- |
| `splitTxRaw(raw): { body: Hex; authInfo: Hex; classicalSig: Hex }` | The three `linkAccount` / `unlinkAccount` arguments of a single-signer TxRaw. |
| `decodeNativeTx(raw): DecodedNativeTx` | `{ txHash, memo, messages, bankSend?, hybrid, body, authInfo, classicalSig }`. |
| `DecodedMessage`, `DecodedBankSend`, `DecodedNativeTx` | Types. |

### folioKey

| Export | Description |
| --- | --- |
| `interface FolioKey { mnemonic; account: UnifiedAccount; seal: SealKeyPair; address: string; evm: Address }` | A Folio key (secp256k1 + ML-DSA-87 account and ML-KEM-1024 + X25519 seal keys, index 0). |
| `createFolioKey(): Promise<FolioKey>` | New 24-word key. |
| `folioKeyFromMnemonic(mnemonic): Promise<FolioKey>` | Derive; throws `INVALID_MNEMONIC`. |
| `normalizeMnemonic(m): string` | NFKD, trimmed, lower case, single spaces. |
| `classicalKeyOf(key): ClassicalKey` | The eth_secp256k1 key in QoreSign form. |
| `ARGON2_PARAMS` | `{ m: 65536, t: 3, p: 1, saltBytes: 16, keyBytes: 32 }`. |
| `interface EncryptedMnemonic` | See Formats. |
| `encryptMnemonic(mnemonic, passphrase): Promise<EncryptedMnemonic>` | Throws `INVALID_MNEMONIC`, `WEAK_PASSPHRASE`. |
| `decryptMnemonic(blob \| json, passphrase): Promise<string>` | Throws `WRONG_PASSPHRASE`, `MALFORMED_KEY_BLOB`. |
| `parseEncryptedMnemonic(blob \| json): EncryptedMnemonic` | Shape check; throws `MALFORMED_KEY_BLOB`. |
| `recoveryKitText({ mnemonic, owner, account, network?, appUrl?, createdAt? }): string` | The downloadable recovery kit (contains the phrase). |
| `MIN_PASSPHRASE_LENGTH = 10` | |
| `passphraseStrength(p): PassphraseStrength` | `{ score 0-4, label, bits, ok, feedback[] }`, conservative estimate. |

### native (QoreChain native lane)

| Export | Description |
| --- | --- |
| `GAS` | `{ hybrid: 500000, classical: 900000, registerKem: 600000 }`. |
| `balance(cfg, address): Promise<bigint>` | Spendable uqor. |
| `waitForBalance(cfg, address, minUqor, timeoutMs = 60000): Promise<bigint>` | Wait for a top-up; throws `TX_PENDING`. |
| `accountSequence(cfg, address): Promise<{ accountNumber; sequence }>` | Throws `INSUFFICIENT_FUNDS` for an account that does not exist yet. |
| `pqcStatus(cfg, address): Promise<PqcKeyState>` | `{ registered, publicKey?, algorithmId?, possessionProven? }` of the ML-DSA-87 key. |
| `kemStatus(cfg, address, expected?): Promise<KemKeyState>` | `{ registered, publicKey?, algorithmName?, registeredHeight?, matches? }` of the ML-KEM-1024 key. |
| `registerPqcKey(cfg, key): Promise<RegistrationResult>` | One-time classical registration with proof of possession; `{ status: "registered" \| "already", txHash? }`; throws `PQC_KEY_MISMATCH`. |
| `registerKemKey(cfg, key): Promise<RegistrationResult>` | Hybrid `MsgRegisterKEMKey` (algorithm 2); idempotent; throws `PQC_KEY_MISSING`. |
| `ensureKeysRegistered(cfg, key): Promise<{ pqc; kem }>` | Both, in order. |
| `broadcast(cfg, key, messages, { memo?, mode?, gas? }?): Promise<BroadcastResult>` | Sign (hybrid by default), broadcast, wait for inclusion; throws `TX_REFUSED`, `TX_PENDING`, `INSUFFICIENT_FUNDS`, `NETWORK`. |
| `broadcastUnlocked(…)` | The same without taking the account lock (for callers that hold it). |
| `withAccountLock(address, fn)` | Serialise one account's signers in this process (native sequence = EVM nonce). Not re-entrant. |
| `sendMsg(from, to, uqor): EncodeObject`, `sendQor(cfg, key, to, uqor, memo?)` | Bank send (memo at most 256 bytes). |
| `refusalSentence(code, codespace, rawLog): string` | Sentence for a refused native tx. |
| `waitForTx(cfg, hash, timeoutMs = 45000): Promise<IndexedTx>` | REST-indexed tx (`{ txHash, height, code, rawLog, memo, timestamp, events }`). |
| `fetchNativeTx(cfg, hash): Promise<NativeTx \| null>`, `waitForNativeTx(cfg, hash, timeoutMs = 60000)`, `rawTxByHash(cfg, hash)` | RPC `/tx?hash=0x…` (`{ txHash, height, code, log, txRaw }`). |
| `nativeTxHashHex(hash): Hex`, `nativeTxHashFromHex(hex): string` | Native hash ↔ bytes32 (`AccountLinked.nativeTx`). |
| `BroadcastResult`, `BroadcastOptions`, `PqcKeyState`, `KemKeyState`, `RegistrationResult`, `IndexedTx`, `NativeTx` | Types. |

### evm (EVM lane, scoped windows)

| Export | Description |
| --- | --- |
| `folioChain(cfg): Chain`, `publicClient(cfg): PublicClient` | viem chain and shared public client. |
| `chainTime(cfg): Promise<number>` | Latest block timestamp (what FolioMarket checks deadlines against). |
| `secondsPerBlock(cfg): Promise<number>` | Average over 10,000 blocks, cached 10 minutes. |
| `WINDOW` | `{ targetSeconds: 86400, maxTxs: 200n, reserveGasPerTx: 800000n, minRemainingBlocks: 60n }`. |
| `windowStatus(cfg, key): Promise<EvmWindow>`, `windowCovers(w, market, txCostUqor): boolean` | The key's EVM window and whether it covers one more market tx. |
| `ensureMarketWindow(cfg, key, txCostUqor, { force? }?): Promise<EvmWindow>` | Reuse or open a window scoped to FolioMarket only (about a day, 200 txs). |
| `readMarket<T>(cfg, functionName, args = []): Promise<T>` | Read a FolioMarket view. |
| `sendMarketTx(cfg, key, functionName, args, value = 0n): Promise<MarketTxResult>` | Simulate, estimate (+30%), check balance, ensure window, send, wait; reverts become `CONTRACT_REFUSED` with the decoded sentence. |
| `maxFeeUqor(gas, maxFeePerGas): bigint` | Worst-case fee in uqor. |
| `MarketTxResult { hash; blockNumber; gasUsed; logs }`, `EvmWindow` | Types. |

### intents

| Export | Description |
| --- | --- |
| `INTENT_PREFIX = "folio:v1:"`, `MAX_INTENT_AHEAD = 3600`, `DEFAULT_INTENT_TTL = 600`, `ML_DSA_87_SIGNATURE_BYTES = 4627`, `MAX_SHARE_RECIPIENTS = 32` | Constants. |
| `type IntentAction`, `INTENT_ACTIONS` | The 11 actions. |
| `interface IntentHead { market; sender; nonce: Uint; deadline: Uint }` | |
| `interface ListingTerms { price; supply; deliveryWindow; disputeWindow; arbiter; contentRoot; keyCommitment; metaHash }` | `createListing` input. |
| `delivererIntent(h, { deliverer, allowed })`, `listIntent(h, terms)`, `updateIntent(h, { listingId, price, supply, active })`, `versionIntent(h, { listingId, contentRoot, keyCommitment, metaHash })`, `buyIntent(h, { listingId, price, version })`, `deliverIntent(h, { purchaseId, recipient, version, envelopeHash })`, `confirmIntent(h, { purchaseId })`, `disputeIntent(h, { purchaseId, reasonHash })`, `resolveIntent(h, { purchaseId, buyerBps })`, `cancelIntent(h, { purchaseId })`, `shareIntent(h, { recipients, envelopeHash, contentRoot })` | Intent strings (table above). |
| `recipientsHash(recipients): Hex` | `keccak256(abi.encodePacked(address[]))`. |
| `intentSignBytes(data, chainId?): Uint8Array` | `"qorechain-msg-v1|" + chainId + "|" + data`. |
| `signIntent(key, data, chainId?): Hex` | ML-DSA-87 signature; refuses anything that is not a `folio:v1:<action>` intent. |
| `deadlineIn(seconds = 600, now?): bigint` | Deadline 1-3600 s ahead of `now`. |
| `linkMemo(account, market)`, `unlinkMemo(account, market)`, `parseOwnerMemo(memo)` | Owner memos. |

### market (FolioMarket)

Reads (`cfg` needs `evmChainId`, `evmRpc`, `explorer`, `market`):

| Export | Description |
| --- | --- |
| `STATUS`, `type PurchaseStatus` | `None`, `Paid`, `Delivered`, `Disputed`, `Released`, `Refunded`, `Resolved`. |
| `accountInfo(cfg, account): Promise<AccountInfo>` | `{ account, owner (zero if never linked), linkedAt, active }`. |
| `latestAccount(cfg, owner): Promise<Address \| null>` | The owner's latest active Folio key. |
| `nonce(cfg, account): Promise<bigint>` | Next intent nonce. |
| `isDeliverer(cfg, seller, account)`, `delivererAllowed(cfg, seller, deliverer)` | Effective deliverer (own active keys + allowed bots, never unlinked keys); raw `deliverers` mapping. |
| `getListing(cfg, id): Promise<Listing \| null>` | `{ id, seller, price, version, supply, sold, deliveryWindow, disputeWindow, arbiter, active, createdAt }`; null for an unknown id. |
| `getVersion(cfg, listingId, version): Promise<ListingVersion \| null>` | `{ listingId, version, contentRoot, keyCommitment, metaHash, publishedAt }`. |
| `getPurchase(cfg, id): Promise<Purchase \| null>` | `{ id, listingId, buyer, recipient, seller, price, version, status, paidAt, deliveredAt, deliverer, envelopeHash, buyerBps }`. |
| `credit(cfg, owner)`, `activePurchase(cfg, listingId, buyer)` | Withdrawable wei; live purchase id (0 when none). |
| `stats(cfg): Promise<MarketStats>`, `counts(cfg)`, `marketChainId(cfg)` | `{ listings, purchases, volumeWei, delivered }`; `{ listings, purchases, shares }`; the contract's `nativeChainId`. |

Writes (`cfg: FolioConfig`, `key`: the Folio key sending; intent calls return `IntentTxResult` = `MarketTxResult & { intent }`, serialised per key):

| Export | Description |
| --- | --- |
| `linkAccount(cfg, key, owner, ownerTxHash): Promise<{ status: "linked" \| "already"; hash?; blockNumber?; ownerTx }>` | Checks the owner's tx (code 0, hybrid, single `MsgSend` from `owner`, link memo) before spending gas. `already` when active and the owner's latest; throws `NOT_YOURS`, `ACCOUNT_REVOKED`, `PQC_KEY_MISSING`, `WRONG_OWNER_TX`. |
| `unlinkAccount(cfg, relayerKey, account, owner, ownerTxHash)` | Relay the owner's unlink proof. |
| `setDeliverer(cfg, key, deliverer, allowed)` | Allow or stop a bot. |
| `createListing(cfg, key, terms): Promise<IntentTxResult & { listingId }>` | |
| `updateListing(cfg, key, listingId, { price, supply, active })` | |
| `publishVersion(cfg, key, listingId, { contentRoot, keyCommitment, metaHash }): Promise<… & { version }>` | |
| `buy(cfg, key, listingId, { version?, price? }?): Promise<… & { purchaseId }>` | Pays `price` wei; pass what the buyer saw to refuse a silent change. |
| `deliver(cfg, key, { purchaseId, recipient, version, envelopeHash })` | First delivery or redelivery. |
| `confirm(cfg, key, purchaseId)`, `dispute(cfg, key, purchaseId, reasonHash)`, `reasonHash(text): Hex`, `resolve(cfg, key, purchaseId, buyerBps)`, `cancelPurchase(cfg, key, purchaseId)` | Buyer, arbiter and seller actions. |
| `release(cfg, key, purchaseId)`, `refund(cfg, key, purchaseId)`, `withdraw(cfg, key, owner)` | Anyone (no intent). |
| `share(cfg, key, { recipients, envelopeHash, contentRoot }): Promise<… & { shareId }>` | Record a share to 1-32 owners. |

Events (scanned from `deployBlock` in 10,000-block ranges, cached per process, refreshed incrementally):

| Export | Description |
| --- | --- |
| `marketLogs(cfg, { maxAgeMs = 3000 }?): Promise<MarketLog[]>`, `clearEventCache()`, `LOG_RANGE` | All decoded FolioMarket events, oldest first. Throws `NOT_CONFIGURED` without `deployBlock`. |
| `listingEvents(cfg)`, `listingsBySeller(cfg, seller)` | `ListingCreatedEvent[]`. |
| `versionEvents(cfg, listingId?)` | `VersionPublishedEvent[]`. |
| `purchaseEvents(cfg)`, `purchasesByBuyer(cfg, buyer)`, `purchasesBySeller(cfg, seller)`, `purchasesByListing(cfg, listingId)` | `PurchasedEvent[]`. |
| `deliveries(cfg, { purchaseId?, recipient?, deliverer? }?)` | `DeliveredEvent[]`. |
| `sharesTo(cfg, owner)`, `sharesFrom(cfg, owner)` | `SharedEvent[]`. |
| `accountsOf(cfg, owner): Promise<OwnedAccount[]>`, `activeAccountsOf(cfg, owner): Promise<Address[]>` | Every Folio key ever linked to an owner (with state) / the active ones. |
| `deliverersOf(cfg, seller)`, `sellersFor(cfg, deliverer)` | Allowed bots of a seller (confirmed by `isDeliverer`); sellers that allowed a deliverer. |
| `versionPublisher(cfg, listingId, version): Promise<Address>` | The Folio key that recorded a version (its namespace holds the version's files). |
| `AccountInfo`, `Listing`, `ListingVersion`, `Purchase`, `MarketStats`, `IntentTxResult`, `MarketLog`, `AccountLinkedEvent`, `ListingCreatedEvent`, `VersionPublishedEvent`, `PurchasedEvent`, `DeliveredEvent`, `SharedEvent`, `DelivererSetEvent`, `OwnedAccount` | Types. |

### crypto/file

| Export | Description |
| --- | --- |
| `CHUNK_SIZE` (1 MiB), `MAX_FILE_BYTES` (2 GiB), `MAX_SEALED_CHUNK_BYTES` | Sizes. |
| `fileContext(fileId)` | `"folio:file:" + fileId`. |
| `newFileId(): Hex`, `newFileKey(version): EpochKey` | Random. |
| `encryptFile(input: Blob \| Uint8Array, { version, includeFingerprint, fileId?, name?, type?, onChunk?, onProgress? }): Promise<EncryptedFile>` | Chunks, manifest, `contentRoot`, `keyCommitment`; Blobs are read slice by slice; with `onChunk` chunks are streamed out, not kept. |
| `decryptFile({ fetchChunk, fileKey, fileId, contentRoot, onProgress?, prefetch? }): Promise<DecryptedFile>` | Checks the manifest against `contentRoot`, then yields verified chunks; throws `CONTENT_ROOT_MISMATCH`, `CHUNK_TAMPERED`, `CHUNK_MISSING`, `DECRYPTION_FAILED`, `FINGERPRINT_MISMATCH`, `MANIFEST_INVALID`. |
| `collectBlob(file)`, `collectBytes(file)`, `decryptFileToBlob(args)` | Collect a decrypted file. |
| `computeContentRoot(fileId, manifestCt, chunkCts)`, `computeKeyCommitment(fileId, version, key)`, `keyMatchesCommitment(fileId, version, fileKey, keyCommitment)` | SPEC formulas. |
| `fingerprintOf(input)`, `manifestBytes(manifest)`, `parseManifest(bytes)` | |
| `EpochKey`, `FileManifest`, `ManifestChunk`, `SealedChunk`, `EncryptFileOptions`, `EncryptedFile`, `DecryptFileArgs`, `DecryptedFile` | Types. |

### crypto/keys

| Export | Description |
| --- | --- |
| `PURPOSE` | `{ fileKey: "folio-filekey", license: "folio-license", share: "folio-share" }`. |
| `envelopeHash(envelope): Hex` | SHA3-256 of the envelope. |
| `fileKeyAad({ chainId, fileId, version })`, `sealFileKey({ …, fileKey, recipients })`, `openFileKey({ …, envelope, keys })` | File key for the seller's keys and bots. |
| `licenseAad({ chainId, market, purchaseId, listingId, version, recipient })`, `sealLicense({ …, fileKey, recipientKeys })`, `openLicense({ …, envelope, keys })` | Licences; open fails with `DECRYPTION_FAILED` for any other context. |
| `shareAad({ chainId, market, senderAccount, contentRoot })`, `sealShareKey({ …, payload, recipients })`, `openShareKey({ …, envelope, keys }): SharePayload` | Shares (`SharePayload { fileKey, fileId, storageAccount, name? }`). |
| `FileKeyContext`, `LicenseContext`, `ShareContext`, `SharePayload` | Types. |

### cards

| Export | Description |
| --- | --- |
| `makeCard(cfg, key, issuedAt?): RecipientCard` | Sign the key's recipient card (store it at `card.json`). |
| `cardBytes(card)`, `parseCard(json)` | Stored bytes; shape check (`CARD_INVALID`). |
| `verifiedRecipient(cfg, address, card): Promise<SealRecipient>` | Hybrid recipient after checking the card against both keys on chain; throws `CARD_INVALID`, `KEM_KEY_MISSING`, `PQC_KEY_MISSING`, `NETWORK`. |
| `fetchCard(cfg, account)`, `recipientFor(cfg, account)` | Read `card.json` (fresh); read + verify (`CARD_MISSING`). |
| `RecipientCard`, `SealRecipient` | Types (QoreSeal). |

### storage

| Export | Description |
| --- | --- |
| `paths` | `fileChunk(fileId, i)`, `meta(metaHash)`, `preview(sha3, ext)`, `fileKey(fileId, version, deliverer)`, `license(purchaseId, recipient, version)`, `share(contentRoot)`, `card`. |
| `classifyPath(path): ObjectKind \| undefined`, `contentTypeFor(path)`, `LIMITS`, `PREVIEW_EXTENSIONS`, `MAX_UPLOAD_AHEAD_SECONDS = 600`, `type ObjectKind` | Path rules. |
| `UPLOAD_HEADERS`, `type UploadHeaders`, `uploadMessage(account, path, bodySha3, size, expires)` | Upload format. |
| `signUpload(key, path, body, expires, chainId?): UploadHeaders` | The four headers. |
| `upload(cfg, key, path, body): Promise<UploadResult>`, `uploadOnce(…): Promise<UploadResult & { existed }>` | POST to `${apiBase}/api/upload` (`ALREADY_EXISTS` on 409, `UPLOAD_REJECTED`, `TOO_LARGE`, `NETWORK`); `uploadOnce` treats 409 as done. |
| `blobUrl(cfg, account, path)`, `read(cfg, account, path, { fresh?, timeoutMs? }?)`, `readJson(cfg, account, path, { fresh? }?)` | Public reads (`null` when missing). |

### meta

| Export | Description |
| --- | --- |
| `interface ListingMeta`, `META_LIMITS` | See Formats. |
| `newMeta(input): ListingMeta` | Fills `v` and `createdAt`, validates. |
| `metaIssues(value): string[]`, `validateMeta(value)` | Every problem as a sentence; throws `META_INVALID`. |
| `metaBytes(meta)`, `metaHash(meta)` | Canonical bytes and their SHA3-256. |
| `parseMeta(bytes, expectedHash?)`, `readMeta(cfg, account, hash)` | Parse after checking the hash (`META_HASH_MISMATCH`). |

### publish (seller and sender flows)

| Export | Description |
| --- | --- |
| `encryptAndUpload(cfg, key, input, { version, includeFingerprint, …, concurrency?, onUploaded? }): Promise<UploadedFile>` | Encrypt and upload chunks (a few at a time) and the manifest. |
| `grantFileKey(cfg, key, { fileId, version, fileKey, deliverers }): Promise<GrantResult>` | Seal the file key to each deliverer (cards checked on chain); reports skipped ones. |
| `openGrantedFileKey(cfg, key, { storageAccount, fileId, version }): Promise<EpochKey \| null>` | Open the file key sealed to this key. |
| `sellerDeliverers(cfg, seller)` | The seller's active keys + allowed bots. |
| `uploadPreview(cfg, key, image, type)` | Upload a preview; returns the `preview` field. |
| `publishListing(cfg, key, { input, meta, terms, includeFingerprint, deliverers?, onProgress? }): Promise<PublishResult>` | Encrypt, upload, metadata, grants, `createListing`. |
| `publishNewVersion(cfg, key, listingId, { input, meta, includeFingerprint, deliverers?, onProgress? })` | The same with `publishVersion`. |
| `shareFile(cfg, key, { input, recipients, name?, type?, includeFingerprint?, onProgress? }): Promise<ShareResult>` | Share with 1-32 owner accounts (refuses Folio keys, `CARD_MISSING` for owners nobody can seal to). |
| `UploadedFile`, `GrantResult`, `ListingMetaInput`, `PublishResult`, `ShareResult` | Types. |

### delivery

| Export | Description |
| --- | --- |
| `deliverPending({ cfg, deliverer, sellers?, log? }): Promise<DeliveryReport>` | Every pending first delivery and redelivery for the sellers this key delivers for. Idempotent. |
| `deliverOne(ctx, purchaseId): Promise<DeliveryReport>` | One purchase. |
| `deliveringFor(ctx): Promise<Address[]>` | Sellers this key delivers for (own owner + sellers that allowed it, confirmed by `isDeliverer`). |
| `DeliveryContext`, `DeliveryDone`, `DeliveryReport { delivered, skipped, failed, checked }` | Types; `log` lines never contain secrets. |

### library (buyer and recipient)

| Export | Description |
| --- | --- |
| `openPurchase(cfg, key, purchaseId): Promise<PurchaseHandle>` | Latest delivery to this key → licence → `envelopeHash` → open → `keyCommitment`; the handle's `decrypt()` checks `contentRoot` and the fingerprint. Throws `NOT_YOURS`, `NOT_DELIVERED`, `ENVELOPE_MISMATCH`, `DECRYPTION_FAILED`, `KEY_COMMITMENT_MISMATCH`, `NOT_FOUND`. |
| `openShare(cfg, key, sharedEvent \| { shareId }): Promise<ShareHandle>` | Open a share sent to the key's owner. |
| `library(cfg, key): Promise<LibraryItem[]>`, `inbox(cfg, key): Promise<SharedEvent[]>` | The owner's purchases and shares, newest first. |
| `OpenCheck`, `FileHandle`, `PurchaseHandle`, `ShareHandle`, `LibraryItem` | Types; `checks` lists every passed check for the viewer and verify pages. |

### server (`@folio/core/server`, Node)

| Export | Description |
| --- | --- |
| `verifyUploadRequest(cfg, { headers, body }, { now?, isActiveAccount? }?): Promise<VerifiedUpload>` | Every upload check of SPEC section 4 except storage and rate limits; returns `{ account, path, pathname, kind, size, sha3, contentType, allowOverwrite, expires, possessionProven }`. |
| `verifyUploadSignature({ chainId, headers, body, pqPublicKey, now? })` | The same signature check against a known ML-DSA-87 key, offline. |
| `parseSignatureHeader(value): MessageSignature` | Decode `x-folio-signature`. |
| `httpStatusFor(err): number` | 400 / 401 / 403 / 409 / 413 / 429 / 502 / 503, 500 for unexpected errors. |
| `createRateLimiter({ limit, windowMs, maxKeys? }): RateLimiter` | In-memory sliding window (`take(key) → { ok, retryAfterSeconds }`). |
| `bodyFromBase64(b64)` | For platforms that pass the body as base64. |
| `VerifiedUpload`, `RateLimiter` | Types. |

## Differences from SPEC.md

- File keys for deliverers are stored one envelope per deliverer at
  `keys/<fileId>/v<version>/<deliverer>`, not one shared envelope at
  `keys/<fileId>/v<version>`. Objects are immutable, so a single envelope
  could never be sealed to a bot the seller allows later or to the seller's
  next device; per-deliverer envelopes can be added at any time.
- The share envelope's plaintext is a JSON payload (file key, `fileId`, the
  Folio key holding the file, optional name), because the `Shared` event does
  not say where the file is. SPEC section 3 does not fix the share plaintext.
