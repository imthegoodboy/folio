/**
 * QoreX, the QoreChain wallet. Folio asks it for one thing only: sign and
 * broadcast a native bank send with a memo (`window.qorex.native.signAndBroadcast`).
 * QoreX shows the send, adds the hybrid secp256k1 + ML-DSA-87 signature and
 * broadcasts it. Folio never sees the owner's keys. Everything else (contract
 * calls, key registration) is done by the Folio key that lives in this browser.
 */
import { getQorexNative, isQorexIntegrationError, qorexSignAndBroadcast, type QorexShieldState } from "@qorechain/qorex-types";
import type { Address } from "viem";
import { qorToEvm } from "./address";
import { LIMITS, NETWORK } from "./config";
import { byteLength } from "./format";

export type WalletErrorCode =
  | "NOT_INSTALLED"
  | "OUTDATED"
  | "REJECTED"
  | "WRONG_NETWORK"
  | "LOCKED"
  | "INSUFFICIENT_FUNDS"
  | "UNSUPPORTED_MESSAGE"
  | "TX_FAILED"
  | "NOT_SHIELDED"
  | "WRONG_ACCOUNT"
  | "BAD_REQUEST"
  | "UNKNOWN";

export class WalletError extends Error {
  constructor(
    readonly code: WalletErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

const OUTDATED_TEXT = "This QoreX version cannot sign transactions for websites. Update QoreX and try again.";
const FEE_TEXT = "Your QoreX account needs a little test QOR for this payment and its network fee.";

/** QoreX injects its provider shortly after the page starts: wait a moment for it. */
export async function waitForQorex(timeoutMs = 2000): Promise<boolean> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (getQorexNative()) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return Boolean(getQorexNative());
}

/** True when QoreX is present but predates `signAndBroadcast`. */
export function isQorexOutdated(): boolean {
  const native = getQorexNative();
  return Boolean(native) && typeof native?.signAndBroadcast !== "function";
}

function provider() {
  const native = getQorexNative();
  if (!native) throw new WalletError("NOT_INSTALLED", "QoreX is not installed in this browser.");
  return native;
}

/** Map whatever QoreX threw to a sentence a person can act on. */
export function toWalletError(err: unknown): WalletError {
  if (err instanceof WalletError) return err;
  if (isQorexIntegrationError(err, "QOREX_NOT_INSTALLED")) return new WalletError("NOT_INSTALLED", "QoreX is not installed in this browser.");
  if (isQorexIntegrationError(err, "QOREX_NOT_SUPPORTED_YET")) return new WalletError("OUTDATED", OUTDATED_TEXT);
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  if (/reject|denied|cancel|declin/i.test(msg)) return new WalletError("REJECTED", "You cancelled the request in QoreX.");
  if (/unsupported chain|unrecognized chain|chain id|mismatch|network/i.test(msg)) {
    return new WalletError("WRONG_NETWORK", "QoreX is on another network. Switch it to QoreChain Testnet and try again.");
  }
  if (/locked|unlock/i.test(msg)) return new WalletError("LOCKED", "Unlock QoreX and try again.");
  if (/insufficient|funds|balance/i.test(msg)) return new WalletError("INSUFFICIENT_FUNDS", FEE_TEXT);
  if (/type ?url|message type|cannot display|not display|unknown message|unsupported message|not allowed/i.test(msg)) {
    return new WalletError("UNSUPPORTED_MESSAGE", "This QoreX version cannot show this kind of transaction, so it refused to sign it.");
  }
  if (/not yet supported|not supported/i.test(msg)) return new WalletError("OUTDATED", OUTDATED_TEXT);
  return new WalletError("UNKNOWN", msg || "QoreX returned an unexpected error.");
}

export interface OwnerAccount {
  /** `qor1…` */
  address: string;
  /** The same 20 bytes as FolioMarket sees them. */
  evm: Address;
}

const toOwner = (bech32Address: string): OwnerAccount => ({ address: bech32Address, evm: qorToEvm(bech32Address) });

/** Ask QoreX to connect this site (it prompts the first time). */
export async function connectQorex(): Promise<OwnerAccount> {
  const native = provider();
  try {
    await native.enable(NETWORK.nativeChainId);
    const key = await native.getKey(NETWORK.nativeChainId);
    return toOwner(key.bech32Address);
  } catch (err) {
    throw toWalletError(err);
  }
}

/** The active QoreX account. QoreX emits no change events, so read it before each action. */
export async function currentAccount(): Promise<OwnerAccount> {
  const native = provider();
  try {
    const key = await native.getKey(NETWORK.nativeChainId);
    return toOwner(key.bech32Address);
  } catch (err) {
    throw toWalletError(err);
  }
}

/** Refuse to sign if QoreX moved to another account than the one the page shows. */
export async function assertAccount(expected: string): Promise<void> {
  const now = await currentAccount();
  if (now.address !== expected) {
    throw new WalletError("WRONG_ACCOUNT", `QoreX switched to ${now.address}. Reload the page to continue with that account.`);
  }
}

/* ── protobuf: just enough for cosmos.bank.v1beta1.MsgSend ── */

const utf8 = new TextEncoder();

function varint(n: number): Uint8Array {
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return Uint8Array.from(out);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

const lenField = (num: number, payload: Uint8Array | string) => {
  const bytes = typeof payload === "string" ? utf8.encode(payload) : payload;
  return concat([varint((num << 3) | 2), varint(bytes.length), bytes]);
};

export interface EncodedMessage {
  typeUrl: string;
  value: Uint8Array;
}

/** `MsgSend { from_address, to_address, amount: [{ denom: "uqor", amount }] }`. */
export function msgSend(from: string, to: string, amountUqor: bigint): EncodedMessage {
  if (amountUqor <= 0n) throw new WalletError("BAD_REQUEST", "The amount must be at least 1 uqor.");
  const coin = concat([lenField(1, NETWORK.denom), lenField(2, amountUqor.toString())]);
  return {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: concat([lenField(1, from), lenField(2, to), lenField(3, coin)]),
  };
}

export interface Broadcast {
  /** Upper-case hex, as the explorer and RPC `/tx?hash=0x…` use it. */
  txHash: string;
  height?: number;
  shield: QorexShieldState | string;
}

export interface SendWithMemo {
  /** QoreX account that signs (qor1…). Checked against QoreX right before signing. */
  from: string;
  /** Recipient (qor1…). */
  to: string;
  amountUqor: bigint;
  memo: string;
  /** Gas hint; QoreX clamps it to 100,000 to 5,000,000. */
  gasLimit?: number;
}

/**
 * Have QoreX sign and broadcast one MsgSend carrying `memo`. Refuses a result
 * committed without the ML-DSA-87 layer: FolioMarket verifies that signature.
 */
export async function sendWithMemo({ from, to, amountUqor, memo, gasLimit = 300_000 }: SendWithMemo): Promise<Broadcast> {
  const native = provider();
  if (typeof native.signAndBroadcast !== "function") throw new WalletError("OUTDATED", OUTDATED_TEXT);
  if (byteLength(memo) > LIMITS.maxMemoBytes) throw new WalletError("BAD_REQUEST", `The memo is longer than ${LIMITS.maxMemoBytes} bytes.`);
  await assertAccount(from);
  const message = msgSend(from, to, amountUqor);
  let res;
  try {
    res = await qorexSignAndBroadcast({ chainId: NETWORK.nativeChainId, messages: [message], memo, gasLimit });
  } catch (err) {
    throw toWalletError(err);
  }
  if (res.code !== 0) {
    throw new WalletError(
      res.code === 5 ? "INSUFFICIENT_FUNDS" : "TX_FAILED",
      res.code === 5 ? FEE_TEXT : `QoreChain rejected the transaction (code ${res.code}).`,
    );
  }
  if (res.shield === "downgraded" || res.shield === "classical") {
    throw new WalletError("NOT_SHIELDED", "QoreX reported that this transaction went out without its post-quantum signature, so Folio cannot use it.");
  }
  return { txHash: res.txHash.replace(/^0x/i, "").toUpperCase(), height: res.height, shield: res.shield };
}
