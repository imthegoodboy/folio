/**
 * File encryption (SPEC section 3). A file version gets a random 32-byte key
 * (a QoreSeal `EpochKey { epoch: version, key }`) and a random 16-byte
 * fileId. Plaintext is cut in 1 MiB chunks; chunk i (from 1) is
 * `sealBatch({ epochKey, context: "folio:file:" + fileId, batchIndex: i })`;
 * the manifest (chunk index 0) lists every chunk's size and its ciphertext and
 * plaintext commitments.
 *
 *   contentRoot   = SHA3-256("folio-content-v1" || fileId || ct(manifest) || ct(1) || … || ct(n))
 *   keyCommitment = SHA3-256("folio-key-v1" || fileId || be32(version) || key)
 */
import { batchSize, isQoreSealError, openBatch, sealBatch, type EpochKey } from "@qorechain/qoreseal";
import { FolioError } from "../errors.ts";
import { be32, concatBytes, equalBytes, fromHex, fromUtf8, isHex16, isHex32, randomBytes, sha3, sha3Stream, toHex, utf8, type Hex } from "../hex.ts";

export type { EpochKey };

/** Plaintext bytes per chunk. */
export const CHUNK_SIZE = 1024 * 1024;
/** Largest file Folio encrypts (keeps the manifest well under one chunk). */
export const MAX_FILE_BYTES = 2 * 1024 * 1024 * 1024;
/** Size of a sealed full chunk: QoreSeal's 83-byte header + context + data. */
export const MAX_SEALED_CHUNK_BYTES = batchSize("folio:file:0x00000000000000000000000000000000".length, CHUNK_SIZE);

const CONTENT_DOMAIN = utf8("folio-content-v1");
const KEY_DOMAIN = utf8("folio-key-v1");

/** The batch context of a file's chunks. */
export const fileContext = (fileId: string): string => `folio:file:${fileId}`;

export interface ManifestChunk {
  i: number;
  size: number;
  /** SHA3-256 of the sealed chunk (QoreSeal ciphertext commitment). */
  ct: Hex;
  /** QoreSeal plaintext commitment of the chunk. */
  pt: Hex;
}

export interface FileManifest {
  v: 1;
  name: string;
  type: string;
  size: number;
  chunkSize: number;
  chunks: ManifestChunk[];
  /** SHA3-256 of the whole plaintext, only when the seller allows public authenticity checks. */
  fingerprint?: Hex;
}

export interface SealedChunk {
  /** 1..n (the manifest is index 0 and is returned separately). */
  index: number;
  blob: Uint8Array;
  /** Plaintext bytes in this chunk. */
  size: number;
  ct: Hex;
  pt: Hex;
}

export interface EncryptFileOptions {
  /** 16 random bytes as `0x` hex; generated when omitted. One fileId per file version. */
  fileId?: Hex;
  /** Listing version this encryption is for (the EpochKey's epoch), from 1. */
  version: number;
  /** Put the plaintext's SHA3-256 in the manifest (lets anyone check a copy is authentic). */
  includeFingerprint: boolean;
  /** File name for the manifest (defaults to `File.name`, else ""). */
  name?: string;
  /** MIME type for the manifest (defaults to `Blob.type`, else application/octet-stream). */
  type?: string;
  /**
   * Called with each sealed chunk as soon as it is sealed (for example to
   * upload it). When set, chunks are not kept in memory and the result's
   * `chunks` is empty. Awaited before the next slice is read.
   */
  onChunk?: (chunk: SealedChunk) => Promise<void> | void;
  /** Progress in plaintext bytes. */
  onProgress?: (doneBytes: number, totalBytes: number) => void;
}

export interface EncryptedFile {
  fileId: Hex;
  version: number;
  /** The file key. Secret: seal it, never store or send it in the clear. */
  fileKey: EpochKey;
  manifest: FileManifest;
  /** The sealed manifest (chunk index 0). */
  manifestBlob: Uint8Array;
  /** Sealed chunks 1..n (empty when `onChunk` consumed them). */
  chunks: SealedChunk[];
  contentRoot: Hex;
  keyCommitment: Hex;
  fingerprint?: Hex;
}

function checkFileId(fileId: string): Hex {
  if (!isHex16(fileId)) throw new FolioError("INVALID_ARGUMENT", "A fileId is 16 bytes of lower-case 0x hex.");
  return fileId;
}

function checkVersion(version: number): number {
  if (!Number.isInteger(version) || version < 1 || version > 0xffffffff) throw new FolioError("INVALID_ARGUMENT", "A version is an integer from 1.");
  return version;
}

/** A new random fileId (16 bytes, lower-case 0x hex). */
export const newFileId = (): Hex => toHex(randomBytes(16));

/** A new random file key for `version`. */
export const newFileKey = (version: number): EpochKey => ({ epoch: BigInt(checkVersion(version)), key: randomBytes(32) });

/** contentRoot = SHA3-256("folio-content-v1" || fileId(16) || ct(manifest) || ct(1) || … || ct(n)). */
export function computeContentRoot(fileId: string, manifestCt: string, chunkCts: readonly string[]): Hex {
  return toHex(sha3(concatBytes(CONTENT_DOMAIN, fromHex(checkFileId(fileId), 16), fromHex(manifestCt, 32), ...chunkCts.map((c) => fromHex(c, 32)))));
}

/** keyCommitment = SHA3-256("folio-key-v1" || fileId(16) || be32(version) || key(32)). */
export function computeKeyCommitment(fileId: string, version: number, key: Uint8Array): Hex {
  if (key.length !== 32) throw new FolioError("INVALID_ARGUMENT", "A file key is 32 bytes.");
  return toHex(sha3(concatBytes(KEY_DOMAIN, fromHex(checkFileId(fileId), 16), be32(checkVersion(version)), key)));
}

/** True when `fileKey` is the key the listing committed to. */
export function keyMatchesCommitment(fileId: string, version: number, fileKey: EpochKey, keyCommitment: string): boolean {
  return fileKey.epoch === BigInt(version) && equalBytes(fromHex(computeKeyCommitment(fileId, version, fileKey.key)), fromHex(keyCommitment.toLowerCase()));
}

const isBlob = (x: unknown): x is Blob => typeof Blob !== "undefined" && x instanceof Blob;

async function* slices(input: Blob | Uint8Array): AsyncGenerator<Uint8Array> {
  const size = isBlob(input) ? input.size : input.length;
  for (let o = 0; o < size; o += CHUNK_SIZE) {
    const end = Math.min(size, o + CHUNK_SIZE);
    yield isBlob(input) ? new Uint8Array(await input.slice(o, end).arrayBuffer()) : input.subarray(o, end);
  }
}

/** SHA3-256 of a whole file, reading a Blob in 1 MiB slices. */
export async function fingerprintOf(input: Blob | Uint8Array): Promise<Hex> {
  const h = sha3Stream();
  for await (const s of slices(input)) h.update(s);
  return h.digestHex();
}

/** Canonical manifest bytes (keys in SPEC order). */
export function manifestBytes(m: FileManifest): Uint8Array {
  const o: Record<string, unknown> = {
    v: 1,
    name: m.name,
    type: m.type,
    size: m.size,
    chunkSize: m.chunkSize,
    chunks: m.chunks.map((c) => ({ i: c.i, size: c.size, ct: c.ct, pt: c.pt })),
  };
  if (m.fingerprint) o.fingerprint = m.fingerprint;
  return utf8(JSON.stringify(o));
}

/** Encrypt a file in 1 MiB chunks. Blobs are read slice by slice, never whole. */
export async function encryptFile(input: Blob | Uint8Array, opts: EncryptFileOptions): Promise<EncryptedFile> {
  const version = checkVersion(opts.version);
  const fileId = checkFileId(opts.fileId ?? newFileId());
  const size = isBlob(input) ? input.size : input.length;
  if (size > MAX_FILE_BYTES) throw new FolioError("TOO_LARGE", `Files can be at most ${MAX_FILE_BYTES / 1024 ** 3} GiB.`);
  const fileKey = newFileKey(version);
  const context = fileContext(fileId);
  const fp = opts.includeFingerprint ? sha3Stream() : undefined;

  const chunks: SealedChunk[] = [];
  const entries: ManifestChunk[] = [];
  let done = 0;
  let index = 0;
  opts.onProgress?.(0, size);
  for await (const data of slices(input)) {
    index++;
    fp?.update(data);
    const s = sealBatch({ epochKey: fileKey, context, batchIndex: index, data });
    const chunk: SealedChunk = { index, blob: s.blob, size: data.length, ct: toHex(s.ciphertextCommitment), pt: toHex(s.plaintextCommitment) };
    entries.push({ i: index, size: chunk.size, ct: chunk.ct, pt: chunk.pt });
    if (opts.onChunk) await opts.onChunk(chunk);
    else chunks.push(chunk);
    done += data.length;
    opts.onProgress?.(done, size);
  }

  const name = opts.name ?? (typeof File !== "undefined" && input instanceof File ? input.name : "");
  const type = opts.type ?? (isBlob(input) && input.type ? input.type : "application/octet-stream");
  const fingerprint = fp?.digestHex();
  const manifest: FileManifest = { v: 1, name, type, size, chunkSize: CHUNK_SIZE, chunks: entries, ...(fingerprint ? { fingerprint } : {}) };
  const sealedManifest = sealBatch({ epochKey: fileKey, context, batchIndex: 0, data: manifestBytes(manifest) });
  const manifestCt = toHex(sealedManifest.ciphertextCommitment);
  return {
    fileId,
    version,
    fileKey,
    manifest,
    manifestBlob: sealedManifest.blob,
    chunks,
    contentRoot: computeContentRoot(fileId, manifestCt, entries.map((e) => e.ct)),
    keyCommitment: computeKeyCommitment(fileId, version, fileKey.key),
    fingerprint,
  };
}

// ───────────────────────────── decryption ─────────────────────────────

/** Parse and check a manifest's JSON. Throws `MANIFEST_INVALID`. */
export function parseManifest(bytes: Uint8Array): FileManifest {
  const bad = (why: string) => new FolioError("MANIFEST_INVALID", `The file's manifest is not valid: ${why}.`);
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(fromUtf8(bytes));
  } catch {
    throw bad("it is not JSON");
  }
  if (!m || typeof m !== "object" || Array.isArray(m)) throw bad("it is not an object");
  const allowed = new Set(["v", "name", "type", "size", "chunkSize", "chunks", "fingerprint"]);
  for (const k of Object.keys(m)) if (!allowed.has(k)) throw bad(`unknown field "${k}"`);
  if (m.v !== 1) throw bad("unknown version");
  if (typeof m.name !== "string" || m.name.length > 1024) throw bad("bad name");
  if (typeof m.type !== "string" || m.type.length > 255) throw bad("bad type");
  if (!Number.isSafeInteger(m.size) || (m.size as number) < 0 || (m.size as number) > MAX_FILE_BYTES) throw bad("bad size");
  if (m.chunkSize !== CHUNK_SIZE) throw bad("unsupported chunk size");
  if (!Array.isArray(m.chunks)) throw bad("no chunk list");
  if (m.fingerprint !== undefined && !isHex32(m.fingerprint)) throw bad("bad fingerprint");
  const size = m.size as number;
  const expected = Math.ceil(size / CHUNK_SIZE);
  if (m.chunks.length !== expected) throw bad(`it lists ${m.chunks.length} chunks for ${size} bytes`);
  let total = 0;
  const chunks = (m.chunks as unknown[]).map((c, n) => {
    const e = c as Record<string, unknown>;
    if (!e || typeof e !== "object" || Object.keys(e).some((k) => !["i", "size", "ct", "pt"].includes(k))) throw bad(`chunk ${n + 1} is malformed`);
    if (e.i !== n + 1) throw bad(`chunk ${n + 1} has index ${String(e.i)}`);
    const last = n === expected - 1;
    if (!Number.isSafeInteger(e.size) || (e.size as number) <= 0 || (e.size as number) > CHUNK_SIZE || (!last && e.size !== CHUNK_SIZE)) throw bad(`chunk ${n + 1} has a bad size`);
    if (!isHex32(e.ct) || !isHex32(e.pt)) throw bad(`chunk ${n + 1} has a bad commitment`);
    total += e.size as number;
    return { i: e.i as number, size: e.size as number, ct: e.ct as Hex, pt: e.pt as Hex };
  });
  if (total !== size) throw bad("chunk sizes do not add up to the file size");
  return { v: 1, name: m.name, type: m.type, size, chunkSize: CHUNK_SIZE, chunks, ...(m.fingerprint ? { fingerprint: m.fingerprint as Hex } : {}) };
}

function openChunk(blob: Uint8Array, fileKey: EpochKey, context: string, index: number) {
  try {
    const o = openBatch({ blob, keys: [fileKey] });
    if (o.context !== context || o.batchIndex !== BigInt(index) || o.epoch !== fileKey.epoch) {
      throw new FolioError("CHUNK_TAMPERED", `Chunk ${index} belongs to another file or position.`, { index });
    }
    return o;
  } catch (e) {
    if (e instanceof FolioError) throw e;
    if (isQoreSealError(e, "MALFORMED_BATCH")) throw new FolioError("CHUNK_TAMPERED", `Chunk ${index} is damaged.`, { index }, { cause: e });
    throw new FolioError("DECRYPTION_FAILED", index === 0 ? "This key does not open the file: it is the wrong key or the file was changed." : `Chunk ${index} does not decrypt with the file key.`, { index }, { cause: e });
  }
}

export interface DecryptFileArgs {
  /** Fetch sealed chunk `i` (0 = manifest). Should throw (or return null) when it is missing. */
  fetchChunk: (i: number) => Promise<Uint8Array | null>;
  fileKey: EpochKey;
  fileId: string;
  /** The contentRoot recorded on chain (or in a share): the manifest and every chunk are checked against it. */
  contentRoot: string;
  /** Progress in plaintext bytes. */
  onProgress?: (doneBytes: number, totalBytes: number) => void;
  /** How many chunks to fetch ahead (default 3). */
  prefetch?: number;
}

export interface DecryptedFile {
  manifest: FileManifest;
  /**
   * Verified plaintext chunks, in order. The iterator throws on the first
   * mismatch (`CHUNK_TAMPERED`, `CHUNK_MISSING`, `DECRYPTION_FAILED`) and,
   * after the last chunk, `FINGERPRINT_MISMATCH` when the manifest's
   * fingerprint does not match. Treat the output as complete only when the
   * iteration ends without an error.
   */
  chunks: AsyncIterable<Uint8Array>;
}

async function fetchOrThrow(fetchChunk: DecryptFileArgs["fetchChunk"], i: number): Promise<Uint8Array> {
  let b: Uint8Array | null;
  try {
    b = await fetchChunk(i);
  } catch (e) {
    throw new FolioError("CHUNK_MISSING", i === 0 ? "The file's manifest could not be fetched from storage." : `Chunk ${i} could not be fetched from storage.`, { index: i }, { cause: e });
  }
  if (!b) throw new FolioError("CHUNK_MISSING", i === 0 ? "The file's manifest is not in storage." : `Chunk ${i} is not in storage.`, { index: i });
  return b;
}

/**
 * Open a file: fetch and check the manifest against `contentRoot`, then
 * return the manifest and an iterator of verified plaintext chunks.
 */
export async function decryptFile(args: DecryptFileArgs): Promise<DecryptedFile> {
  const fileId = checkFileId(args.fileId.toLowerCase());
  const expectedRoot = args.contentRoot.toLowerCase();
  if (!isHex32(expectedRoot)) throw new FolioError("INVALID_ARGUMENT", "contentRoot must be 32 bytes of 0x hex.");
  const context = fileContext(fileId);

  const manifestBlob = await fetchOrThrow(args.fetchChunk, 0);
  const manifestCt = sha3(manifestBlob);
  const openedManifest = openChunk(manifestBlob, args.fileKey, context, 0);
  const manifest = parseManifest(openedManifest.data);
  const root = computeContentRoot(fileId, toHex(manifestCt), manifest.chunks.map((c) => c.ct));
  if (root !== expectedRoot) {
    throw new FolioError("CONTENT_ROOT_MISMATCH", "The file in storage does not match the content root recorded for it: it was changed or replaced.", { expected: expectedRoot, actual: root });
  }

  const ahead = Math.max(1, Math.min(8, args.prefetch ?? 3));
  async function* chunks(): AsyncGenerator<Uint8Array> {
    const fp = manifest.fingerprint ? sha3Stream() : undefined;
    const pending = new Map<number, Promise<Uint8Array>>();
    const n = manifest.chunks.length;
    const request = (i: number) => {
      if (i <= n && !pending.has(i)) {
        const p = fetchOrThrow(args.fetchChunk, i);
        p.catch(() => undefined);
        pending.set(i, p);
      }
    };
    let done = 0;
    args.onProgress?.(0, manifest.size);
    for (let i = 1; i <= n; i++) {
      for (let j = i; j < i + ahead; j++) request(j);
      const blob = await pending.get(i)!;
      pending.delete(i);
      const entry = manifest.chunks[i - 1];
      if (!equalBytes(sha3(blob), fromHex(entry.ct))) throw new FolioError("CHUNK_TAMPERED", `Chunk ${i} in storage does not match the manifest: it was changed.`, { index: i });
      const o = openChunk(blob, args.fileKey, context, i);
      if (o.data.length !== entry.size || !equalBytes(o.plaintextCommitment, fromHex(entry.pt))) {
        throw new FolioError("CHUNK_TAMPERED", `Chunk ${i} decrypted to different content than the manifest records.`, { index: i });
      }
      fp?.update(o.data);
      done += o.data.length;
      args.onProgress?.(done, manifest.size);
      yield o.data;
    }
    if (fp && fp.digestHex() !== manifest.fingerprint) {
      throw new FolioError("FINGERPRINT_MISMATCH", "The decrypted file does not match the fingerprint the seller published.", { expected: manifest.fingerprint });
    }
  }
  return { manifest, chunks: chunks() };
}

/** Collect a decrypted file into a Blob (typed with the manifest's MIME type). */
export async function collectBlob(file: DecryptedFile): Promise<Blob> {
  const parts: BlobPart[] = [];
  for await (const c of file.chunks) parts.push(c as Uint8Array<ArrayBuffer>);
  return new Blob(parts, { type: file.manifest.type || "application/octet-stream" });
}

/** Collect a decrypted file into one byte array. */
export async function collectBytes(file: DecryptedFile): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const c of file.chunks) parts.push(c);
  return concatBytes(...parts);
}

/** `decryptFile` + `collectBlob`. */
export async function decryptFileToBlob(args: DecryptFileArgs): Promise<{ manifest: FileManifest; blob: Blob }> {
  const f = await decryptFile(args);
  return { manifest: f.manifest, blob: await collectBlob(f) };
}
