/**
 * QoreChain addresses: `qor1…` (bech32) and `0x…` name the same 20 bytes.
 * Folio writes addresses in lower-case `0x` hex wherever they are signed,
 * hashed or used in a storage path.
 */
import { bech32 } from "@scure/base";
import { getAddress, isAddress, type Address } from "viem";
import { fromHex, toHex } from "./hex.ts";

export type { Address };

export const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

/** EIP-55 `0x` form of a `qor1…` or `0x…` address. Throws on anything else. */
export function toEvm(addr: string): Address {
  const a = addr.trim();
  if (isAddress(a, { strict: false })) return getAddress(a);
  if (/^qor1[02-9ac-hj-np-z]{38}$/.test(a)) {
    const { prefix, words } = bech32.decode(a as `qor1${string}`);
    if (prefix !== "qor") throw new TypeError(`Not a QoreChain address: ${a}`);
    const bytes = Uint8Array.from(bech32.fromWords(words));
    if (bytes.length !== 20) throw new TypeError(`Not a 20-byte address: ${a}`);
    return getAddress(toHex(bytes));
  }
  throw new TypeError(`Not a QoreChain address (qor1… or 0x…): ${a.slice(0, 64)}`);
}

/** `qor1…` form of a `qor1…` or `0x…` address. */
export function toQor(addr: string): string {
  return bech32.encode("qor", bech32.toWords(fromHex(toEvm(addr))));
}

/** Lower-case `0x` form (what intents, memos, aad and storage paths use). */
export function lower(addr: string): Address {
  return toEvm(addr).toLowerCase() as Address;
}

export function isZeroAddress(addr: string | null | undefined): boolean {
  return !addr || /^0x0{40}$/i.test(addr);
}

/** True when both name the same account (any form); false when either is not an address. */
export function sameAddress(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  try {
    return toEvm(a) === toEvm(b);
  } catch {
    return false;
  }
}

/** True for a `qor1…` or `0x…` address. */
export function isQoreAddress(a: unknown): a is string {
  if (typeof a !== "string") return false;
  try {
    toEvm(a);
    return true;
  } catch {
    return false;
  }
}

/** `0x1234…abcd` for display. */
export function shortAddress(addr: string, chars = 4): string {
  const a = addr.startsWith("qor1") ? addr : toEvm(addr);
  return a.length <= 2 * chars + 3 ? a : `${a.slice(0, a.startsWith("0x") ? chars + 2 : chars + 4)}…${a.slice(-chars)}`;
}
