import { describe, expect, it } from "vitest";
import { LIMITS, MAX_SEALED_CHUNK_BYTES, classifyPath, contentTypeFor, folioKeyFromMnemonic, isFolioError, paths, sha3Hex, signUpload, uploadMessage, utf8 } from "../src/index.ts";
import { createRateLimiter, httpStatusFor, parseSignatureHeader, verifyUploadSignature } from "../src/server.ts";

const MNEMONIC = "test test test test test test test test test test test junk";
const chainId = "qorechain-diana";

function code(f: () => unknown): string {
  try {
    f();
    return "no error";
  } catch (e) {
    return isFolioError(e) ? e.code : `other: ${(e as Error).message}`;
  }
}

describe("storage paths", () => {
  const fileId = "0x" + "ab".repeat(16);
  const h = "0x" + "cd".repeat(32);
  const acct = "0x2222222222222222222222222222222222222222";
  it("build the SPEC section 4 paths", () => {
    expect(paths.fileChunk(fileId, 0)).toBe(`files/${fileId}/0`);
    expect(paths.fileChunk(fileId, 12)).toBe(`files/${fileId}/12`);
    expect(paths.meta(h)).toBe(`meta/${h}.json`);
    expect(paths.preview(h, "PNG")).toBe(`previews/${h}.png`);
    expect(paths.fileKey(fileId, 2, acct.toUpperCase().replace("0X", "0x"))).toBe(`keys/${fileId}/v2/${acct}`);
    expect(paths.license(41n, acct, 1)).toBe(`licenses/41/${acct}/v1`);
    expect(paths.share(h)).toBe(`shares/${h}`);
    expect(paths.card).toBe("card.json");
  });
  it("classify allowed paths and refuse everything else", () => {
    expect(classifyPath(`files/${fileId}/0`)).toBe("chunk");
    expect(classifyPath(`meta/${h}.json`)).toBe("meta");
    expect(classifyPath(`previews/${h}.webp`)).toBe("preview");
    expect(classifyPath(`keys/${fileId}/v1/${acct}`)).toBe("fileKey");
    expect(classifyPath(`licenses/1/${acct}/v3`)).toBe("license");
    expect(classifyPath(`shares/${h}`)).toBe("share");
    expect(classifyPath("card.json")).toBe("card");
    for (const bad of ["../card.json", `files/${fileId}/01`, `files/${fileId}/-1`, `meta/${h}.JSON`, `previews/${h}.svg`, `licenses/0/${acct}/v1`, `shares/${h}/${h}`, `keys/${fileId}/v0/${acct}`, "card.json/x", `0x${"22".repeat(20)}/card.json`, ""]) {
      expect(classifyPath(bad)).toBeUndefined();
    }
  });
  it("store each kind with its content type and size limit", () => {
    expect(contentTypeFor("card.json")).toBe("application/json");
    expect(contentTypeFor(`previews/${h}.jpg`)).toBe("image/jpeg");
    expect(contentTypeFor(`files/${fileId}/1`)).toBe("application/octet-stream");
    expect(LIMITS.chunk).toBeGreaterThanOrEqual(MAX_SEALED_CHUNK_BYTES);
    expect(LIMITS.meta).toBe(64 * 1024);
    expect(LIMITS.preview).toBe(2 * 1024 * 1024);
  });
});

describe("signed uploads", () => {
  it("sign the SPEC message and verify locally against the key's own ML-DSA-87 key", async () => {
    const key = await folioKeyFromMnemonic(MNEMONIC);
    const body = utf8('{"hello":"world"}');
    const now = 1_800_000_000;
    const headers = signUpload(key, "card.json", body, now + 300, chainId);
    expect(headers["x-folio-account"]).toBe(key.evm.toLowerCase());
    expect(headers["x-folio-path"]).toBe("card.json");
    expect(headers["x-folio-expires"]).toBe(String(now + 300));
    expect(headers["x-folio-signature"]).toMatch(/^[A-Za-z0-9_-]+$/);
    const sig = parseSignatureHeader(headers["x-folio-signature"]);
    expect(sig.signatureType).toBe("ml-dsa-87-hybrid");
    expect(uploadMessage(key.evm, "card.json", sha3Hex(body), body.length, now + 300)).toBe(`folio:v1:upload|${key.evm.toLowerCase()}|card.json|${sha3Hex(body)}|17|${now + 300}`);

    const ok = verifyUploadSignature({ chainId, headers, body, pqPublicKey: key.account.pqc.publicKey, now });
    expect(ok).toEqual({ account: key.evm.toLowerCase(), path: "card.json", kind: "card" });

    // Works with a Headers object too.
    expect(verifyUploadSignature({ chainId, headers: new Headers(headers), body, pqPublicKey: key.account.pqc.publicKey, now }).kind).toBe("card");
  });
  it("refuse another body, path, account, key, chain or an expired / too distant expiry", async () => {
    const key = await folioKeyFromMnemonic(MNEMONIC);
    const other = await folioKeyFromMnemonic("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
    const body = utf8("{}");
    const now = 1_800_000_000;
    const headers = signUpload(key, "card.json", body, now + 300, chainId);
    const pq = key.account.pqc.publicKey;
    expect(code(() => verifyUploadSignature({ chainId, headers, body: utf8("{ }"), pqPublicKey: pq, now }))).toBe("SIGNATURE_INVALID");
    expect(code(() => verifyUploadSignature({ chainId, headers: { ...headers, "x-folio-path": `meta/0x${"00".repeat(32)}.json` }, body, pqPublicKey: pq, now }))).toBe("SIGNATURE_INVALID");
    expect(code(() => verifyUploadSignature({ chainId, headers: { ...headers, "x-folio-account": other.evm.toLowerCase() }, body, pqPublicKey: pq, now }))).toBe("SIGNATURE_INVALID");
    expect(code(() => verifyUploadSignature({ chainId, headers, body, pqPublicKey: other.account.pqc.publicKey, now }))).toBe("SIGNATURE_INVALID");
    expect(code(() => verifyUploadSignature({ chainId: "qorechain-vladi", headers, body, pqPublicKey: pq, now }))).toBe("SIGNATURE_INVALID");
    expect(code(() => verifyUploadSignature({ chainId, headers, body, pqPublicKey: pq, now: now + 301 }))).toBe("UPLOAD_EXPIRED");
    const far = signUpload(key, "card.json", body, now + 601, chainId);
    expect(code(() => verifyUploadSignature({ chainId, headers: far, body, pqPublicKey: pq, now }))).toBe("UPLOAD_EXPIRED");
    expect(code(() => verifyUploadSignature({ chainId, headers: { ...headers, "x-folio-path": "../x" }, body, pqPublicKey: pq, now }))).toBe("PATH_NOT_ALLOWED");
    expect(code(() => verifyUploadSignature({ chainId, headers: { ...headers, "x-folio-signature": "bm90IGpzb24" }, body, pqPublicKey: pq, now }))).toBe("SIGNATURE_INVALID");
    const { ["x-folio-signature"]: _s, ...missing } = headers;
    void _s;
    expect(code(() => verifyUploadSignature({ chainId, headers: missing, body, pqPublicKey: pq, now }))).toBe("INVALID_ARGUMENT");
  });
  it("refuse oversized bodies and unknown paths when signing", async () => {
    const key = await folioKeyFromMnemonic(MNEMONIC);
    expect(code(() => signUpload(key, "card.json", new Uint8Array(LIMITS.card + 1), 1, chainId))).toBe("TOO_LARGE");
    expect(code(() => signUpload(key, "notes.txt", new Uint8Array(1), 1, chainId))).toBe("PATH_NOT_ALLOWED");
  });
  it("map errors to HTTP statuses", () => {
    expect(httpStatusFor({ name: "FolioError", code: "SIGNATURE_INVALID" })).toBe(401);
    expect(httpStatusFor({ name: "FolioError", code: "TOO_LARGE" })).toBe(413);
    expect(httpStatusFor({ name: "FolioError", code: "NOT_LINKED" })).toBe(403);
    expect(httpStatusFor(new Error("x"))).toBe(500);
  });
});

describe("rate limiter", () => {
  it("allows `limit` requests per window per key", () => {
    const rl = createRateLimiter({ limit: 2, windowMs: 60_000 });
    expect(rl.take("a").ok).toBe(true);
    expect(rl.take("a").ok).toBe(true);
    const third = rl.take("a");
    expect(third.ok).toBe(false);
    expect(third.retryAfterSeconds).toBeGreaterThan(0);
    expect(rl.take("b").ok).toBe(true);
  });
});
