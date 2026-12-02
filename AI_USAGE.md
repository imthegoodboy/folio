# AI usage

Folio was built by a solo developer working with **Kiro** (Anthropic Claude) as an AI
pair programmer. This file records what the AI did, what the person did, and how the
AI's output was checked.

## What the AI did

**Architecture and design.** Read the QoreChain docs, the QoreSeal, QoreSign and SDK
type definitions, and the existing Purser project (another QoreChain entry by the same
developer) to design the system before writing any code. Wrote `docs/SPEC.md`, a
binding specification for all three packages (contract, library, web app).

**Feasibility spike.** Wrote `scripts/spike.ts` and ran it against the live testnet to
confirm that ML-KEM key registration, recipient cards, hybrid seal-and-open (with `aad`
binding), and chunked file encryption through `sealBatch` all work before building on
them. The spike succeeded with real on-chain transactions.

**Contract.** Wrote `contracts/contracts/FolioMarket.sol` from the spec: 13 signed
intent functions, escrow with CEI and reentrancy guards, ML-DSA-87 verification via
`pqcVerify`, hybrid-tx proof check for account linking, state machine (Paid →
Delivered → Released / Disputed / Refunded / Resolved), `HybridTx.sol` (copied from
Purser). Wrote the full test suite (`contracts/test/FolioMarket.ts`, 132 tests) with
real ML-DSA-87 signatures. Wrote the deploy script and the testnet smoke check.

**Core library.** Wrote `@folio/core`: Folio key management with Argon2id passphrase
encryption, ML-KEM key registration and recipient card verification, file encryption
(1 MiB chunked `sealBatch` + AES-256-GCM, SHA3-256 commitments), licence sealing
with `aad` binding, intent string builders matching the spec exactly, market reads and
event log scanning, delivery, storage upload signature. Wrote 74 unit tests and a 7-step
live testnet test suite.

**Web app.** Wrote the design system (pure black and white, all CSS tokens, no
framework), 17 pages, 30+ components, PDF/image/audio/video/text viewers (pdfjs-dist
with a local worker), QoreX wallet connection (adapted from Purser), data hooks layer
connecting TanStack Query to the live FolioMarket contract on testnet, CSP headers and
Vercel deployment configuration.

**Deployment.** Wrote deploy scripts, deployed FolioMarket to the QoreChain testnet
(block 11153811), ran smoke checks, deployed the web app to Vercel, and set up the
Vercel environment variables.

## What the person did

- Decided the product direction (pay-to-unlock files), name and colour scheme.
- Funded the testnet accounts and provided the QOR for fees.
- Read the architecture proposal and approved it.
- Monitored the AI's output for correctness and security at each step.
- Uploaded the demo video and submitted the project.

## How the AI's output was checked

- **Contract:** 132 tests with real ML-DSA-87 signatures run before deployment; a live
  smoke check ran 13 assertions against the deployed contract.
- **Core library:** 74 unit tests plus a 7-step live testnet suite.
- **Web app:** TypeScript strict mode + `noEmit` typecheck; a Vite production build with
  no errors.
- **On chain:** every transaction in the README's table is a real transaction on the
  QoreChain testnet (`qorechain-diana`) and can be verified on the explorer.

## Tools used

- **Kiro** (Anthropic Claude) — the AI pair programmer for the entire project.
- **QoreChain SDK, QoreSeal, QoreSign** — QoreChain's official kits.
- **Hardhat 3, Vite, React, TanStack Query, pdfjs-dist** — standard open-source libraries.
