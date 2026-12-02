/**
 * Errors Folio throws on purpose, with stable codes, and `explain(err)`,
 * which turns any error (Folio, QoreSeal, QoreSign, viem, network) into one
 * plain sentence a person can act on.
 */
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Hex } from "viem";
import { FOLIO_MARKET } from "./generated/market.ts";
import { formatWei } from "./units.ts";

/** Stable error codes. New codes may be added; existing ones keep their meaning. */
export type FolioErrorCode =
  | "INVALID_ARGUMENT"
  | "INVALID_MNEMONIC"
  | "WRONG_PASSPHRASE"
  | "WEAK_PASSPHRASE"
  | "MALFORMED_KEY_BLOB"
  | "NOT_DEPLOYED"
  | "NOT_CONFIGURED"
  | "NETWORK"
  | "TX_REFUSED"
  | "TX_PENDING"
  | "TX_NOT_FOUND"
  | "INSUFFICIENT_FUNDS"
  | "PQC_KEY_MISSING"
  | "PQC_KEY_MISMATCH"
  | "KEM_KEY_MISSING"
  | "KEM_KEY_MISMATCH"
  | "CARD_MISSING"
  | "CARD_INVALID"
  | "EVM_WINDOW"
  | "CONTRACT_REFUSED"
  | "NOT_LINKED"
  | "ACCOUNT_REVOKED"
  | "WRONG_OWNER_TX"
  | "STORAGE"
  | "ALREADY_EXISTS"
  | "NOT_FOUND"
  | "UPLOAD_REJECTED"
  | "SIGNATURE_INVALID"
  | "UPLOAD_EXPIRED"
  | "PATH_NOT_ALLOWED"
  | "TOO_LARGE"
  | "MANIFEST_INVALID"
  | "CONTENT_ROOT_MISMATCH"
  | "CHUNK_TAMPERED"
  | "CHUNK_MISSING"
  | "FINGERPRINT_MISMATCH"
  | "KEY_COMMITMENT_MISMATCH"
  | "ENVELOPE_MISMATCH"
  | "DECRYPTION_FAILED"
  | "META_INVALID"
  | "META_HASH_MISMATCH"
  | "NOT_DELIVERED"
  | "NOT_YOURS";

/** Every error Folio throws on purpose. `code` is stable; `message` is one sentence for people. */
export class FolioError extends Error {
  override readonly name = "FolioError";
  constructor(
    readonly code: FolioErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    options?: { cause?: unknown },
  ) {
    super(message, options);
  }
}

/** True for a {@link FolioError} (optionally with `code`), also across package copies. */
export function isFolioError(err: unknown, code?: FolioErrorCode): err is FolioError {
  return !!err && typeof err === "object" && (err as Error).name === "FolioError" && typeof (err as FolioError).code === "string" && (!code || (err as FolioError).code === code);
}

// ───────────────────────────── contract errors ─────────────────────────────

const STATUS_NAMES = ["None", "Paid", "Delivered", "Disputed", "Released", "Refunded", "Resolved"] as const;

const str = (v: unknown) => (typeof v === "bigint" ? v.toString() : String(v));
const statusName = (v: unknown) => STATUS_NAMES[Number(v)]?.toLowerCase() ?? str(v);
const when = (v: unknown) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000).toISOString().replace(".000Z", "Z") : str(v);
};
/** wei as QOR (rounded down to 1 uqor), for sentences. */
const qor = (v: unknown) => {
  try {
    return formatWei(BigInt(v as bigint | string | number));
  } catch {
    return `${str(v)} wei`;
  }
};
/** Seconds as a short duration ("90 seconds", "2 hours", "7 days"). */
const duration = (v: unknown) => {
  const s = Number(v);
  if (!Number.isFinite(s)) return `${str(v)} seconds`;
  if (s >= 86_400 && s % 86_400 === 0) return `${s / 86_400} day${s === 86_400 ? "" : "s"}`;
  if (s >= 3_600 && s % 3_600 === 0) return `${s / 3_600} hour${s === 3_600 ? "" : "s"}`;
  return `${s} second${s === 1 ? "" : "s"}`;
};
/** A `bytes` memo from revert data as text (hex when it is not UTF-8). */
const memoText = (v: unknown) => {
  if (typeof v !== "string" || !/^0x([0-9a-fA-F]{2})*$/.test(v)) return str(v);
  try {
    const bytes = new Uint8Array((v.slice(2).match(/../g) ?? []).map((b) => parseInt(b, 16)));
    return `"${new TextDecoder("utf-8", { fatal: true }).decode(bytes)}"`;
  } catch {
    return v;
  }
};

/**
 * Plain sentences for every custom error FolioMarket, HybridTx and
 * OpenZeppelin can revert with (contracts/contracts/IFolioMarket.sol and
 * HybridTx.sol), arguments in their declared order.
 */
const CONTRACT_SENTENCES: Record<string, (a: readonly unknown[]) => string> = {
  // deployment
  InvalidNativeChainId: () => "FolioMarket was deployed with an invalid native chain id.",
  // signed intents
  IntentExpired: (a) => `The signed request expired (deadline ${when(a[0])}, chain time ${when(a[1])}) before it reached the chain; send it again.`,
  DeadlineTooFar: (a) => `The signed request's deadline (${when(a[0])}) is more than 1 hour ahead (latest accepted ${when(a[1])}).`,
  WrongNonce: (a) => `Another action from this Folio key was recorded first (signed nonce ${str(a[0])}, expected ${str(a[1])}); send it again.`,
  InvalidSignatureLength: (a) => `The signature is ${str(a[0])} bytes; an ML-DSA-87 signature is 4627 bytes.`,
  // PQC keys and precompiles
  PqcKeyNotRegistered: (a) => `${str(a[0])} has no ML-DSA-87 key registered on QoreChain yet.`,
  UnsupportedKeyAlgorithm: (a) => `${str(a[0])} registered a key that is not ML-DSA-87 (algorithm ${str(a[1])}).`,
  UnexpectedPqcKey: (a) => `${str(a[0])} has a registered key of an unexpected size (${str(a[1])} bytes).`,
  InvalidPqcSignature: (a) => `The ML-DSA-87 signature of ${str(a[0])} did not verify against its registered key.`,
  PqcPrecompileUnavailable: () => "QoreChain's ML-DSA-87 verifier did not answer; try again in a moment.",
  // owner proofs
  ProofAlreadyUsed: () => "This signed owner transaction was already used; the owner has to sign a new one.",
  WrongMemo: (a) => `The owner's transaction carries the memo ${memoText(a[0])}, but this action needs ${memoText(a[1])}.`,
  ZeroOwner: () => "The owner address is missing.",
  SelfLink: (a) => `${str(a[0])} cannot be linked to itself.`,
  OwnerIsLinkedAccount: (a) => `${str(a[0])} is a Folio key, not an owner account; link Folio keys to the QoreX account itself.`,
  AccountLinkedToOtherOwner: (a) => `The Folio key ${str(a[0])} is linked to ${str(a[1])} and can never be linked to another owner; create a new Folio key.`,
  AccountRevoked: (a) => `The Folio key ${str(a[0])} was unlinked, and unlinking is final; create a new Folio key and link that one.`,
  NotAccountOwner: (a) => `The Folio key ${str(a[0])} was never linked to ${str(a[1])}.`,
  AccountNotActive: (a) => `${str(a[0])} is not an active Folio key (it was never linked, or it was unlinked).`,
  // roles
  NotSeller: (a) => `Only the seller's Folio keys can do this (the seller is ${str(a[1])}).`,
  NotBuyer: (a) => `Only the buyer's Folio keys can do this (the buyer is ${str(a[1])}).`,
  NotArbiter: (a) => `Only the arbiter's Folio keys can resolve this dispute (the arbiter is ${str(a[1])}).`,
  NotDeliverer: (a) => `The Folio key ${str(a[0])} is not allowed to deliver for the seller ${str(a[1])}.`,
  RecipientNotBuyerAccount: (a) => `${str(a[0])} is not an active Folio key of the buyer ${str(a[1])}.`,
  ZeroDeliverer: () => "The deliverer address is missing.",
  // listings
  UnknownListing: (a) => `There is no listing ${str(a[0])}.`,
  UnknownVersion: (a) => `Listing ${str(a[0])} has no version ${str(a[1])}.`,
  DeliveryWindowOutOfRange: (a) => `The delivery window (${duration(a[0])}) must be between ${duration(a[1])} and ${duration(a[2])}.`,
  DisputeWindowTooLong: (a) => `The dispute window (${duration(a[0])}) can be at most ${duration(a[1])}.`,
  DisputeWindowWithoutArbiter: () => "A dispute window needs an arbiter.",
  ArbiterIsSeller: () => "The arbiter cannot be the seller.",
  ArbiterIsLinkedAccount: (a) => `The arbiter ${str(a[0])} is a Folio key; name the arbiter's QoreX account instead.`,
  ZeroHash: () => "A content root, key commitment, metadata hash or envelope hash is missing.",
  SupplyBelowSold: (a) => `The supply (${str(a[0])}) cannot be lower than the ${str(a[1])} copies already sold.`,
  // buy
  ListingInactive: (a) => `Listing ${str(a[0])} is not for sale right now.`,
  PriceMismatch: (a) => `The payment (${qor(a[1])}) does not match the listing's price (${qor(a[0])}); reload the listing and try again.`,
  VersionMismatch: (a) => `The listing is at version ${str(a[1])} now, not ${str(a[0])}; reload it and try again.`,
  SoldOut: (a) => `Listing ${str(a[0])} is sold out (${str(a[1])} copies).`,
  SelfPurchase: () => "Sellers cannot buy their own listing.",
  BuyerIsArbiter: () => "The listing's arbiter cannot buy it.",
  AlreadyPurchased: (a) => `You already have a live purchase of listing ${str(a[0])} (purchase ${str(a[1])}).`,
  // purchases
  UnknownPurchase: (a) => `There is no purchase ${str(a[0])}.`,
  NotDeliverable: (a) => `Purchase ${str(a[0])} is ${statusName(a[1])}, so it cannot be delivered.`,
  NotDelivered: (a) => `Purchase ${str(a[0])} is ${statusName(a[1])}, not delivered, so that action is not possible now.`,
  NotDisputed: (a) => `Purchase ${str(a[0])} is ${statusName(a[1])}, not disputed, so there is nothing to resolve.`,
  NotPaid: (a) => `Purchase ${str(a[0])} is ${statusName(a[1])}, so it cannot be refunded.`,
  NotCancellable: (a) => `Purchase ${str(a[0])} is ${statusName(a[1])}, so it can no longer be cancelled.`,
  DeliveryWindowClosed: (a) => `The delivery window of purchase ${str(a[0])} closed at ${when(a[1])}: the buyer can now get a refund.`,
  DeliveryWindowOpen: (a) => `The seller has until ${when(a[1])} to deliver purchase ${str(a[0])}; a refund is possible after that.`,
  VersionNotPublished: (a) => `Version ${str(a[0])} is not published; the latest is ${str(a[1])}.`,
  VersionTooOld: (a) => `Version ${str(a[0])} is older than the version already bought or delivered (${str(a[1])}).`,
  NoArbiter: (a) => `Listing ${str(a[0])} has no arbiter, so its purchases cannot be disputed.`,
  DisputeWindowClosed: (a) => `The time to dispute purchase ${str(a[0])} ended at ${when(a[1])}.`,
  DisputeWindowOpen: (a) => `The buyer can dispute purchase ${str(a[0])} until ${when(a[1])}; it can be released after that.`,
  BpsOutOfRange: (a) => `The buyer's share (${str(a[0])} basis points) must be between 0 and 10000.`,
  // withdraw
  NothingToWithdraw: (a) => `${str(a[0])} has nothing to withdraw.`,
  TransferFailed: (a) => `${str(a[0])} did not accept the transfer of ${qor(a[1])}; the credit stays in FolioMarket.`,
  // share
  BadRecipientCount: (a) => `A share goes to 1 to 32 recipients (got ${str(a[0])}).`,
  ZeroRecipient: (a) => `Share recipient ${Number(a[0]) + 1} is the zero address.`,
  DuplicateRecipient: (a) => `${str(a[0])} is listed twice as a share recipient.`,
  RecipientIsLinkedAccount: (a) => `${str(a[0])} is a Folio key; share with the person's QoreX account instead.`,
  // HybridTx (owner transaction parsing)
  MalformedTx: () => "The owner's transaction could not be read as a signed QoreChain transaction.",
  MissingPqcSignature: () => "The owner's transaction is not signed with ML-DSA-87 (hybrid), so it proves nothing.",
  DuplicatePqcSignature: () => "The owner's transaction carries two ML-DSA-87 signatures, which is not accepted.",
  UnsupportedPqcAlgorithm: (a) => `The owner's transaction is signed with PQC algorithm ${str(a[0])}, not ML-DSA-87.`,
  UnexpectedPqcSignatureLength: (a) => `The owner's ML-DSA-87 signature is ${str(a[0])} bytes, not 4627.`,
  // OpenZeppelin
  ReentrancyGuardReentrantCall: () => "FolioMarket refused a nested call.",
  StringsInsufficientHexLength: () => "FolioMarket could not format a value (internal error).",
};

/** Names of the contract errors {@link contractErrorSentence} has a written sentence for. */
export const KNOWN_CONTRACT_ERRORS: readonly string[] = Object.keys(CONTRACT_SENTENCES);

/** One sentence for a decoded FolioMarket custom error. Unknown names are spelled out from their name. */
export function contractErrorSentence(errorName: string, args: readonly unknown[] = []): string {
  const known = CONTRACT_SENTENCES[errorName];
  if (known) return known(args);
  const words = errorName.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2").toLowerCase();
  return `FolioMarket refused it: ${words}${args.length ? ` (${args.map(str).join(", ")})` : ""}.`;
}

export interface DecodedRevert {
  errorName: string;
  args: readonly unknown[];
  sentence: string;
  data?: Hex;
}

/** Decode raw revert data against the FolioMarket ABI. */
export function decodeRevertData(data: Hex): DecodedRevert | undefined {
  if (!/^0x[0-9a-fA-F]{8,}$/.test(data)) return undefined;
  try {
    const e = decodeErrorResult({ abi: FOLIO_MARKET.abi as never, data }) as { errorName: string; args?: readonly unknown[] };
    const args = e.args ?? [];
    if (e.errorName === "Error") return { errorName: "Error", args, sentence: `FolioMarket refused it: ${str(args[0])}.`, data };
    if (e.errorName === "Panic") return { errorName: "Panic", args, sentence: `FolioMarket stopped with an internal error (panic ${str(args[0])}).`, data };
    return { errorName: e.errorName, args, sentence: contractErrorSentence(e.errorName, args), data };
  } catch {
    return { errorName: "Unknown", args: [], sentence: `FolioMarket refused it with an error this app does not know (${data.slice(0, 10)}).`, data };
  }
}

/** Find FolioMarket revert data in a thrown viem error (or a raw hex string) and decode it. */
export function decodeMarketError(err: unknown): DecodedRevert | undefined {
  if (typeof err === "string") return err.startsWith("0x") ? decodeRevertData(err as Hex) : undefined;
  if (err instanceof BaseError) {
    const reverted = err.walk((e) => e instanceof ContractFunctionRevertedError);
    if (reverted instanceof ContractFunctionRevertedError) {
      if (reverted.data?.errorName) {
        const args = (reverted.data.args ?? []) as readonly unknown[];
        return { errorName: reverted.data.errorName, args, sentence: contractErrorSentence(reverted.data.errorName, args), data: reverted.raw };
      }
      if (reverted.raw) return decodeRevertData(reverted.raw);
      if (reverted.reason) return { errorName: "Error", args: [reverted.reason], sentence: `FolioMarket refused it: ${reverted.reason}.` };
    }
  }
  // RPC errors carry the revert data in `data` somewhere along the cause chain.
  let e: unknown = err;
  for (let depth = 0; e && depth < 8; depth++) {
    const d = (e as { data?: unknown }).data;
    if (typeof d === "string" && /^0x[0-9a-fA-F]{8,}$/.test(d)) return decodeRevertData(d as Hex);
    if (d && typeof d === "object" && typeof (d as { data?: unknown }).data === "string") {
      const inner = (d as { data: string }).data;
      if (/^0x[0-9a-fA-F]{8,}$/.test(inner)) return decodeRevertData(inner as Hex);
    }
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

// ───────────────────────────── explain ─────────────────────────────

const QORESEAL_SENTENCES: Record<string, string> = {
  INVALID_ARGUMENT: "The encryption was given an invalid argument.",
  INVALID_KEY: "A recipient's encryption key is not a valid ML-KEM-1024 or X25519 key.",
  MALFORMED_ENVELOPE: "The sealed key is damaged or is not a QoreSeal envelope.",
  MALFORMED_BATCH: "An encrypted chunk is damaged or is not a QoreSeal batch.",
  UNSUPPORTED_VERSION: "The sealed data uses a format version this app does not support.",
  UNSUPPORTED_ALGORITHM: "The sealed data uses an algorithm this app does not support.",
  NOT_A_RECIPIENT: "This Folio key is not one of the recipients of the sealed key.",
  DECRYPTION_FAILED: "Decryption failed: the data was changed or it was sealed for something else.",
  RECIPIENT_NEEDS_X25519: "The recipient has not published a recipient card, so it cannot be sealed to in hybrid mode.",
  CARD_INVALID: "The recipient card does not match the keys registered on QoreChain.",
  UNKNOWN_EPOCH: "The chunk was encrypted under another file key.",
  KEM_KEY_NOT_REGISTERED: "The recipient has not registered an ML-KEM-1024 key on QoreChain yet.",
  KEM_REGISTRY_UNAVAILABLE: "QoreChain's key registry did not answer; try again in a moment.",
  NETWORK_UNAVAILABLE: "Cannot reach QoreChain; check the connection and try again.",
};

const QORESIGN_SENTENCES: Record<string, string> = {
  INVALID_MNEMONIC: "The recovery phrase is not a valid BIP-39 phrase.",
  INVALID_ADDRESS: "That is not a QoreChain address.",
  ADDRESS_MISMATCH: "The signature was made by another account.",
  PQ_LAYER_MISSING: "The signature has no ML-DSA-87 part.",
  PQ_SIGNATURE_INVALID: "The ML-DSA-87 signature does not verify against the account's registered key.",
  CLASSICAL_SIGNATURE_INVALID: "The secp256k1 signature does not verify.",
  KEY_NOT_REGISTERED: "The account has no ML-DSA-87 key registered on QoreChain.",
  KEY_MISMATCH: "The account's registered ML-DSA-87 key is a different key.",
  NETWORK_UNAVAILABLE: "Cannot reach QoreChain; check the connection and try again.",
};

const sentence = (s: string) => {
  const t = s.trim().split("\n")[0].trim();
  if (!t) return "Something went wrong.";
  const c = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(c) ? c : `${c}.`;
};

/** One plain sentence for any error, for people. Never includes secrets (errors never carry them). */
export function explain(err: unknown): string {
  if (isFolioError(err)) return sentence(err.message);
  if (err && typeof err === "object") {
    const e = err as { name?: string; code?: unknown; message?: string; shortMessage?: string };
    if (e.name === "QoreSealError" && typeof e.code === "string" && QORESEAL_SENTENCES[e.code]) return QORESEAL_SENTENCES[e.code];
    if (e.name === "QoreSignError" && typeof e.code === "string" && QORESIGN_SENTENCES[e.code]) return QORESIGN_SENTENCES[e.code];
    const revert = decodeMarketError(err);
    if (revert) return revert.sentence;
    const msg = `${e.shortMessage ?? ""} ${e.message ?? ""}`;
    if (/insufficient funds|insufficient balance|exceeds balance/i.test(msg)) return "This Folio key does not have enough QOR for this transaction; top it up and try again.";
    if (/failed to fetch|fetch failed|networkerror|network request failed|ECONNRESET|ENOTFOUND|ETIMEDOUT|timed? ?out|HTTP request failed/i.test(msg))
      return "Cannot reach the network (QoreChain or storage); check the connection and try again.";
    if (/evm window|authori[sz]ation window|no live window|window (expired|exhausted)/i.test(msg)) return "This Folio key's EVM window is closed or used up; it opens a new one on the next action.";
    if (e.shortMessage) return sentence(e.shortMessage);
    if (e.message) return sentence(e.message);
  }
  return sentence(String(err ?? "Something went wrong"));
}
