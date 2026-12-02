import { sealBatch } from "@qorechain/qoreseal";
import { describe, expect, it } from "vitest";
import {
  CHUNK_SIZE,
  collectBytes,
  computeContentRoot,
  computeKeyCommitment,
  decryptFile,
  decryptFileToBlob,
  encryptFile,
  fileContext,
  fingerprintOf,
  isFolioError,
  keyMatchesCommitment,
  manifestBytes,
  randomBytes,
  sha3Hex,
  type EncryptedFile,
} from "../src/index.ts";

function store(enc: EncryptedFile) {
  const blobs = new Map<number, Uint8Array>([[0, enc.manifestBlob]]);
  for (const c of enc.chunks) blobs.set(c.index, c.blob);
  return { blobs, fetchChunk: async (i: number) => blobs.get(i) ?? null };
}

async function roundTrip(data: Uint8Array, includeFingerprint = true) {
  const enc = await encryptFile(data, { version: 1, includeFingerprint, name: "a.bin", type: "application/octet-stream" });
  const { fetchChunk } = store(enc);
  const dec = await decryptFile({ fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot });
  return { enc, dec, out: await collectBytes(dec) };
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    return isFolioError(e) ? e.code : `other: ${(e as Error).message}`;
  }
}

describe("file encryption", () => {
  it("round-trips a multi-chunk file with a fingerprint", async () => {
    const data = randomBytes(3 * CHUNK_SIZE + 12345);
    const { enc, dec, out } = await roundTrip(data);
    expect(enc.manifest.chunks.length).toBe(4);
    expect(enc.manifest.chunks.map((c) => c.size)).toEqual([CHUNK_SIZE, CHUNK_SIZE, CHUNK_SIZE, 12345]);
    expect(enc.fingerprint).toBe(sha3Hex(data));
    expect(dec.manifest.fingerprint).toBe(enc.fingerprint);
    expect(sha3Hex(out)).toBe(sha3Hex(data));
  });

  it("round-trips an empty file (manifest only)", async () => {
    const { enc, dec, out } = await roundTrip(new Uint8Array(0));
    expect(enc.chunks.length).toBe(0);
    expect(dec.manifest.size).toBe(0);
    expect(out.length).toBe(0);
    expect(enc.contentRoot).toBe(computeContentRoot(enc.fileId, sha3Hex(enc.manifestBlob), []));
  });

  it("handles exactly 1 MiB as one chunk, and 1 MiB + 1 as two", async () => {
    const one = await roundTrip(randomBytes(CHUNK_SIZE), false);
    expect(one.enc.chunks.length).toBe(1);
    expect(one.enc.manifest.fingerprint).toBeUndefined();
    expect(one.out.length).toBe(CHUNK_SIZE);
    const two = await roundTrip(randomBytes(CHUNK_SIZE + 1), false);
    expect(two.enc.chunks.map((c) => c.size)).toEqual([CHUNK_SIZE, 1]);
  });

  it("reads a Blob slice by slice and keeps name and type", async () => {
    const data = randomBytes(2 * CHUNK_SIZE + 7);
    const blob = new Blob([data as Uint8Array<ArrayBuffer>], { type: "application/pdf" });
    const enc = await encryptFile(blob, { version: 3, includeFingerprint: true, name: "book.pdf" });
    expect(enc.manifest.type).toBe("application/pdf");
    expect(enc.manifest.name).toBe("book.pdf");
    expect(enc.fingerprint).toBe(await fingerprintOf(blob));
    const { fetchChunk } = store(enc);
    const { manifest, blob: out } = await decryptFileToBlob({ fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot });
    expect(manifest.size).toBe(data.length);
    expect(out.type).toBe("application/pdf");
    expect(sha3Hex(new Uint8Array(await out.arrayBuffer()))).toBe(sha3Hex(data));
  });

  it("streams chunks to onChunk without keeping them", async () => {
    const seen: number[] = [];
    const enc = await encryptFile(randomBytes(2 * CHUNK_SIZE + 1), { version: 1, includeFingerprint: false, onChunk: (c) => void seen.push(c.index) });
    expect(seen).toEqual([1, 2, 3]);
    expect(enc.chunks).toEqual([]);
  });

  it("detects a tampered chunk", async () => {
    const enc = await encryptFile(randomBytes(2 * CHUNK_SIZE + 99), { version: 1, includeFingerprint: true });
    const { blobs, fetchChunk } = store(enc);
    const bad = Uint8Array.from(blobs.get(2)!);
    bad[bad.length - 5] ^= 1;
    blobs.set(2, bad);
    const dec = await decryptFile({ fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot });
    expect(await codeOf(collectBytes(dec))).toBe("CHUNK_TAMPERED");
  });

  it("detects a swapped chunk and a missing chunk", async () => {
    const enc = await encryptFile(randomBytes(2 * CHUNK_SIZE), { version: 1, includeFingerprint: false });
    const swapped = store(enc);
    const one = swapped.blobs.get(1)!;
    swapped.blobs.set(1, swapped.blobs.get(2)!);
    swapped.blobs.set(2, one);
    const dec = await decryptFile({ fetchChunk: swapped.fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot });
    expect(await codeOf(collectBytes(dec))).toBe("CHUNK_TAMPERED");
    const missing = store(enc);
    missing.blobs.delete(2);
    const dec2 = await decryptFile({ fetchChunk: missing.fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot });
    expect(await codeOf(collectBytes(dec2))).toBe("CHUNK_MISSING");
  });

  it("detects a tampered manifest (damaged bytes, or a re-sealed different manifest)", async () => {
    const enc = await encryptFile(randomBytes(CHUNK_SIZE + 10), { version: 1, includeFingerprint: false, name: "real.bin" });
    const damaged = store(enc);
    const m = Uint8Array.from(enc.manifestBlob);
    m[m.length - 3] ^= 1;
    damaged.blobs.set(0, m);
    expect(await codeOf(decryptFile({ fetchChunk: damaged.fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot }))).toBe("DECRYPTION_FAILED");

    // Someone with the key re-seals a manifest with another name: valid ciphertext, wrong content root.
    const forged = store(enc);
    const other = sealBatch({ epochKey: enc.fileKey, context: fileContext(enc.fileId), batchIndex: 0, data: manifestBytes({ ...enc.manifest, name: "forged.bin" }) });
    forged.blobs.set(0, other.blob);
    expect(await codeOf(decryptFile({ fetchChunk: forged.fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: enc.contentRoot }))).toBe("CONTENT_ROOT_MISMATCH");
  });

  it("refuses the wrong key, the wrong fileId and the wrong content root", async () => {
    const enc = await encryptFile(randomBytes(1000), { version: 1, includeFingerprint: false });
    const { fetchChunk } = store(enc);
    const wrongKey = { epoch: 1n, key: randomBytes(32) };
    expect(await codeOf(decryptFile({ fetchChunk, fileKey: wrongKey, fileId: enc.fileId, contentRoot: enc.contentRoot }))).toBe("DECRYPTION_FAILED");
    const otherEpoch = { epoch: 2n, key: enc.fileKey.key };
    expect(await codeOf(decryptFile({ fetchChunk, fileKey: otherEpoch, fileId: enc.fileId, contentRoot: enc.contentRoot }))).toBe("DECRYPTION_FAILED");
    expect(await codeOf(decryptFile({ fetchChunk, fileKey: enc.fileKey, fileId: "0x" + "00".repeat(16), contentRoot: enc.contentRoot }))).toBe("CHUNK_TAMPERED");
    expect(await codeOf(decryptFile({ fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: "0x" + "11".repeat(32) }))).toBe("CONTENT_ROOT_MISMATCH");
  });

  it("detects a fingerprint that does not match the plaintext", async () => {
    const data = randomBytes(5000);
    const enc = await encryptFile(data, { version: 1, includeFingerprint: true });
    // A manifest whose fingerprint is wrong but whose commitments are right, sealed with the key.
    const lying = sealBatch({ epochKey: enc.fileKey, context: fileContext(enc.fileId), batchIndex: 0, data: manifestBytes({ ...enc.manifest, fingerprint: sha3Hex("something else") }) });
    const root = computeContentRoot(enc.fileId, sha3Hex(lying.blob), enc.manifest.chunks.map((c) => c.ct));
    const { blobs, fetchChunk } = store(enc);
    blobs.set(0, lying.blob);
    const dec = await decryptFile({ fetchChunk, fileKey: enc.fileKey, fileId: enc.fileId, contentRoot: root });
    expect(await codeOf(collectBytes(dec))).toBe("FINGERPRINT_MISMATCH");
  });
});

describe("contentRoot and keyCommitment", () => {
  it("are deterministic and follow the SPEC formulas", () => {
    const fileId = "0x" + "01".repeat(16);
    const ct = ["0x" + "02".repeat(32), "0x" + "03".repeat(32)];
    const mct = "0x" + "04".repeat(32);
    const expectedRoot = sha3Hex(new Uint8Array([...new TextEncoder().encode("folio-content-v1"), ...Array(16).fill(1), ...Array(32).fill(4), ...Array(32).fill(2), ...Array(32).fill(3)]));
    expect(computeContentRoot(fileId, mct, ct)).toBe(expectedRoot);
    expect(computeContentRoot(fileId, mct, ct)).toBe(computeContentRoot(fileId, mct, ct));
    expect(computeContentRoot(fileId, mct, [...ct].reverse())).not.toBe(expectedRoot);

    const key = new Uint8Array(32).fill(9);
    const expectedCommit = sha3Hex(new Uint8Array([...new TextEncoder().encode("folio-key-v1"), ...Array(16).fill(1), 0, 0, 1, 2, ...Array(32).fill(9)]));
    expect(computeKeyCommitment(fileId, 258, key)).toBe(expectedCommit);
    expect(computeKeyCommitment(fileId, 257, key)).not.toBe(expectedCommit);
    expect(keyMatchesCommitment(fileId, 258, { epoch: 258n, key }, expectedCommit)).toBe(true);
    expect(keyMatchesCommitment(fileId, 258, { epoch: 1n, key }, expectedCommit)).toBe(false);
  });
  it("the encrypted file's values match a recomputation", async () => {
    const enc = await encryptFile(randomBytes(CHUNK_SIZE + 3), { version: 2, includeFingerprint: false });
    expect(enc.contentRoot).toBe(computeContentRoot(enc.fileId, sha3Hex(enc.manifestBlob), enc.chunks.map((c) => sha3Hex(c.blob))));
    expect(enc.keyCommitment).toBe(computeKeyCommitment(enc.fileId, 2, enc.fileKey.key));
    expect(enc.fileKey.epoch).toBe(2n);
  });
});
