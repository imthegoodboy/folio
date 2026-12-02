/**
 * Storage (SPEC section 4): public-read Vercel Blob, writes only through
 * `POST /api/upload`, signed by the Folio key. Every object lives under the
 * signing Folio key's lower-case EVM address, so no account can write into
 * another's namespace. Only `card.json` may be overwritten.
 */
import { signMessage, type MessageSignature } from "@qorechain/qoresign";
import { lower } from "./address.ts";
import { NETWORK, type FolioConfig } from "./config.ts";
import { FolioError, isFolioError } from "./errors.ts";
import { classicalKeyOf, type FolioKey } from "./folioKey.ts";
import { MAX_SEALED_CHUNK_BYTES } from "./crypto/file.ts";
import { fromUtf8, isHex16, isHex32, sha3Hex, toBase64Url, utf8 } from "./hex.ts";

// ───────────────────────────── paths ─────────────────────────────

type Uint = bigint | number;
const posInt = (v: Uint, name: string) => {
  const b = BigInt(v);
  if (b < 1n) throw new FolioError("INVALID_ARGUMENT", `${name} must be an integer from 1.`);
  return b.toString(10);
};
const h16 = (v: string) => {
  const s = v.toLowerCase();
  if (!isHex16(s)) throw new FolioError("INVALID_ARGUMENT", "A fileId is 16 bytes of 0x hex.");
  return s;
};
const h32 = (v: string, name: string) => {
  const s = v.toLowerCase();
  if (!isHex32(s)) throw new FolioError("INVALID_ARGUMENT", `${name} must be 32 bytes of 0x hex.`);
  return s;
};

/** Object paths inside an account's namespace (without the `<account>/` prefix). */
export const paths = {
  /** Sealed manifest (0) and chunks (1..n). */
  fileChunk: (fileId: string, index: number) => {
    if (!Number.isInteger(index) || index < 0) throw new FolioError("INVALID_ARGUMENT", "A chunk index is an integer from 0.");
    return `files/${h16(fileId)}/${index}`;
  },
  /** Public listing metadata, named by its SHA3-256. */
  meta: (metaHash: string) => `meta/${h32(metaHash, "metaHash")}.json`,
  /** Public preview image, named by its SHA3-256. */
  preview: (sha3: string, ext: string) => {
    const e = ext.toLowerCase().replace(/^\./, "");
    if (!PREVIEW_EXTENSIONS.includes(e as (typeof PREVIEW_EXTENSIONS)[number])) throw new FolioError("INVALID_ARGUMENT", `A preview is ${PREVIEW_EXTENSIONS.join(", ")}.`);
    return `previews/${h32(sha3, "sha3")}.${e}`;
  },
  /** File key sealed to one deliverer (one of the seller's Folio keys or a bot). */
  fileKey: (fileId: string, version: Uint, deliverer: string) => `keys/${h16(fileId)}/v${posInt(version, "version")}/${lower(deliverer)}`,
  /** Licence envelope for one recipient and version. */
  license: (purchaseId: Uint, recipient: string, version: Uint) => `licenses/${posInt(purchaseId, "purchaseId")}/${lower(recipient)}/v${posInt(version, "version")}`,
  /** Share envelope (one per share: a share always encrypts a new file, so its contentRoot is new). */
  share: (contentRoot: string) => `shares/${h32(contentRoot, "contentRoot")}`,
  /** Recipient card (the only object that may be overwritten). */
  card: "card.json",
} as const;

export const PREVIEW_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif", "avif"] as const;

export type ObjectKind = "chunk" | "meta" | "preview" | "fileKey" | "license" | "share" | "card";

/** Size limits per kind, in bytes (the upload API enforces them). */
export const LIMITS: Record<ObjectKind, number> = {
  chunk: MAX_SEALED_CHUNK_BYTES + 4096,
  meta: 64 * 1024,
  preview: 2 * 1024 * 1024,
  fileKey: 64 * 1024,
  license: 64 * 1024,
  share: 512 * 1024,
  card: 64 * 1024,
};

/** How far ahead an upload signature may expire. */
export const MAX_UPLOAD_AHEAD_SECONDS = 600;

const PATTERNS: [ObjectKind, RegExp][] = [
  ["chunk", /^files\/0x[0-9a-f]{32}\/(0|[1-9][0-9]{0,5})$/],
  ["meta", /^meta\/0x[0-9a-f]{64}\.json$/],
  ["preview", /^previews\/0x[0-9a-f]{64}\.(png|jpg|jpeg|webp|gif|avif)$/],
  ["fileKey", /^keys\/0x[0-9a-f]{32}\/v[1-9][0-9]{0,9}\/0x[0-9a-f]{40}$/],
  ["license", /^licenses\/[1-9][0-9]{0,19}\/0x[0-9a-f]{40}\/v[1-9][0-9]{0,9}$/],
  ["share", /^shares\/0x[0-9a-f]{64}$/],
  ["card", /^card\.json$/],
];

/** The kind of an object path, or undefined when the path is not one Folio writes. */
export function classifyPath(path: string): ObjectKind | undefined {
  return PATTERNS.find(([, re]) => re.test(path))?.[0];
}

/** MIME type an object is stored with. */
export function contentTypeFor(path: string): string {
  const kind = classifyPath(path);
  if (kind === "meta" || kind === "card") return "application/json";
  if (kind === "preview") {
    const ext = path.slice(path.lastIndexOf(".") + 1);
    return ext === "jpg" ? "image/jpeg" : `image/${ext}`;
  }
  return "application/octet-stream";
}

// ───────────────────────────── signed uploads ─────────────────────────────

export const UPLOAD_HEADERS = {
  account: "x-folio-account",
  path: "x-folio-path",
  expires: "x-folio-expires",
  signature: "x-folio-signature",
} as const;

export type UploadHeaders = Record<(typeof UPLOAD_HEADERS)[keyof typeof UPLOAD_HEADERS], string>;

/** `folio:v1:upload|<account>|<path>|<sha3 of body>|<size>|<expires>`. */
export const uploadMessage = (account: string, path: string, bodySha3: string, size: number, expires: number): string =>
  `folio:v1:upload|${lower(account)}|${path}|${bodySha3.toLowerCase()}|${size}|${expires}`;

/**
 * Sign an upload with the Folio key (QoreSign `signMessage`: secp256k1 +
 * ML-DSA-87). Returns the four request headers; the signature header is the
 * base64url of the JSON `MessageSignature`.
 */
export function signUpload(key: FolioKey, path: string, body: Uint8Array, expires: number, chainId: string = NETWORK.chainId): UploadHeaders {
  const kind = classifyPath(path);
  if (!kind) throw new FolioError("PATH_NOT_ALLOWED", `"${path}" is not a storage path Folio writes.`);
  if (body.length > LIMITS[kind]) throw new FolioError("TOO_LARGE", `This ${kind} is ${body.length} bytes; the limit is ${LIMITS[kind]}.`);
  if (!Number.isInteger(expires) || expires <= 0) throw new FolioError("INVALID_ARGUMENT", "expires is a unix time in seconds.");
  const account = lower(key.evm);
  const message = uploadMessage(account, path, sha3Hex(body), body.length, expires);
  const signature: MessageSignature = signMessage({ chainId, signer: key.address, data: message, classicalKey: classicalKeyOf(key), pqKey: { secretKey: key.account.pqc.secretKey } });
  return {
    [UPLOAD_HEADERS.account]: account,
    [UPLOAD_HEADERS.path]: path,
    [UPLOAD_HEADERS.expires]: String(expires),
    [UPLOAD_HEADERS.signature]: toBase64Url(utf8(JSON.stringify(signature))),
  } as UploadHeaders;
}

export interface UploadResult {
  /** `<account>/<path>`. */
  pathname: string;
  /** Public URL of the object. */
  url: string;
}

function apiUrl(cfg: Pick<FolioConfig, "apiBase">): string {
  if (cfg.apiBase) return `${cfg.apiBase}/api/upload`;
  if (typeof location !== "undefined" && location.origin) return `${location.origin}/api/upload`;
  throw new FolioError("NOT_CONFIGURED", "The upload API is not configured: set VITE_API_BASE or FOLIO_API_BASE.");
}

/** Public URL of an object. */
export function blobUrl(cfg: Pick<FolioConfig, "blobBase">, account: string, path: string): string {
  if (!cfg.blobBase) throw new FolioError("NOT_CONFIGURED", "Storage is not configured: set VITE_BLOB_BASE or FOLIO_BLOB_BASE.");
  return `${cfg.blobBase}/${lower(account)}/${path}`;
}

/**
 * Upload an object to the Folio key's namespace through `/api/upload`.
 * Throws `ALREADY_EXISTS` when an immutable path is taken (HTTP 409), and
 * `UPLOAD_REJECTED` with the server's reason for any other refusal.
 */
export async function upload(cfg: Pick<FolioConfig, "apiBase" | "blobBase" | "chainId">, key: FolioKey, path: string, body: Uint8Array): Promise<UploadResult> {
  const headers = signUpload(key, path, body, Math.floor(Date.now() / 1000) + 300, cfg.chainId);
  let r: Response;
  try {
    r = await fetch(apiUrl(cfg), {
      method: "POST",
      headers: { ...headers, "content-type": contentTypeFor(path) },
      body: body as Uint8Array<ArrayBuffer>,
      signal: AbortSignal.timeout(120_000),
    });
  } catch (e) {
    if (isFolioError(e)) throw e;
    throw new FolioError("NETWORK", "Cannot reach the Folio upload API; check the connection and try again.", { path }, { cause: e });
  }
  const text = await r.text();
  let j: { url?: string; pathname?: string; error?: { code?: string; message?: string } | string; message?: string } = {};
  try {
    j = text ? JSON.parse(text) : {};
  } catch {
    j = {};
  }
  const reason = typeof j.error === "string" ? j.error : (j.error?.message ?? j.message ?? (text && text.length < 300 ? text : ""));
  if (r.status === 409) throw new FolioError("ALREADY_EXISTS", `${path} is already stored and cannot be replaced.`, { path });
  if (r.status === 413) throw new FolioError("TOO_LARGE", reason || `${path} is larger than the upload limit.`, { path });
  if (r.status === 429) throw new FolioError("UPLOAD_REJECTED", reason || "Too many uploads right now; wait a minute and try again.", { path, status: 429 });
  if (!r.ok) throw new FolioError("UPLOAD_REJECTED", reason ? `The upload was refused: ${reason}` : `The upload was refused (HTTP ${r.status}).`, { path, status: r.status });
  const pathname = j.pathname ?? `${lower(key.evm)}/${path}`;
  return { pathname, url: j.url ?? blobUrl(cfg, key.evm, path) };
}

/** Upload, treating "already stored" as success (for idempotent retries of immutable objects). */
export async function uploadOnce(cfg: Pick<FolioConfig, "apiBase" | "blobBase" | "chainId">, key: FolioKey, path: string, body: Uint8Array): Promise<UploadResult & { existed: boolean }> {
  try {
    return { ...(await upload(cfg, key, path, body)), existed: false };
  } catch (e) {
    if (isFolioError(e, "ALREADY_EXISTS")) return { pathname: `${lower(key.evm)}/${path}`, url: blobUrl(cfg, key.evm, path), existed: true };
    throw e;
  }
}

/** Read an object. Returns null when it does not exist. `fresh` bypasses CDN caches (for card.json). */
export async function read(cfg: Pick<FolioConfig, "blobBase">, account: string, path: string, opts: { fresh?: boolean; timeoutMs?: number } = {}): Promise<Uint8Array | null> {
  const url = blobUrl(cfg, account, path) + (opts.fresh ? `?t=${Date.now()}` : "");
  for (let attempt = 0; ; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) });
      if (r.status === 404 || r.status === 403) return null;
      if (!r.ok) {
        if (r.status >= 500 && attempt < 2) {
          await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
          continue;
        }
        throw new FolioError("STORAGE", `Storage answered HTTP ${r.status} for ${path}.`, { path, status: r.status });
      }
      return new Uint8Array(await r.arrayBuffer());
    } catch (e) {
      if (isFolioError(e)) throw e;
      if (attempt < 2) {
        await new Promise((res) => setTimeout(res, 600 * (attempt + 1)));
        continue;
      }
      throw new FolioError("NETWORK", "Cannot reach storage; check the connection and try again.", { path }, { cause: e });
    }
  }
}

/** Read and parse a JSON object; null when it does not exist. */
export async function readJson<T = unknown>(cfg: Pick<FolioConfig, "blobBase">, account: string, path: string, opts: { fresh?: boolean } = {}): Promise<{ value: T; bytes: Uint8Array } | null> {
  const bytes = await read(cfg, account, path, opts);
  if (!bytes) return null;
  try {
    return { value: JSON.parse(fromUtf8(bytes)) as T, bytes };
  } catch (e) {
    throw new FolioError("STORAGE", `${path} in storage is not valid JSON.`, { path }, { cause: e });
  }
}
