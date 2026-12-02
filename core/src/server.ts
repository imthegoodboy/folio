/**
 * Server-side helpers for the upload API (`/api/upload`). Import from
 * `@folio/core/server`; this entry is not part of the browser bundle.
 *
 * `verifyUploadRequest` checks everything SPEC section 4 asks of an upload
 * except storage and rate limiting, which the API route does with the
 * returned `pathname` / `allowOverwrite` and `createRateLimiter`.
 */
import { fromBase64, verifyMessage, type MessageSignature } from "@qorechain/qoresign";
import { verifyMessageWithChain } from "@qorechain/qoresign/network";
import type { Address, Hex } from "viem";
import { toQor } from "./address.ts";
import type { FolioConfig } from "./config.ts";
import { FolioError, isFolioError, type FolioErrorCode } from "./errors.ts";
import { fromBase64Url, fromUtf8, sha3Hex } from "./hex.ts";
import { accountInfo } from "./market.ts";
import { LIMITS, MAX_UPLOAD_AHEAD_SECONDS, UPLOAD_HEADERS, classifyPath, contentTypeFor, uploadMessage, type ObjectKind } from "./storage.ts";

export * from "./index.ts";

export interface VerifiedUpload {
  /** Lower-case 0x address of the signing Folio key. */
  account: Address;
  /** Path inside the account's namespace. */
  path: string;
  /** `<account>/<path>`: the Blob pathname to `put`. */
  pathname: string;
  kind: ObjectKind;
  size: number;
  sha3: Hex;
  contentType: string;
  /** Only `card.json` may replace an existing object. */
  allowOverwrite: boolean;
  expires: number;
  /** Whether the account's ML-DSA-87 key was registered with a proof of possession. */
  possessionProven: boolean;
}

type HeaderSource = Headers | Record<string, string | string[] | undefined>;

function header(h: HeaderSource, name: string): string | undefined {
  if (typeof (h as Headers).get === "function") return (h as Headers).get(name) ?? undefined;
  const rec = h as Record<string, string | string[] | undefined>;
  const v = rec[name] ?? rec[name.toLowerCase()] ?? Object.entries(rec).find(([k]) => k.toLowerCase() === name)?.[1];
  return Array.isArray(v) ? v[0] : v;
}

/** Decode the `x-folio-signature` header (base64url JSON QoreSign MessageSignature). */
export function parseSignatureHeader(value: string): MessageSignature {
  let s: MessageSignature;
  try {
    s = JSON.parse(fromUtf8(fromBase64Url(value)));
  } catch {
    throw new FolioError("SIGNATURE_INVALID", "The upload signature header is not base64url JSON.");
  }
  const ok =
    s &&
    s.signatureType === "ml-dsa-87-hybrid" &&
    typeof s.classical?.publicKey === "string" &&
    typeof s.classical?.signature === "string" &&
    (s.classical.keyType === "eth_secp256k1" || s.classical.keyType === "secp256k1") &&
    typeof s.pq?.signature === "string" &&
    typeof s.pq?.algorithmId === "number";
  if (!ok) throw new FolioError("SIGNATURE_INVALID", "The upload signature is not a hybrid (secp256k1 + ML-DSA-87) QoreSign signature.");
  return s;
}

interface CheckedHeaders {
  account: Address;
  path: string;
  kind: ObjectKind;
  expires: number;
  signature: MessageSignature;
  message: string;
  sha3: Hex;
}

function checkHeaders(headers: HeaderSource, body: Uint8Array, now: number): CheckedHeaders {
  const accountRaw = header(headers, UPLOAD_HEADERS.account);
  const path = header(headers, UPLOAD_HEADERS.path);
  const expiresRaw = header(headers, UPLOAD_HEADERS.expires);
  const sig = header(headers, UPLOAD_HEADERS.signature);
  if (!accountRaw || !path || !expiresRaw || !sig) throw new FolioError("INVALID_ARGUMENT", "The upload is missing one of the x-folio-account, x-folio-path, x-folio-expires and x-folio-signature headers.");
  if (!/^0x[0-9a-fA-F]{40}$/.test(accountRaw)) throw new FolioError("INVALID_ARGUMENT", "x-folio-account must be a 0x address.");
  const account = accountRaw.toLowerCase() as Address;
  const kind = classifyPath(path);
  if (!kind) throw new FolioError("PATH_NOT_ALLOWED", `"${path.slice(0, 120)}" is not a storage path Folio writes.`);
  if (body.length > LIMITS[kind]) throw new FolioError("TOO_LARGE", `This ${kind} is ${body.length} bytes; the limit is ${LIMITS[kind]}.`, { limit: LIMITS[kind] });
  if (!/^\d{1,12}$/.test(expiresRaw)) throw new FolioError("INVALID_ARGUMENT", "x-folio-expires must be a unix time in seconds.");
  const expires = Number(expiresRaw);
  if (expires < now) throw new FolioError("UPLOAD_EXPIRED", "The upload signature has expired; sign it again.");
  if (expires > now + MAX_UPLOAD_AHEAD_SECONDS) throw new FolioError("UPLOAD_EXPIRED", `The upload signature is valid for more than ${MAX_UPLOAD_AHEAD_SECONDS / 60} minutes, which is not accepted.`);
  const sha3 = sha3Hex(body);
  return { account, path, kind, expires, signature: parseSignatureHeader(sig), message: uploadMessage(account, path, sha3, body.length, expires), sha3 };
}

/**
 * Verify an upload signature locally against a known ML-DSA-87 public key
 * (no network). Throws `SIGNATURE_INVALID`, `PATH_NOT_ALLOWED`, `TOO_LARGE`
 * or `UPLOAD_EXPIRED`.
 */
export function verifyUploadSignature(args: { chainId: string; headers: HeaderSource; body: Uint8Array; pqPublicKey: Uint8Array; now?: number }): { account: Address; path: string; kind: ObjectKind } {
  const c = checkHeaders(args.headers, args.body, args.now ?? Math.floor(Date.now() / 1000));
  try {
    verifyMessage({ chainId: args.chainId, signer: toQor(c.account), data: c.message, signature: c.signature, pqPublicKey: args.pqPublicKey, requirePq: true });
  } catch (e) {
    throw new FolioError("SIGNATURE_INVALID", "The upload signature does not verify for this account, path and body.", undefined, { cause: e });
  }
  return { account: c.account, path: c.path, kind: c.kind };
}

/**
 * Everything the upload API checks before storing: headers, path pattern,
 * size limit, expiry (at most 10 minutes ahead), the hybrid signature
 * against the account's keys registered on QoreChain (`requirePq`), and that
 * the account is an active (linked) Folio key in FolioMarket.
 *
 * `isActiveAccount` replaces the FolioMarket check (for tests or caching).
 */
export async function verifyUploadRequest(
  cfg: FolioConfig,
  req: { headers: HeaderSource; body: Uint8Array },
  opts: { now?: number; isActiveAccount?: (account: Address) => Promise<boolean> } = {},
): Promise<VerifiedUpload> {
  const c = checkHeaders(req.headers, req.body, opts.now ?? Math.floor(Date.now() / 1000));
  let possessionProven = false;
  try {
    const r = await verifyMessageWithChain({ rest: cfg.rest, chainId: cfg.chainId, signer: toQor(c.account), data: c.message, signature: c.signature, requirePq: true });
    possessionProven = r.possessionProven;
  } catch (e) {
    const code = (e as { code?: string })?.code;
    if (code === "KEY_NOT_REGISTERED") throw new FolioError("PQC_KEY_MISSING", "This Folio key has no ML-DSA-87 key registered on QoreChain, so its uploads cannot be checked.", undefined, { cause: e });
    if (code === "NETWORK_UNAVAILABLE") throw new FolioError("NETWORK", "QoreChain did not answer while checking the upload signature; try again.", undefined, { cause: e });
    throw new FolioError("SIGNATURE_INVALID", "The upload signature does not verify for this account, path and body.", undefined, { cause: e });
  }
  const active = opts.isActiveAccount ? await opts.isActiveAccount(c.account) : (await accountInfo(cfg, c.account)).active;
  if (!active) throw new FolioError("NOT_LINKED", "Only Folio keys linked to an owner (and not unlinked) can upload.");
  return {
    account: c.account,
    path: c.path,
    pathname: `${c.account}/${c.path}`,
    kind: c.kind,
    size: req.body.length,
    sha3: c.sha3,
    contentType: contentTypeFor(c.path),
    allowOverwrite: c.kind === "card",
    expires: c.expires,
    possessionProven,
  };
}

const STATUS: Partial<Record<FolioErrorCode, number>> = {
  INVALID_ARGUMENT: 400,
  PATH_NOT_ALLOWED: 400,
  UPLOAD_EXPIRED: 401,
  SIGNATURE_INVALID: 401,
  PQC_KEY_MISSING: 401,
  NOT_LINKED: 403,
  NOT_DEPLOYED: 503,
  ALREADY_EXISTS: 409,
  TOO_LARGE: 413,
  UPLOAD_REJECTED: 429,
  NETWORK: 502,
};

/** HTTP status for an error thrown by `verifyUploadRequest` (500 for anything unexpected). */
export function httpStatusFor(err: unknown): number {
  return isFolioError(err) ? (STATUS[err.code] ?? 400) : 500;
}

export interface RateLimiter {
  /** Count one request for `key`; `ok: false` when over the limit. */
  take(key: string): { ok: boolean; retryAfterSeconds: number };
}

/**
 * A small in-memory sliding-window limiter (per process; on serverless
 * functions it limits per instance). Use one per key type, e.g. account and IP.
 */
export function createRateLimiter(opts: { limit: number; windowMs: number; maxKeys?: number }): RateLimiter {
  const hits = new Map<string, number[]>();
  const maxKeys = opts.maxKeys ?? 10_000;
  return {
    take(key: string) {
      const now = Date.now();
      const from = now - opts.windowMs;
      const list = (hits.get(key) ?? []).filter((t) => t > from);
      if (list.length >= opts.limit) {
        hits.set(key, list);
        return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((list[0] + opts.windowMs - now) / 1000)) };
      }
      list.push(now);
      hits.delete(key);
      hits.set(key, list);
      if (hits.size > maxKeys) hits.delete(hits.keys().next().value as string);
      return { ok: true, retryAfterSeconds: 0 };
    },
  };
}

/** Decode a base64 body (for platforms that hand the raw body over as base64). */
export const bodyFromBase64 = (b64: string): Uint8Array => fromBase64(b64);
