/**
 * Errors Folio throws on purpose, with stable codes, and `explain(err)`,
 * which turns any error (Folio, QoreSeal, QoreSign, viem, network) into one
 * plain sentence a person can act on.
 */
import { BaseError, ContractFunctionRevertedError, decodeErrorResult, type Hex } from "viem";
import { FOLIO_MARKET } from "./generated/market.ts";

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

/** Plain sentences for FolioMarket's custom errors (arguments as decoded from the revert data). */
const CONTRACT_SENTENCES: Record<string, (a: readonly unknown[]) => string> = {
  InvalidPqcSignature: (a) => `The ML-DSA-87 signature of ${str(a[0] ?? "the sender")} did not verify against its registered key.`,
  PqcKeyNotRegistered: (a) => `${str(a[0] ?? "This account")} has no ML-DSA-87 key registered on QoreChain yet.`,
  UnsupportedKeyAlgorithm: (a) => `${str(a[0])} registered a key that is not ML-DSA-87 (algorithm ${str(a[1])}).`,
  UnexpectedPqcKey: (a) => `${str(a[0])} has a registered key of an unexpected size (${str(a[1])} bytes).`,
  InvalidSignatureLength: (a) => `The signature is ${str(a[0])} bytes; an ML-DSA-87 signature is 4627 bytes.`,
  PqcPrecompileUnavailable: () => "QoreChain's ML-DSA-87 verifier did not answer; try again in a moment.",
  IntentExpired: () => "The signed request expired before it reached the chain; send it again.",
  DeadlineExpired: () => "The signed request expired before it reached the chain; send it again.",
  DeadlineTooFar: () => "The signed request was valid for more than 1 hour, which the contract does not accept.",
  BadNonce: (a) => `Another action from this Folio key was recorded first (expected nonce ${str(a[0])}); send it again.`,
  InvalidNonce: (a) => `Another action from this Folio key was recorded first (expected nonce ${str(a[0])}); send it again.`,
  WrongNonce: (a) => `Another action from this Folio key was recorded first (expected nonce ${str(a[0])}); send it again.`,
  ProofAlreadyUsed: () => "This signed owner transaction was already used; the owner has to sign a new one.",
  WrongMemo: () => "The owner's transaction does not carry the memo this action needs.",
  InvalidMemo: () => "The owner's transaction does not carry the memo this action needs.",
  WrongOwnerSigner: () => "The owner's transaction was signed by another account.",
  NotSignedByOwner: () => "The owner's transaction was signed by another account.",
  InvalidOwnerTx: () => "The owner's transaction could not be read as a signed QoreChain transaction.",
  AlreadyLinked: (a) => `This Folio key is already linked to ${a[1] !== undefined ? str(a[1]) : "another owner"}.`,
  LinkedToOtherOwner: (a) => `This Folio key is already linked to ${a[1] !== undefined ? str(a[1]) : "another owner"}.`,
  AccountNotLinked: (a) => `${str(a[0] ?? "This Folio key")} is not linked to an owner.`,
  NotLinked: (a) => `${str(a[0] ?? "This Folio key")} is not linked to an owner.`,
  AccountNotActive: (a) => `${str(a[0] ?? "This Folio key")} is not an active Folio key (it was never linked or it was unlinked).`,
  InactiveAccount: (a) => `${str(a[0] ?? "This Folio key")} is not an active Folio key (it was never linked or it was unlinked).`,
  NotAccountOwner: () => "That Folio key belongs to another owner.",
  NotSeller: () => "Only the seller's Folio keys can do this.",
  CallerNotSeller: () => "Only the seller's Folio keys can do this.",
  NotBuyer: () => "Only the buyer's Folio keys can do this.",
  CallerNotBuyer: () => "Only the buyer's Folio keys can do this.",
  NotArbiter: () => "Only the arbiter's Folio keys can resolve this dispute.",
  CallerNotArbiter: () => "Only the arbiter's Folio keys can resolve this dispute.",
  NotDeliverer: () => "This Folio key is not allowed to deliver for this seller.",
  CallerNotDeliverer: () => "This Folio key is not allowed to deliver for this seller.",
  DelivererHasNoPqcKey: (a) => `${str(a[0] ?? "The deliverer")} has no ML-DSA-87 key registered, so it cannot deliver.`,
  ListingNotFound: (a) => `There is no listing ${str(a[0] ?? "")}.`.replace(" .", "."),
  UnknownListing: (a) => `There is no listing ${str(a[0] ?? "")}.`.replace(" .", "."),
  PurchaseNotFound: (a) => `There is no purchase ${str(a[0] ?? "")}.`.replace(" .", "."),
  UnknownPurchase: (a) => `There is no purchase ${str(a[0] ?? "")}.`.replace(" .", "."),
  ListingNotActive: () => "This listing is not for sale right now.",
  ListingInactive: () => "This listing is not for sale right now.",
  WrongPrice: (a) => `The payment does not match the listing's price${a.length ? ` (${str(a[0])} wei)` : ""}; reload the listing and try again.`,
  ValueMismatch: () => "The payment does not match the listing's price; reload the listing and try again.",
  PriceMismatch: () => "The payment does not match the listing's price; reload the listing and try again.",
  WrongVersion: () => "The listing changed version since you opened it; reload it and try again.",
  VersionMismatch: () => "The listing changed version since you opened it; reload it and try again.",
  StaleVersion: () => "The listing changed version since you opened it; reload it and try again.",
  BadVersion: () => "That version of the listing cannot be delivered for this purchase.",
  InvalidVersion: () => "That version of the listing cannot be delivered for this purchase.",
  SoldOut: () => "This listing is sold out.",
  BuyerIsSeller: () => "Sellers cannot buy their own listing.",
  SelfPurchase: () => "Sellers cannot buy their own listing.",
  AlreadyPurchased: (a) => `You already have a live purchase of this listing${a.length ? ` (purchase ${str(a[a.length - 1])})` : ""}.`,
  LivePurchaseExists: (a) => `You already have a live purchase of this listing${a.length ? ` (purchase ${str(a[a.length - 1])})` : ""}.`,
  WrongStatus: (a) => `This purchase is ${statusName(a[a.length - 1])}, so that action is not possible now.`,
  InvalidStatus: (a) => `This purchase is ${statusName(a[a.length - 1])}, so that action is not possible now.`,
  BadStatus: (a) => `This purchase is ${statusName(a[a.length - 1])}, so that action is not possible now.`,
  DeliveryWindowPassed: () => "The delivery window has passed: the buyer can now get a refund.",
  DeliveryWindowClosed: () => "The delivery window has passed: the buyer can now get a refund.",
  DeliveryWindowOpen: (a) => `The seller still has time to deliver${a.length ? ` (until ${when(a[a.length - 1])})` : ""}; a refund is possible after that.`,
  DisputeWindowClosed: () => "The time to dispute this purchase has passed.",
  DisputeWindowOpen: (a) => `The buyer can still dispute this purchase${a.length ? ` (until ${when(a[a.length - 1])})` : ""}; it can be released after that.`,
  NoArbiter: () => "This listing has no arbiter, so its purchases cannot be disputed.",
  ArbiterRequired: () => "A dispute window needs an arbiter.",
  ArbiterIsSeller: () => "The arbiter cannot be the seller.",
  BadDeliveryWindow: () => "The delivery window must be between 60 seconds and 7 days.",
  InvalidDeliveryWindow: () => "The delivery window must be between 60 seconds and 7 days.",
  BadDisputeWindow: () => "The dispute window can be at most 30 days.",
  InvalidDisputeWindow: () => "The dispute window can be at most 30 days.",
  BadBps: () => "The buyer's share must be between 0 and 10000 basis points.",
  InvalidBps: () => "The buyer's share must be between 0 and 10000 basis points.",
  SupplyBelowSold: (a) => `The supply cannot be lower than the ${str(a[a.length - 1])} copies already sold.`,
  BadRecipientCount: () => "A share goes to 1 to 32 recipients.",
  TooManyRecipients: () => "A share goes to at most 32 recipients.",
  NoRecipients: () => "A share needs at least one recipient.",
  RecipientNotActive: () => "The recipient is not an active Folio key of the buyer.",
  RecipientNotBuyer: () => "The recipient is not an active Folio key of the buyer.",
  InvalidRecipient: () => "The recipient is not an active Folio key of the buyer.",
  NothingToWithdraw: () => "There is nothing to withdraw.",
  NoCredit: () => "There is nothing to withdraw.",
  TransferFailed: (a) => `${str(a[0] ?? "The receiver")} did not accept the transfer.`,
  ZeroAddress: () => "An address is missing.",
  InvalidNativeChainId: () => "The contract was set up for another chain.",
  ReentrancyGuardReentrantCall: () => "The contract refused a nested call.",
};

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
