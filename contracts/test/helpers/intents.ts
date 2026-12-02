/**
 * FolioMarket signed intents, built exactly as the contract rebuilds them
 * (docs/SPEC.md section 2, "Signed intents"). This file is the reference that
 * core/src/intents.ts mirrors; the contract tests sign its output with real
 * ML-DSA-87 keys, so both sides are tested against the same table.
 *
 * A Folio key signs the QoreSign message bytes
 *
 *     "qorechain-msg-v1|" + nativeChainId + "|" + data
 *     data = "folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>|<field>|<field>..."
 *
 * Addresses and bytes32 are lower-case 0x hex (40 and 64 digits), integers
 * decimal without leading zeros, bools "1" / "0".
 *
 * The owner's link / unlink proofs are not intents: they are memos of a
 * hybrid-signed native MsgSend (see linkMemo / unlinkMemo).
 */
import { concat, keccak256, pad, type Address, type Hex } from "viem";

export const MESSAGE_DOMAIN = "qorechain-msg-v1|";
export const INTENT_PREFIX = "folio:v1:";

/** The fields of every action, in signing order (the specification's table). */
export const INTENT_FIELDS = {
  deliverer: ["deliverer", "allowed"],
  list: ["price", "supply", "deliveryWindow", "disputeWindow", "arbiter", "contentRoot", "keyCommitment", "metaHash"],
  update: ["listingId", "price", "supply", "active"],
  version: ["listingId", "contentRoot", "keyCommitment", "metaHash"],
  buy: ["listingId", "price", "version"],
  deliver: ["purchaseId", "recipient", "version", "envelopeHash"],
  confirm: ["purchaseId"],
  dispute: ["purchaseId", "reasonHash"],
  resolve: ["purchaseId", "buyerBps"],
  cancel: ["purchaseId"],
  share: ["recipientsHash", "envelopeHash", "contentRoot"],
} as const;

export type IntentAction = keyof typeof INTENT_FIELDS;

/** The contract function each action authorises. */
export const INTENT_FUNCTION: Record<IntentAction, string> = {
  deliverer: "setDeliverer",
  list: "createListing",
  update: "updateListing",
  version: "publishVersion",
  buy: "buy",
  deliver: "deliver",
  confirm: "confirm",
  dispute: "dispute",
  resolve: "resolve",
  cancel: "cancelPurchase",
  share: "share",
};

/** What every intent starts with: the contract, the Folio key sending the call, its nonce and the deadline. */
export interface IntentEnvelope {
  /** FolioMarket address. */
  market: Address;
  /** The Folio key that sends the call (msg.sender) and signs. */
  sender: Address;
  /** Must equal `nonces(sender)` when the call lands. */
  nonce: bigint;
  /** Unix seconds; `> block.timestamp` and `<= block.timestamp + 3600`. */
  deadline: bigint;
}

export type FieldValue = { address: string } | { bytes32: string } | { uint: bigint | number } | { bool: boolean };

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const UINT256_MAX = 2n ** 256n - 1n;

export function encodeAddress(value: string): string {
  if (!ADDRESS_RE.test(value)) throw new Error(`not an address: ${value}`);
  return value.toLowerCase();
}

export function encodeBytes32(value: string): string {
  if (!BYTES32_RE.test(value)) throw new Error(`not a bytes32: ${value}`);
  return value.toLowerCase();
}

export function encodeUint(value: bigint | number): string {
  const n = typeof value === "number" ? BigInt(value) : value;
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error(`not a safe integer: ${value}`);
  if (n < 0n || n > UINT256_MAX) throw new Error(`out of uint256 range: ${n}`);
  return n.toString(10);
}

export function encodeBool(value: boolean): string {
  return value ? "1" : "0";
}

export function encodeField(f: FieldValue): string {
  if ("address" in f) return encodeAddress(f.address);
  if ("bytes32" in f) return encodeBytes32(f.bytes32);
  if ("uint" in f) return encodeUint(f.uint);
  return encodeBool(f.bool);
}

/** `data` of an intent: "folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>|<fields...>". */
export function intentData(action: IntentAction, env: IntentEnvelope, values: readonly FieldValue[]): string {
  const expected = INTENT_FIELDS[action].length;
  if (values.length !== expected) throw new Error(`${action} takes ${expected} fields, got ${values.length}`);
  return [
    `${INTENT_PREFIX}${action}`,
    encodeAddress(env.market),
    encodeAddress(env.sender),
    encodeUint(env.nonce),
    encodeUint(env.deadline),
    ...values.map(encodeField),
  ].join("|");
}

/** The QoreSign message string the ML-DSA-87 key signs for `data`. */
export function intentMessage(nativeChainId: string, data: string): string {
  if (!/^[A-Za-z0-9._-]{1,48}$/.test(nativeChainId)) throw new Error(`bad native chain id: ${nativeChainId}`);
  return `${MESSAGE_DOMAIN}${nativeChainId}|${data}`;
}

/** UTF-8 bytes of `intentMessage` (equal to QoreSign's messagePqSignBytes(chainId, data)). */
export function intentSignBytes(nativeChainId: string, data: string): Uint8Array {
  return new TextEncoder().encode(intentMessage(nativeChainId, data));
}

/**
 * keccak256(abi.encodePacked(address[] recipients)): Solidity pads every
 * element of a packed array to 32 bytes, so each address is left-padded with
 * 12 zero bytes. Order matters.
 */
export function recipientsHash(recipients: readonly string[]): Hex {
  return keccak256(concat(recipients.map((r) => pad(encodeAddress(r) as Hex, { size: 32 }))));
}

export interface ListingTerms {
  price: bigint;
  supply: number | bigint;
  deliveryWindow: number | bigint;
  disputeWindow: number | bigint;
  arbiter: string;
  contentRoot: string;
  keyCommitment: string;
  metaHash: string;
}

/** One builder per action; the field order is INTENT_FIELDS. */
export const intents = {
  deliverer: (env: IntentEnvelope, f: { deliverer: string; allowed: boolean }) =>
    intentData("deliverer", env, [{ address: f.deliverer }, { bool: f.allowed }]),

  list: (env: IntentEnvelope, f: ListingTerms) =>
    intentData("list", env, [
      { uint: f.price },
      { uint: f.supply },
      { uint: f.deliveryWindow },
      { uint: f.disputeWindow },
      { address: f.arbiter },
      { bytes32: f.contentRoot },
      { bytes32: f.keyCommitment },
      { bytes32: f.metaHash },
    ]),

  update: (env: IntentEnvelope, f: { listingId: bigint; price: bigint; supply: number | bigint; active: boolean }) =>
    intentData("update", env, [{ uint: f.listingId }, { uint: f.price }, { uint: f.supply }, { bool: f.active }]),

  version: (env: IntentEnvelope, f: { listingId: bigint; contentRoot: string; keyCommitment: string; metaHash: string }) =>
    intentData("version", env, [
      { uint: f.listingId },
      { bytes32: f.contentRoot },
      { bytes32: f.keyCommitment },
      { bytes32: f.metaHash },
    ]),

  /** `price` is the msg.value sent with the call. */
  buy: (env: IntentEnvelope, f: { listingId: bigint; price: bigint; version: number | bigint }) =>
    intentData("buy", env, [{ uint: f.listingId }, { uint: f.price }, { uint: f.version }]),

  deliver: (
    env: IntentEnvelope,
    f: { purchaseId: bigint; recipient: string; version: number | bigint; envelopeHash: string },
  ) =>
    intentData("deliver", env, [
      { uint: f.purchaseId },
      { address: f.recipient },
      { uint: f.version },
      { bytes32: f.envelopeHash },
    ]),

  confirm: (env: IntentEnvelope, f: { purchaseId: bigint }) => intentData("confirm", env, [{ uint: f.purchaseId }]),

  dispute: (env: IntentEnvelope, f: { purchaseId: bigint; reasonHash: string }) =>
    intentData("dispute", env, [{ uint: f.purchaseId }, { bytes32: f.reasonHash }]),

  resolve: (env: IntentEnvelope, f: { purchaseId: bigint; buyerBps: number | bigint }) =>
    intentData("resolve", env, [{ uint: f.purchaseId }, { uint: f.buyerBps }]),

  cancel: (env: IntentEnvelope, f: { purchaseId: bigint }) => intentData("cancel", env, [{ uint: f.purchaseId }]),

  share: (env: IntentEnvelope, f: { recipients: readonly string[]; envelopeHash: string; contentRoot: string }) =>
    intentData("share", env, [
      { bytes32: recipientsHash(f.recipients) },
      { bytes32: f.envelopeHash },
      { bytes32: f.contentRoot },
    ]),
};

/** Memo of the owner's link transaction (MsgSend owner -> Folio key, sent through QoreX). */
export function linkMemo(account: string, market: string): string {
  return `${INTENT_PREFIX}link:${encodeAddress(account)}:${encodeAddress(market)}`;
}

/** Memo of the owner's unlink transaction (1 uqor MsgSend to self, sent through QoreX). */
export function unlinkMemo(account: string, market: string): string {
  return `${INTENT_PREFIX}unlink:${encodeAddress(account)}:${encodeAddress(market)}`;
}
