/**
 * Signed intents (SPEC section 2). Every FolioMarket call from a Folio key
 * carries `nonce`, `deadline` and an ML-DSA-87 signature over the QoreSign
 * message bytes `"qorechain-msg-v1|" + nativeChainId + "|" + data`, where
 *
 *   data = folio:v1:<action>|<market>|<sender>|<nonce>|<deadline>|<field>|<field>…
 *
 * Addresses and bytes32 are lower-case `0x` hex, integers decimal, bools 1/0.
 * The contract rebuilds the same string from its arguments and checks the
 * signature with the pqcVerify precompile against the sender's registered key.
 */
import { messagePqSignBytes, pqSign } from "@qorechain/qoresign";
import { encodePacked, keccak256, type Address } from "viem";
import { lower, toEvm } from "./address.ts";
import { NETWORK } from "./config.ts";
import { FolioError } from "./errors.ts";
import type { FolioKey } from "./folioKey.ts";
import { isHex32, toHex, type Hex } from "./hex.ts";

export const INTENT_PREFIX = "folio:v1:";
/** FolioMarket's `MAX_INTENT_AHEAD`: a deadline at most 1 hour after the block time. */
export const MAX_INTENT_AHEAD = 3600;
/** Default lifetime of a signed intent. */
export const DEFAULT_INTENT_TTL = 600;
export const ML_DSA_87_SIGNATURE_BYTES = 4627;
export const MAX_SHARE_RECIPIENTS = 32;

export type IntentAction = "deliverer" | "list" | "update" | "version" | "buy" | "deliver" | "confirm" | "dispute" | "resolve" | "cancel" | "share";
export const INTENT_ACTIONS: readonly IntentAction[] = ["deliverer", "list", "update", "version", "buy", "deliver", "confirm", "dispute", "resolve", "cancel", "share"];

/** What every intent starts with. */
export interface IntentHead {
  market: string;
  /** The Folio key sending the call (`msg.sender`). */
  sender: string;
  nonce: bigint | number;
  deadline: bigint | number;
}

type Uint = bigint | number;

function uint(v: Uint, name: string): string {
  const b = typeof v === "number" ? (Number.isSafeInteger(v) ? BigInt(v) : NaN) : v;
  if (typeof b !== "bigint" || b < 0n) throw new FolioError("INVALID_ARGUMENT", `${name} must be a non-negative integer.`);
  return b.toString(10);
}

function b32(v: string, name: string): string {
  const s = v.toLowerCase();
  if (!isHex32(s)) throw new FolioError("INVALID_ARGUMENT", `${name} must be 32 bytes of 0x hex.`);
  return s;
}

const bool = (v: boolean) => (v ? "1" : "0");

function intent(action: IntentAction, h: IntentHead, fields: string[]): string {
  return [`${INTENT_PREFIX}${action}`, lower(h.market), lower(h.sender), uint(h.nonce, "nonce"), uint(h.deadline, "deadline"), ...fields].join("|");
}

/** `setDeliverer(deliverer, allowed, …)`. */
export const delivererIntent = (h: IntentHead, f: { deliverer: string; allowed: boolean }) => intent("deliverer", h, [lower(f.deliverer), bool(f.allowed)]);

export interface ListingTerms {
  /** wei; 0 = free. */
  price: Uint;
  /** 0 = unlimited. */
  supply: Uint;
  /** Seconds after payment to deliver (60 s to 7 days). */
  deliveryWindow: Uint;
  /** Seconds after delivery the buyer may dispute; 0 = released on delivery. */
  disputeWindow: Uint;
  /** Owner address; zero = no disputes. */
  arbiter: string;
  contentRoot: string;
  keyCommitment: string;
  metaHash: string;
}

/** `createListing(ListingInput, …)`. */
export const listIntent = (h: IntentHead, f: ListingTerms) =>
  intent("list", h, [
    uint(f.price, "price"),
    uint(f.supply, "supply"),
    uint(f.deliveryWindow, "deliveryWindow"),
    uint(f.disputeWindow, "disputeWindow"),
    lower(f.arbiter),
    b32(f.contentRoot, "contentRoot"),
    b32(f.keyCommitment, "keyCommitment"),
    b32(f.metaHash, "metaHash"),
  ]);

/** `updateListing(listingId, price, supply, active, …)`. */
export const updateIntent = (h: IntentHead, f: { listingId: Uint; price: Uint; supply: Uint; active: boolean }) =>
  intent("update", h, [uint(f.listingId, "listingId"), uint(f.price, "price"), uint(f.supply, "supply"), bool(f.active)]);

/** `publishVersion(listingId, contentRoot, keyCommitment, metaHash, …)`. */
export const versionIntent = (h: IntentHead, f: { listingId: Uint; contentRoot: string; keyCommitment: string; metaHash: string }) =>
  intent("version", h, [uint(f.listingId, "listingId"), b32(f.contentRoot, "contentRoot"), b32(f.keyCommitment, "keyCommitment"), b32(f.metaHash, "metaHash")]);

/** `buy(listingId, version, …)` payable; `price` is `msg.value` in wei. */
export const buyIntent = (h: IntentHead, f: { listingId: Uint; price: Uint; version: Uint }) =>
  intent("buy", h, [uint(f.listingId, "listingId"), uint(f.price, "price"), uint(f.version, "version")]);

/** `deliver(purchaseId, recipient, version, envelopeHash, …)`. */
export const deliverIntent = (h: IntentHead, f: { purchaseId: Uint; recipient: string; version: Uint; envelopeHash: string }) =>
  intent("deliver", h, [uint(f.purchaseId, "purchaseId"), lower(f.recipient), uint(f.version, "version"), b32(f.envelopeHash, "envelopeHash")]);

/** `confirm(purchaseId, …)`. */
export const confirmIntent = (h: IntentHead, f: { purchaseId: Uint }) => intent("confirm", h, [uint(f.purchaseId, "purchaseId")]);

/** `dispute(purchaseId, reasonHash, …)`. */
export const disputeIntent = (h: IntentHead, f: { purchaseId: Uint; reasonHash: string }) => intent("dispute", h, [uint(f.purchaseId, "purchaseId"), b32(f.reasonHash, "reasonHash")]);

/** `resolve(purchaseId, buyerBps, …)`. */
export function resolveIntent(h: IntentHead, f: { purchaseId: Uint; buyerBps: Uint }): string {
  if (BigInt(f.buyerBps) > 10_000n) throw new FolioError("INVALID_ARGUMENT", "buyerBps is at most 10000.");
  return intent("resolve", h, [uint(f.purchaseId, "purchaseId"), uint(f.buyerBps, "buyerBps")]);
}

/** `cancelPurchase(purchaseId, …)`. */
export const cancelIntent = (h: IntentHead, f: { purchaseId: Uint }) => intent("cancel", h, [uint(f.purchaseId, "purchaseId")]);

/** `keccak256(abi.encodePacked(recipients))`: each address padded to 32 bytes, in the given order. */
export function recipientsHash(recipients: readonly string[]): Hex {
  if (recipients.length < 1 || recipients.length > MAX_SHARE_RECIPIENTS) throw new FolioError("INVALID_ARGUMENT", `A share goes to 1 to ${MAX_SHARE_RECIPIENTS} recipients.`);
  return keccak256(encodePacked(["address[]"], [recipients.map((r) => toEvm(r)) as Address[]])).toLowerCase() as Hex;
}

/** `share(recipients[], envelopeHash, contentRoot, …)`. */
export const shareIntent = (h: IntentHead, f: { recipients: readonly string[]; envelopeHash: string; contentRoot: string }) =>
  intent("share", h, [recipientsHash(f.recipients), b32(f.envelopeHash, "envelopeHash"), b32(f.contentRoot, "contentRoot")]);

/** The bytes the ML-DSA-87 key signs: `"qorechain-msg-v1|" + chainId + "|" + data`. */
export const intentSignBytes = (data: string, chainId: string = NETWORK.chainId): Uint8Array => messagePqSignBytes(chainId, data);

const ACTION_RE = new RegExp(`^folio:v1:(${INTENT_ACTIONS.join("|")})\\|0x[0-9a-f]{40}\\|0x[0-9a-f]{40}\\|\\d+\\|\\d+(\\|[^|]+)+$`);

/**
 * Sign an intent with the Folio key's ML-DSA-87 key. Returns the raw
 * 4627-byte signature as `0x` hex (the contract's `sig` argument). Refuses
 * anything that is not a FolioMarket intent, so this can never sign another
 * protocol's message.
 */
export function signIntent(key: Pick<FolioKey, "account">, data: string, chainId: string = NETWORK.chainId): Hex {
  if (!ACTION_RE.test(data)) throw new FolioError("INVALID_ARGUMENT", "Only FolioMarket intents (folio:v1:<action>|…) are signed here.");
  const sig = pqSign(key.account.pqc.secretKey, intentSignBytes(data, chainId));
  if (sig.length !== ML_DSA_87_SIGNATURE_BYTES) throw new FolioError("INVALID_ARGUMENT", `ML-DSA-87 produced a ${sig.length}-byte signature; expected ${ML_DSA_87_SIGNATURE_BYTES}.`);
  return toHex(sig);
}

/** A deadline `seconds` from now (default 10 minutes; at most 1 hour). Pass `now` (unix seconds) to use the chain's clock. */
export function deadlineIn(seconds: number = DEFAULT_INTENT_TTL, now: number = Math.floor(Date.now() / 1000)): bigint {
  if (!Number.isInteger(seconds) || seconds <= 0 || seconds > MAX_INTENT_AHEAD) throw new FolioError("INVALID_ARGUMENT", `An intent deadline is 1 to ${MAX_INTENT_AHEAD} seconds ahead.`);
  return BigInt(Math.floor(now) + seconds);
}

// ───────────────────────────── owner memos ─────────────────────────────

/** Memo of the owner's QoreX top-up that links a Folio key: `folio:v1:link:<account>:<market>`. */
export const linkMemo = (account: string, market: string): string => `folio:v1:link:${lower(account)}:${lower(market)}`;

/** Memo of the owner's 1 uqor self-send that unlinks a Folio key: `folio:v1:unlink:<account>:<market>`. */
export const unlinkMemo = (account: string, market: string): string => `folio:v1:unlink:${lower(account)}:${lower(market)}`;

/** Parse a link or unlink memo; undefined when it is neither. */
export function parseOwnerMemo(memo: string): { kind: "link" | "unlink"; account: Address; market: Address } | undefined {
  const m = /^folio:v1:(link|unlink):(0x[0-9a-f]{40}):(0x[0-9a-f]{40})$/.exec(memo);
  return m ? { kind: m[1] as "link" | "unlink", account: m[2] as Address, market: m[3] as Address } : undefined;
}
