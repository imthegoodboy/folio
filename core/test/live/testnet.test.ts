/**
 * Live tests on the QoreChain testnet (qorechain-diana): a fresh Folio key is
 * funded by the owner account in FOLIO_E2E_BUYER_MNEMONIC, registers its
 * ML-DSA-87 and ML-KEM-1024 keys, and everything that depends on keys
 * registered on chain is checked against the chain itself. Run with
 * `pnpm --filter @folio/core test:live`. Prints only addresses and tx hashes.
 */
import { decodeEpochKey, isQoreSealError, open as qoresealOpen, signRecipientCard, type SealRecipient } from "@qorechain/qoreseal";
import { beforeAll, describe, expect, it } from "vitest";
import {
  CHUNK_SIZE,
  PURPOSE,
  balance,
  cardBytes,
  classicalKeyOf,
  collectBytes,
  createFolioKey,
  decryptFile,
  encryptFile,
  ensureKeysRegistered,
  equalBytes,
  formatQor,
  fromUtf8,
  isFolioError,
  kemStatus,
  keyMatchesCommitment,
  licenseAad,
  lower,
  makeCard,
  newFileKey,
  openFileKey,
  openLicense,
  parseCard,
  paths,
  pqcStatus,
  randomBytes,
  registerKemKey,
  registerPqcKey,
  sameAddress,
  sealFileKey,
  sealLicense,
  sendQor,
  sha3Hex,
  signUpload,
  utf8,
  verifiedRecipient,
  waitForBalance,
  type FolioKey,
} from "../../src/index.ts";
import { verifyUploadRequest } from "../../src/server.ts";
import { cfg, ownerAccount, show } from "./env.ts";

/** Top-up of the fresh Folio key: 3 QOR, as the owner's QoreX link transaction sends by default. */
const TOP_UP = 3_000_000n;

let owner: FolioKey;
let key: FolioKey;
/** The fresh key as a sender sees it: resolved from its card and checked against its keys on chain. */
let recipient: SealRecipient;

async function codeOf(p: Promise<unknown> | (() => unknown)): Promise<string> {
  try {
    await (typeof p === "function" ? p() : p);
    return "no error";
  } catch (e) {
    if (isFolioError(e)) return e.code;
    if (isQoreSealError(e)) return `QoreSeal ${e.code}`;
    return `other: ${(e as Error).message}`;
  }
}

beforeAll(async () => {
  owner = await ownerAccount();
  key = await createFolioKey();
  show("owner (funding account)", `${owner.address} ${owner.evm}`);
  show("fresh Folio key", `${key.address} ${key.evm}`);
  const need = TOP_UP + 1_000_000n;
  const have = await balance(cfg, owner.address);
  if (have < need) throw new Error(`${owner.address} has ${formatQor(have)}; the live tests need at least ${formatQor(need)} (faucet: https://dashboard.qorechain.io/faucet).`);
  const fund = await sendQor(cfg, owner, key.address, TOP_UP, "folio: live test top-up");
  show("top-up 3 QOR", fund.txHash);
  expect(await waitForBalance(cfg, key.address, TOP_UP, 90_000)).toBe(TOP_UP);
});

describe("key registration", () => {
  it("registers the ML-DSA-87 key once; a second call answers already", async () => {
    const first = await registerPqcKey(cfg, key);
    expect(first.status).toBe("registered");
    show("ML-DSA-87 registration", first.txHash!);
    expect(await registerPqcKey(cfg, key)).toEqual({ status: "already" });
    const s = await pqcStatus(cfg, key.evm);
    expect(s.registered).toBe(true);
    expect(s.publicKey && equalBytes(s.publicKey, key.account.pqc.publicKey)).toBe(true);
  });

  it("publishes the ML-KEM-1024 key once; the registry holds exactly the local key", async () => {
    const first = await registerKemKey(cfg, key);
    expect(first.status).toBe("registered");
    show("ML-KEM-1024 registration", first.txHash!);
    expect(await registerKemKey(cfg, key)).toEqual({ status: "already" });
    const k = await kemStatus(cfg, key.address, key.seal.mlkemPublicKey);
    expect(k.registered).toBe(true);
    expect(k.matches).toBe(true);
    expect(k.publicKey && equalBytes(k.publicKey, key.seal.mlkemPublicKey)).toBe(true);
    expect((await kemStatus(cfg, key.evm, randomBytes(1568))).matches).toBe(false);
    expect(await ensureKeysRegistered(cfg, key)).toEqual({ pqc: { status: "already" }, kem: { status: "already" } });
  });
});

describe("recipient cards against the chain", () => {
  it("makeCard: the stored card verifies against the keys registered on chain", async () => {
    const card = parseCard(JSON.parse(fromUtf8(cardBytes(makeCard(cfg, key)))));
    recipient = await verifiedRecipient(cfg, key.address, card);
    expect(equalBytes(recipient.mlkemPublicKey, key.seal.mlkemPublicKey)).toBe(true);
    expect(recipient.x25519PublicKey && equalBytes(recipient.x25519PublicKey, key.seal.x25519PublicKey)).toBe(true);
    const byEvm = await verifiedRecipient(cfg, key.evm, card);
    expect(byEvm.x25519PublicKey && equalBytes(byEvm.x25519PublicKey, key.seal.x25519PublicKey)).toBe(true);
  });

  it("refuses a card for a different key", async () => {
    const other = await createFolioKey();
    // Another key's own card, presented for this key.
    expect(await codeOf(verifiedRecipient(cfg, key.address, makeCard(cfg, other)))).toBe("CARD_INVALID");
    // A forged card: the other key's signed card with this key's address written in (QoreSeal refuses to sign one outright).
    const forged = { ...makeCard(cfg, other), address: key.address };
    expect(await codeOf(verifiedRecipient(cfg, key.address, forged))).toBe("CARD_INVALID");
    // Signed by this key, but carrying seal keys that are not the ML-KEM-1024 key it registered.
    const swapped = signRecipientCard({ chainId: cfg.chainId, address: key.address, keys: other.seal, classicalKey: classicalKeyOf(key), pqKey: { secretKey: key.account.pqc.secretKey } });
    expect(await codeOf(verifiedRecipient(cfg, key.address, swapped))).toBe("CARD_INVALID");
    // A key with nothing registered on chain cannot be sealed to at all.
    expect(["KEM_KEY_MISSING", "PQC_KEY_MISSING"]).toContain(await codeOf(verifiedRecipient(cfg, other.address, makeCard(cfg, other))));
  });
});

describe("licences sealed to the chain-verified key", () => {
  it("open with the exact SPEC aad and with no other", async () => {
    const fileKey = newFileKey(1);
    const ctx = { chainId: cfg.chainId, market: cfg.market, purchaseId: 1n, listingId: 1n, version: 1, recipient: key.evm };
    const aad = licenseAad(ctx);
    expect(aad).toBe(`folio:v1:license|qorechain-diana|${cfg.market.toLowerCase()}|1|1|1|${key.evm.toLowerCase()}`);
    const envelope = sealLicense({ ...ctx, fileKey, recipientKeys: recipient });

    expect(equalBytes(openLicense({ ...ctx, envelope, keys: key.seal }).key, fileKey.key)).toBe(true);
    const raw = qoresealOpen({ chainId: cfg.chainId, purpose: PURPOSE.license, envelope, keys: key.seal, aad: utf8(aad) });
    expect(equalBytes(decodeEpochKey(raw).key, fileKey.key)).toBe(true);

    const wrongAad = utf8(licenseAad({ ...ctx, purchaseId: 2n }));
    expect(await codeOf(() => qoresealOpen({ chainId: cfg.chainId, purpose: PURPOSE.license, envelope, keys: key.seal, aad: wrongAad }))).toBe("QoreSeal DECRYPTION_FAILED");
    for (const other of [{ purchaseId: 2n }, { listingId: 2n }, { version: 2 }, { recipient: lower(owner.evm) }]) {
      expect(await codeOf(() => openLicense({ ...ctx, ...other, envelope, keys: key.seal }))).toBe("DECRYPTION_FAILED");
    }
    expect(await codeOf(() => openLicense({ ...ctx, envelope, keys: owner.seal }))).toBe("DECRYPTION_FAILED");
  });
});

describe("file encryption end to end", () => {
  it("encrypts a 3 MiB file, seals and reopens its key, decrypts it and detects every kind of tampering", async () => {
    const data = randomBytes(3 * CHUNK_SIZE);
    const enc = await encryptFile(data, { version: 1, includeFingerprint: true, name: "folio-live-test.bin", type: "application/octet-stream" });
    expect(enc.manifest.chunks.map((c) => c.size)).toEqual([CHUNK_SIZE, CHUNK_SIZE, CHUNK_SIZE]);
    expect(enc.fingerprint).toBe(sha3Hex(data));

    // The seller seals the file key to its chain-verified key; a deliverer opens it and checks the commitment.
    const sealedKey = sealFileKey({ chainId: cfg.chainId, fileId: enc.fileId, version: 1, fileKey: enc.fileKey, recipients: [recipient] });
    const fileKey = openFileKey({ chainId: cfg.chainId, fileId: enc.fileId, version: 1, envelope: sealedKey, keys: key.seal });
    expect(keyMatchesCommitment(enc.fileId, 1, fileKey, enc.keyCommitment)).toBe(true);
    expect(await codeOf(() => openFileKey({ chainId: cfg.chainId, fileId: enc.fileId, version: 2, envelope: sealedKey, keys: key.seal }))).toBe("DECRYPTION_FAILED");

    const stored = () => new Map<number, Uint8Array>([[0, enc.manifestBlob], ...enc.chunks.map((c) => [c.index, c.blob] as [number, Uint8Array])]);
    const open = (blobs: Map<number, Uint8Array>, contentRoot: string = enc.contentRoot) =>
      decryptFile({ fetchChunk: async (i) => blobs.get(i) ?? null, fileKey, fileId: enc.fileId, contentRoot });

    const out = await collectBytes(await open(stored()));
    expect(out.length).toBe(data.length);
    expect(sha3Hex(out)).toBe(sha3Hex(data));

    const flipped = stored();
    const chunk2 = Uint8Array.from(flipped.get(2)!);
    chunk2[chunk2.length - 100] ^= 0x01;
    flipped.set(2, chunk2);
    expect(await codeOf(collectBytes(await open(flipped)))).toBe("CHUNK_TAMPERED");

    const swapped = stored();
    swapped.set(1, stored().get(3)!);
    swapped.set(3, stored().get(1)!);
    expect(await codeOf(collectBytes(await open(swapped)))).toBe("CHUNK_TAMPERED");

    const missing = stored();
    missing.delete(3);
    expect(await codeOf(collectBytes(await open(missing)))).toBe("CHUNK_MISSING");

    const manifest = stored();
    const m = Uint8Array.from(enc.manifestBlob);
    m[m.length - 1] ^= 0x01;
    manifest.set(0, m);
    expect(await codeOf(open(manifest))).toBe("DECRYPTION_FAILED");

    expect(await codeOf(open(stored(), sha3Hex("another file")))).toBe("CONTENT_ROOT_MISMATCH");
  });
});

describe("signed uploads against the chain", () => {
  it("signUpload verifies with verifyUploadRequest (verifyMessageWithChain, requirePq) and refuses anything else", async () => {
    // FolioMarket's linked-account check is replaced by "this key is active" here; the market tests run the real one.
    const isActiveAccount = async (a: string) => sameAddress(a, key.evm);
    const now = Math.floor(Date.now() / 1000);

    const card = cardBytes(makeCard(cfg, key));
    const headers = signUpload(key, paths.card, card, now + 300, cfg.chainId);
    const v = await verifyUploadRequest(cfg, { headers, body: card }, { isActiveAccount });
    expect(v).toMatchObject({
      account: key.evm.toLowerCase(),
      path: "card.json",
      pathname: `${key.evm.toLowerCase()}/card.json`,
      kind: "card",
      size: card.length,
      sha3: sha3Hex(card),
      contentType: "application/json",
      allowOverwrite: true,
      expires: now + 300,
      possessionProven: true,
    });

    // A full sealed chunk, at its real path, is not overwritable.
    const enc = await encryptFile(randomBytes(CHUNK_SIZE), { version: 1, includeFingerprint: false });
    const chunk = enc.chunks[0].blob;
    const path = paths.fileChunk(enc.fileId, 1);
    const c = await verifyUploadRequest(cfg, { headers: signUpload(key, path, chunk, now + 300, cfg.chainId), body: chunk }, { isActiveAccount });
    expect(c).toMatchObject({ kind: "chunk", path, allowOverwrite: false, size: chunk.length });

    // Another body, another account's address, an unregistered key, an inactive account.
    expect(await codeOf(verifyUploadRequest(cfg, { headers, body: utf8("{}") }, { isActiveAccount }))).toBe("SIGNATURE_INVALID");
    expect(await codeOf(verifyUploadRequest(cfg, { headers: { ...headers, "x-folio-account": owner.evm.toLowerCase() }, body: card }, { isActiveAccount: async () => true }))).toBe("SIGNATURE_INVALID");
    const other = await createFolioKey();
    const otherCard = cardBytes(makeCard(cfg, other));
    expect(await codeOf(verifyUploadRequest(cfg, { headers: signUpload(other, paths.card, otherCard, now + 300, cfg.chainId), body: otherCard }, { isActiveAccount: async () => true }))).toBe("PQC_KEY_MISSING");
    expect(await codeOf(verifyUploadRequest(cfg, { headers, body: card }, { isActiveAccount: async () => false }))).toBe("NOT_LINKED");
  });
});
