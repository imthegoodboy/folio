/**
 * Byte helpers shared by every module. Hex is always lower case with `0x`
 * (SPEC section 3). Browser and Node: only `TextEncoder`, `atob`/`btoa` and
 * `globalThis.crypto`.
 */
import { sha3_256 } from "@noble/hashes/sha3";

export type Hex = `0x${string}`;

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true });

/** UTF-8 bytes of a string. */
export const utf8 = (s: string): Uint8Array => encoder.encode(s);

/** Decode UTF-8, refusing malformed input. */
export function fromUtf8(b: Uint8Array): string {
  return decoder.decode(b);
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));

/** Lower-case `0x` hex of bytes. */
export function toHex(b: Uint8Array): Hex {
  let s = "0x";
  for (let i = 0; i < b.length; i++) s += HEX[b[i]];
  return s as Hex;
}

/** Bytes of a hex string (with or without `0x`). Throws on odd length or a non-hex character. */
export function fromHex(h: string, expectedBytes?: number): Uint8Array {
  const s = h.startsWith("0x") || h.startsWith("0X") ? h.slice(2) : h;
  if (s.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(s)) throw new TypeError(`not a hex string: ${h.slice(0, 20)}`);
  if (expectedBytes !== undefined && s.length !== expectedBytes * 2) throw new TypeError(`expected ${expectedBytes} bytes of hex, got ${s.length / 2}`);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Lower-case form of a hex string, with `0x`. */
export function lowerHex(h: string): Hex {
  const s = h.startsWith("0x") || h.startsWith("0X") ? h.slice(2) : h;
  return `0x${s.toLowerCase()}` as Hex;
}

/** True for `0x` + exactly 64 lower-case hex characters (a bytes32 / SHA3-256 value). */
export function isHex32(x: unknown): x is Hex {
  return typeof x === "string" && /^0x[0-9a-f]{64}$/.test(x);
}

/** True for `0x` + exactly 32 lower-case hex characters (a 16-byte file id). */
export function isHex16(x: unknown): x is Hex {
  return typeof x === "string" && /^0x[0-9a-f]{32}$/.test(x);
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

/** Big-endian 32-bit unsigned integer. */
export function be32(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0 || n > 0xffffffff) throw new RangeError(`not a uint32: ${n}`);
  return new Uint8Array([(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff]);
}

/** SHA3-256 of bytes (or of the UTF-8 bytes of a string). */
export function sha3(data: Uint8Array | string): Uint8Array {
  return sha3_256(typeof data === "string" ? utf8(data) : data);
}

/** SHA3-256 as lower-case `0x` hex. */
export function sha3Hex(data: Uint8Array | string): Hex {
  return toHex(sha3(data));
}

/** An incremental SHA3-256 (for files read in slices). */
export function sha3Stream() {
  const h = sha3_256.create();
  return {
    update(b: Uint8Array) {
      h.update(b);
    },
    digestHex(): Hex {
      return toHex(h.digest());
    },
  };
}

/** Constant-time comparison of two byte arrays of equal length (false when lengths differ). */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** Cryptographically random bytes from `globalThis.crypto` (browser and Node 20+). */
export function randomBytes(n: number): Uint8Array {
  const c = globalThis.crypto;
  if (!c?.getRandomValues) throw new Error("no secure random source (globalThis.crypto) in this environment");
  const out = new Uint8Array(n);
  for (let o = 0; o < n; o += 65536) c.getRandomValues(out.subarray(o, Math.min(n, o + 65536)));
  return out;
}

export function toBase64(b: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** base64url without padding. */
export function toBase64Url(b: Uint8Array): string {
  return toBase64(b).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Strict base64url (no padding, url alphabet only). */
export function fromBase64Url(s: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) throw new TypeError("not base64url");
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return fromBase64(b64 + "===".slice((b64.length + 3) % 4));
}
