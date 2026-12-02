# Folio

**Sell and share files that only the buyer can open.** Files are encrypted in the seller's browser before they are uploaded. When someone buys a file, its key is sealed to the buyer with ML-KEM-1024 (FIPS 203) + X25519. The payment waits in an escrow contract on the QoreChain testnet and is released when the file is delivered. Every listing, purchase, delivery, dispute and share carries an ML-DSA-87 (FIPS 204) signature, verified on chain by the `pqcVerify` precompile.

- **Live app:** https://folio-ruddy-rho.vercel.app
- **Demo video:** https://youtu.be/INSERT_LINK_HERE
- **Contract:** `FolioMarket` at [`0xCD95B67ed0B18de5a331711254641C3784491c6f`](https://explore.qore.network/address/0xCD95B67ed0B18de5a331711254641C3784491c6f) on the QoreChain testnet (`qorechain-diana`, EVM chain 9800)
- **Track:** Encrypted Apps · Build Before Q-Day Developer Fest 2026

## Why

Files shared over the internet are stored and transmitted in plain text, authenticated with classical ECDSA keys that a quantum computer will forge. A person who records your traffic today can read your files and forge your signatures after Q-Day.

Folio addresses both: files are encrypted before they leave the seller's device (ML-KEM-1024 + AES-256-GCM), and every action is signed with ML-DSA-87, a NIST-standardised lattice scheme that a quantum computer cannot break.

## What Folio does

| | |
| --- | --- |
| **Files encrypted before upload** | The seller's browser splits the file into 1 MiB chunks, encrypts each with AES-256-GCM under a fresh key, and uploads only ciphertext. The file name is also private (sealed in a manifest). |
| **Keys sealed per buyer** | QoreSeal (ML-KEM-1024 + X25519 hybrid) seals the file key to the buyer's registered on-chain key. No one else can open it, even with the storage database. |
| **Escrow, automatic refund** | The FolioMarket contract holds the payment. If the key is not delivered within the listing's window (1 minute to 7 days), anyone can trigger a refund. No operator holds the funds. |
| **Post-quantum signatures on everything** | Listings, purchases, deliveries, disputes, shares: all carry a 4627-byte ML-DSA-87 signature. The contract checks it with the `pqcVerify` precompile (0x...0a01). |
| **Key binding on chain** | Before sealing, the sender reads the recipient's ML-KEM key from the chain's KEM registry and checks it against their signed recipient card. A swapped key is refused. |
| **In-browser viewer** | PDFs, images, audio and video open in the browser. No data leaves. |
| **Private sends** | Send a file to up to 32 QoreX accounts without payment: each key envelope is sealed to that account's on-chain key. |
| **Delivery bots** | Sellers can authorise a small self-hosted bot to deliver keys while they are offline, without giving it any ability to move money. |

## How a purchase works

```
Seller's browser                      FolioMarket contract              Buyer's browser
────────────────                      ───────────────────               ───────────────
Encrypt file (sealBatch, AES-256-GCM)                                                 
Sign listing with ML-DSA-87      ──►  pqcVerify checks the signature                 
                                                                                      
                                 ◄──  buyer calls buy(), price in escrow              
Delivery bot / seller browser:                                                        
  Read buyer's ML-KEM key from chain                                                  
  Verify recipient card (ML-DSA-87)                                                   
  Seal file key with QoreSeal                                                         
  Upload sealed key (licence)                                                         
  Call deliver() with envelope hash  ──►  pqcVerify checks the signature             
                                                                        Open sealed key
                                                                        Verify keyCommitment
                                                                        Decrypt chunks
                                                                        Check contentRoot
```

## Track requirements (Encrypted Apps)

| Requirement | Where in Folio | Proof |
| --- | --- | --- |
| **ML-KEM-1024 encryption** | Every file key and share key is sealed with QoreSeal hybrid (ML-KEM-1024 + X25519) | `core/src/crypto/keys.ts`, `contracts/test/FolioMarket.ts` |
| **Registered recipient keys** | Sellers and buyers register ML-KEM-1024 keys with `MsgRegisterKEMKey`; the sender reads the registry before sealing | `core/src/native.ts`, `/qorechain/pqc/v1/kem/{address}` |
| **ML-DSA key binding** | `signRecipientCard` and `verifyRecipientCard` check each key against both registered keys on chain | `core/src/cards.ts`, `@qorechain/qoreseal` |
| **Client-side encryption and decryption** | The seller's browser encrypts; the buyer's browser decrypts; Folio's servers only hold ciphertext | `core/src/crypto/file.ts`, `web/src/components/viewer/` |

## What is on chain

| # | What | Transaction |
| --- | --- | --- |
| 1 | ML-DSA-87 key registration (deployer) | [25124AEF…](https://explore.qore.network/tx/25124AEFFDE0A60A838E913C0039EE9514304EC8BBF141ED7B3849B84A4F0A8A) |
| 2 | FolioMarket deployed to `qorechain-diana` | [0x1976d1b8…](https://explore.qore.network/tx/0x1976d1b8dba4b4e81b8dc7455fd532044f605420b6a9e0dc9d0ef1025f514ded) |
| 3 | Feasibility spike: ML-KEM key registration for a fresh inbox | [CDD8B6AB…](https://explore.qore.network/tx/CDD8B6AB7D0DAD5B46C92F38DECC00F7C12D23443440D550C6BC5DC2FC56CBF2) |
| 4 | Feasibility spike: hybrid MsgSend with link memo | [B58020B5…](https://explore.qore.network/tx/B58020B5FC00A3EF2997EA8ADC4B362BF415B50324372EFD0139BFA117761DAF) |
| 5 | Live test: ML-DSA-87 registration, ML-KEM registration, recipient card, sealed licence | [60A3C1BD…](https://explore.qore.network/tx/60A3C1BDC2A5A2EF503E40D18810BB409770D989E84BFED11A2841E1080A873C) |

## Security properties

- **Storage breach:** an attacker gets only AES-256-GCM ciphertext and ML-KEM sealed envelopes. No file key is ever stored in plain text.
- **Harvest now, decrypt later:** ML-KEM-1024 + X25519 hybrid. Both have to be broken to recover a file key.
- **Key swap attack:** the sender checks the recipient's registered key against their signed recipient card. `verifyRecipientCard` throws if they differ.
- **Stolen classical key (Q-Day):** listings, purchases and deliveries need ML-DSA-87. A stolen secp256k1 key cannot list a file, approve a delivery, or redirect a payment.
- **No operator holding funds:** `FolioMarket` has no admin, no owner, no pause switch. Funds are credited to sellers and refunded to buyers automatically; anyone can trigger a timed-out refund.
- **Honest limits:** Folio is not DRM. Once a buyer has decrypted the file, they have it. The key size and chunk count are visible on chain, revealing the rough file size.

## Repo layout

```
contracts/   FolioMarket.sol (Solidity 0.8.28), HybridTx.sol, 132 tests, deploy
core/        @folio/core: isomorphic TypeScript library (browser + Node 20+)
web/         Vite + React app and Vercel API routes
bot/         @folio/bot: delivery bot
scripts/     Testnet accounts, feasibility spike, end-to-end runner
docs/        SPEC.md (binding specification)
```

## Run it locally

**Prerequisites:** Node 20+, pnpm 12 (`corepack enable`), a QoreX wallet on testnet.

```sh
git clone https://github.com/imthegoodboy/folio && cd folio
pnpm install
pnpm --filter @folio/web dev
# open http://localhost:5173
```

**Run the contract tests:**
```sh
pnpm --filter @folio/contracts test
# 132 passing
```

**Run the core library tests:**
```sh
pnpm --filter @folio/core test
# 74 passing

# Live testnet tests (needs FOLIO_E2E_BUYER_MNEMONIC in .env)
pnpm --filter @folio/core test:live
```

**Deploy the contract (testnet):**
```sh
# Put your FOLIO_DEPLOYER_MNEMONIC in .env
pnpm --filter @folio/contracts build
pnpm --filter @folio/contracts run deploy:testnet
pnpm --filter @folio/contracts run abi   # writes core/src/generated/market.ts
```

## Testnet addresses

| Role | Address |
| --- | --- |
| FolioMarket contract | `0xCD95B67ed0B18de5a331711254641C3784491c6f` / `qor1fel0s5as9hrm3njx2m63lafe0v3wve3hewpr4g` |
| Deployer / demo seller | `qor126y3rr4585kgqnpxxh473mns375qj6de4l36rf` |
| Demo delivery bot | `qor1kcuqcju0exdwvpf03s72dtk4l8gctg4vdxg5rk` |
| E2E buyer | `qor1at4vldylyw3g7ewv9r2622gxnvrclcft9yq98e` |

## Kits and network features used

- `@qorechain/qoreseal` — ML-KEM-1024 + X25519 hybrid envelopes, recipient cards, epoch keys
- `@qorechain/sdk` — PQC key registration, KEM key registration, hybrid transactions, EVM windows
- `@qorechain/pqc` — ML-DSA-87 signing
- `@qorechain/qoresign` — QoreSign message format, recipient card signatures
- `@qorechain/evm` — EVM windows, `evmWindowStatus`, `evmWindowCost`
- `@qorechain/qorex-types` — QoreX wallet connection

Network features: hybrid ML-DSA-87 transactions, PQC key registration with proof of possession, ML-KEM-1024 key registry (QoreSeal), Solidity PQC signature check (`pqcVerify`), Solidity PQC key status (`pqcKeyStatus`), smart accounts and spending rules (EVM windows for the bot), scoped EVM window.

## AI usage

See [AI_USAGE.md](AI_USAGE.md).

## Licence

MIT
