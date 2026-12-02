/**
 * Public listing metadata (SPEC section 4). Stored at
 * `<account>/meta/<metaHash>.json`; `metaHash` = SHA3-256 of the exact bytes,
 * recorded on chain with each listing version.
 */
import type { FolioConfig } from "./config.ts";
import { MAX_FILE_BYTES } from "./crypto/file.ts";
import { FolioError } from "./errors.ts";
import { fromUtf8, isHex16, isHex32, sha3Hex, utf8, type Hex } from "./hex.ts";
import { paths, read } from "./storage.ts";

export interface ListingMeta {
  v: 1;
  title: string;
  description: string;
  category: string;
  tags: string[];
  /** fileId of this version's encrypted file. */
  fileId: Hex;
  fileName?: string;
  fileType: string;
  fileSize: number;
  pages?: number;
  preview?: { path: string; sha3: Hex; type: string };
  /** SHA3-256 of the plaintext, when the seller allows public authenticity checks. */
  fingerprint?: Hex;
  /** The seller's delivery bot, pinged by the buyer's browser after `buy`. */
  botUrl?: string;
  /** `YYYY-MM-DDTHH:MM:SSZ`. */
  createdAt: string;
}

export const META_LIMITS = {
  title: 120,
  description: 4000,
  category: 40,
  tags: 8,
  tag: 32,
  fileName: 255,
  fileType: 127,
  botUrl: 300,
  pages: 100_000,
  bytes: 64 * 1024,
} as const;

const KEYS = ["v", "title", "description", "category", "tags", "fileId", "fileName", "fileType", "fileSize", "pages", "preview", "fingerprint", "botUrl", "createdAt"] as const;

const len = (s: string) => [...s].length;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function urlOk(s: string): boolean {
  try {
    const u = new URL(s);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && (u.hostname === "localhost" || u.hostname === "127.0.0.1");
  } catch {
    return false;
  }
}

/** Everything wrong with a metadata object, as sentences (empty when valid). */
export function metaIssues(value: unknown): string[] {
  const out: string[] = [];
  const m = value as Record<string, unknown>;
  if (!m || typeof m !== "object" || Array.isArray(m)) return ["The metadata is not an object."];
  for (const k of Object.keys(m)) if (!(KEYS as readonly string[]).includes(k)) out.push(`Unknown field "${k}".`);
  if (m.v !== 1) out.push("The metadata version must be 1.");
  if (typeof m.title !== "string" || !m.title.trim()) out.push("The title is required.");
  else if (len(m.title) > META_LIMITS.title) out.push(`The title is at most ${META_LIMITS.title} characters.`);
  if (typeof m.description !== "string") out.push("The description must be text.");
  else if (len(m.description) > META_LIMITS.description) out.push(`The description is at most ${META_LIMITS.description} characters.`);
  if (typeof m.category !== "string" || !m.category.trim()) out.push("The category is required.");
  else if (len(m.category) > META_LIMITS.category) out.push(`The category is at most ${META_LIMITS.category} characters.`);
  if (!Array.isArray(m.tags)) out.push("Tags must be a list.");
  else {
    if (m.tags.length > META_LIMITS.tags) out.push(`At most ${META_LIMITS.tags} tags.`);
    if (m.tags.some((t) => typeof t !== "string" || !t.trim() || len(t) > META_LIMITS.tag)) out.push(`Each tag is 1 to ${META_LIMITS.tag} characters.`);
    if (new Set(m.tags).size !== m.tags.length) out.push("Tags must not repeat.");
  }
  if (!isHex16(m.fileId)) out.push("fileId must be 16 bytes of lower-case 0x hex.");
  if (m.fileName !== undefined && (typeof m.fileName !== "string" || len(m.fileName) > META_LIMITS.fileName)) out.push(`The file name is at most ${META_LIMITS.fileName} characters.`);
  if (typeof m.fileType !== "string" || !m.fileType || len(m.fileType) > META_LIMITS.fileType) out.push("The file type is required (a MIME type).");
  if (!Number.isSafeInteger(m.fileSize) || (m.fileSize as number) < 0 || (m.fileSize as number) > MAX_FILE_BYTES) out.push("The file size must be a whole number of bytes.");
  if (m.pages !== undefined && (!Number.isSafeInteger(m.pages) || (m.pages as number) < 1 || (m.pages as number) > META_LIMITS.pages)) out.push("Pages must be a positive whole number.");
  if (m.preview !== undefined) {
    const p = m.preview as Record<string, unknown>;
    if (!p || typeof p !== "object" || Object.keys(p).some((k) => !["path", "sha3", "type"].includes(k))) out.push("The preview is malformed.");
    else {
      if (!isHex32(p.sha3)) out.push("The preview's sha3 must be 32 bytes of lower-case 0x hex.");
      if (typeof p.path !== "string" || !/^previews\/0x[0-9a-f]{64}\.(png|jpg|jpeg|webp|gif|avif)$/.test(p.path) || (isHex32(p.sha3) && !p.path.startsWith(`previews/${p.sha3}.`)))
        out.push("The preview path must be previews/<sha3>.<ext> of the image.");
      if (typeof p.type !== "string" || !/^image\/(png|jpeg|webp|gif|avif)$/.test(p.type)) out.push("The preview must be a PNG, JPEG, WebP, GIF or AVIF image.");
    }
  }
  if (m.fingerprint !== undefined && !isHex32(m.fingerprint)) out.push("The fingerprint must be 32 bytes of lower-case 0x hex.");
  if (m.botUrl !== undefined && (typeof m.botUrl !== "string" || len(m.botUrl) > META_LIMITS.botUrl || !urlOk(m.botUrl))) out.push("The bot URL must be an https:// address.");
  if (typeof m.createdAt !== "string" || !ISO.test(m.createdAt) || Number.isNaN(Date.parse(m.createdAt))) out.push("createdAt must be YYYY-MM-DDTHH:MM:SSZ.");
  return out;
}

/** Check metadata; throws `META_INVALID` listing every problem. */
export function validateMeta(value: unknown): ListingMeta {
  const issues = metaIssues(value);
  if (issues.length) throw new FolioError("META_INVALID", issues.join(" "), { issues });
  return value as ListingMeta;
}

/** Canonical bytes: keys in SPEC order, optional fields omitted when absent, no whitespace. */
export function metaBytes(meta: ListingMeta): Uint8Array {
  const m = validateMeta(meta);
  const o: Record<string, unknown> = {};
  for (const k of KEYS) {
    const v = (m as unknown as Record<string, unknown>)[k];
    if (v === undefined) continue;
    o[k] = k === "preview" ? { path: m.preview!.path, sha3: m.preview!.sha3, type: m.preview!.type } : v;
  }
  const bytes = utf8(JSON.stringify(o));
  if (bytes.length > META_LIMITS.bytes) throw new FolioError("META_INVALID", `The metadata is ${bytes.length} bytes; the limit is ${META_LIMITS.bytes}.`);
  return bytes;
}

/** SHA3-256 of the canonical bytes. */
export const metaHash = (meta: ListingMeta): Hex => sha3Hex(metaBytes(meta));

/** Metadata for a new listing version (fills `v` and `createdAt`). */
export function newMeta(input: Omit<ListingMeta, "v" | "createdAt"> & { createdAt?: string }): ListingMeta {
  return validateMeta({ v: 1, ...input, createdAt: input.createdAt ?? new Date().toISOString().replace(/\.\d{3}Z$/, "Z") });
}

/** Parse stored metadata, checking its exact bytes against `expectedHash` first. */
export function parseMeta(bytes: Uint8Array, expectedHash?: string): ListingMeta {
  if (expectedHash !== undefined && sha3Hex(bytes) !== expectedHash.toLowerCase()) {
    throw new FolioError("META_HASH_MISMATCH", "The listing's metadata in storage does not match the hash recorded on chain.", { expected: expectedHash });
  }
  let v: unknown;
  try {
    v = JSON.parse(fromUtf8(bytes));
  } catch (e) {
    throw new FolioError("META_INVALID", "The listing's metadata is not valid JSON.", undefined, { cause: e });
  }
  return validateMeta(v);
}

/** Read `<account>/meta/<metaHash>.json` and verify it. Null when it is not in storage. */
export async function readMeta(cfg: Pick<FolioConfig, "blobBase">, account: string, hash: string): Promise<ListingMeta | null> {
  const bytes = await read(cfg, account, paths.meta(hash));
  return bytes ? parseMeta(bytes, hash) : null;
}
