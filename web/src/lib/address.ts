import { bech32 } from "@scure/base";
import { bytesToHex, getAddress, hexToBytes, isAddress, type Address } from "viem";

const PREFIX = "qor";

/** `qor1…` → the same 20 bytes as a checksummed `0x…` address (how the EVM sees it). */
export function qorToEvm(qor: string): Address {
  const { prefix, words } = bech32.decode(qor as `${string}1${string}`);
  if (prefix !== PREFIX) throw new Error(`Expected a ${PREFIX}1… address.`);
  const bytes = Uint8Array.from(bech32.fromWords(words));
  if (bytes.length !== 20) throw new Error("Expected a 20-byte account address.");
  return getAddress(bytesToHex(bytes));
}

/** `0x…` → `qor1…` for the same account. */
export function evmToQor(addr: string): string {
  return bech32.encode(PREFIX, bech32.toWords(hexToBytes(addr as Address)));
}

export function isQorAddress(s: string): boolean {
  try {
    qorToEvm(s);
    return true;
  } catch {
    return false;
  }
}

export interface Party {
  evm: Address;
  qor: string;
}

/** Accept `qor1…` or `0x…`; return both forms, or undefined if neither parses. */
export function parseParty(input: string): Party | undefined {
  const s = input.trim();
  if (s.toLowerCase().startsWith(`${PREFIX}1`)) {
    try {
      const evm = qorToEvm(s.toLowerCase());
      return { evm, qor: evmToQor(evm) };
    } catch {
      return undefined;
    }
  }
  if (isAddress(s, { strict: false })) {
    const evm = getAddress(s);
    return { evm, qor: evmToQor(evm) };
  }
  return undefined;
}

/** Same account? Compares `qor1…` and `0x…` forms in any case. */
export function sameAccount(a: string | undefined | null, b: string | undefined | null): boolean {
  if (!a || !b) return false;
  const pa = parseParty(a);
  const pb = parseParty(b);
  return Boolean(pa && pb && pa.evm === pb.evm);
}

/** Keep the start and end of a long string: `qor1abcd…wxyz`. */
export function middleEllipsis(value: string, head = 10, tail = 6): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export const shortAddress = (addr: string, head = 10, tail = 6) => middleEllipsis(addr, head, tail);

/** The `qor1�` form people know from QoreX, for any valid input; the input unchanged otherwise. */
export function ownerForm(address: string): string {
  return parseParty(address)?.qor ?? address;
}
