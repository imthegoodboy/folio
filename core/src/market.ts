/**
 * FolioMarket: typed reads, signed writes and event queries.
 *
 * Every write from a Folio key reads the key's nonce, builds the intent
 * string (intents.ts), signs it with ML-DSA-87 and sends the call through the
 * key's scoped EVM window (evm.ts). Writes of one key are serialised.
 *
 * Event queries scan FolioMarket's logs from its deploy block in ranges the
 * RPC accepts (at most 10,000 blocks), once per process, then incrementally;
 * every query filters the same in-memory log list.
 */
import { getAddress, parseEventLogs, type Abi, type Address, type Hex, type Log } from "viem";
import { isZeroAddress, lower, sameAddress, toQor, ZERO_ADDRESS } from "./address.ts";
import { requireMarket, type FolioConfig } from "./config.ts";
import { FolioError, isFolioError } from "./errors.ts";
import { chainTime, publicClient, readMarket, sendMarketTx, type MarketTxResult } from "./evm.ts";
import type { FolioKey } from "./folioKey.ts";
import { FOLIO_MARKET } from "./generated/market.ts";
import { sha3Hex } from "./hex.ts";
import {
  DEFAULT_INTENT_TTL,
  buyIntent,
  cancelIntent,
  confirmIntent,
  deadlineIn,
  deliverIntent,
  delivererIntent,
  disputeIntent,
  linkMemo,
  listIntent,
  resolveIntent,
  shareIntent,
  signIntent,
  unlinkMemo,
  updateIntent,
  versionIntent,
  type IntentHead,
  type ListingTerms,
} from "./intents.ts";
import { pqcStatus, waitForNativeTx } from "./native.ts";
import { decodeNativeTx, splitTxRaw } from "./txraw.ts";

const ABI = FOLIO_MARKET.abi as Abi;

export const STATUS = ["None", "Paid", "Delivered", "Disputed", "Released", "Refunded", "Resolved"] as const;
export type PurchaseStatus = (typeof STATUS)[number];

export interface AccountInfo {
  account: Address;
  /** Zero address when the account was never linked. */
  owner: Address;
  linkedAt: number;
  active: boolean;
}

export interface Listing {
  id: bigint;
  seller: Address;
  /** wei; 0 = free. */
  price: bigint;
  version: number;
  /** 0 = unlimited. */
  supply: number;
  sold: number;
  deliveryWindow: number;
  disputeWindow: number;
  /** Zero address = no disputes possible. */
  arbiter: Address;
  active: boolean;
  createdAt: number;
}

export interface ListingVersion {
  listingId: bigint;
  version: number;
  contentRoot: Hex;
  keyCommitment: Hex;
  metaHash: Hex;
  publishedAt: number;
}

export interface Purchase {
  id: bigint;
  listingId: bigint;
  buyer: Address;
  recipient: Address;
  seller: Address;
  price: bigint;
  version: number;
  status: PurchaseStatus;
  paidAt: number;
  deliveredAt: number;
  deliverer: Address;
  envelopeHash: Hex;
  buyerBps: number;
}

export interface MarketStats {
  listings: bigint;
  purchases: bigint;
  volumeWei: bigint;
  delivered: bigint;
}

type ReadCfg = Pick<FolioConfig, "evmChainId" | "evmRpc" | "explorer" | "market">;
type Cfg = FolioConfig;

function field(r: unknown, name: string, index: number): unknown {
  if (Array.isArray(r)) return r[index];
  if (r && typeof r === "object") {
    const o = r as Record<string, unknown>;
    return name in o ? o[name] : o[index];
  }
  return undefined;
}
const addr = (v: unknown): Address => (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v) ? getAddress(v) : ZERO_ADDRESS);
const big = (v: unknown): bigint => (typeof v === "bigint" ? v : BigInt((v as number | string | undefined) ?? 0));
const num = (v: unknown): number => Number(v ?? 0);
const hex = (v: unknown): Hex => String(v ?? "0x").toLowerCase() as Hex;

/**
 * FolioMarket's getters revert `UnknownListing` / `UnknownVersion` /
 * `UnknownPurchase` for an id that does not exist: read those as null.
 */
async function unlessUnknown<T>(read: Promise<T>, ...errorNames: string[]): Promise<T | null> {
  try {
    return await read;
  } catch (e) {
    if (isFolioError(e, "CONTRACT_REFUSED") && errorNames.includes(String(e.details?.errorName))) return null;
    throw e;
  }
}

// ───────────────────────────── reads ─────────────────────────────

/** `accounts(account)`: its owner, when it was linked and whether it is active. */
export async function accountInfo(cfg: ReadCfg, account: string): Promise<AccountInfo> {
  const r = await readMarket(cfg, "accounts", [getAddress(lower(account))]);
  return { account: getAddress(lower(account)), owner: addr(field(r, "owner", 0)), linkedAt: num(field(r, "linkedAt", 1)), active: Boolean(field(r, "active", 2)) };
}

/** The owner's most recently linked active Folio key, or null. */
export async function latestAccount(cfg: ReadCfg, owner: string): Promise<Address | null> {
  const a = addr(await readMarket(cfg, "latestAccount", [getAddress(lower(owner))]));
  return isZeroAddress(a) ? null : a;
}

/** The next intent nonce of a Folio key. */
export async function nonce(cfg: ReadCfg, account: string): Promise<bigint> {
  return big(await readMarket(cfg, "nonces", [getAddress(lower(account))]));
}

/** True for the seller's active Folio keys and the deliverers the seller allowed. */
export async function isDeliverer(cfg: ReadCfg, seller: string, account: string): Promise<boolean> {
  return Boolean(await readMarket(cfg, "isDeliverer", [getAddress(lower(seller)), getAddress(lower(account))]));
}

/** `deliverers(seller, deliverer)`: whether the seller explicitly allowed this deliverer. */
export async function delivererAllowed(cfg: ReadCfg, seller: string, deliverer: string): Promise<boolean> {
  return Boolean(await readMarket(cfg, "deliverers", [getAddress(lower(seller)), getAddress(lower(deliverer))]));
}

/** A listing, or null when there is none with this id. */
export async function getListing(cfg: ReadCfg, id: bigint | number): Promise<Listing | null> {
  const r = await unlessUnknown(readMarket(cfg, "getListing", [BigInt(id)]), "UnknownListing");
  const seller = addr(field(r, "seller", 0));
  if (r === null || isZeroAddress(seller)) return null;
  return {
    id: BigInt(id),
    seller,
    price: big(field(r, "price", 1)),
    version: num(field(r, "version", 2)),
    supply: num(field(r, "supply", 3)),
    sold: num(field(r, "sold", 4)),
    deliveryWindow: num(field(r, "deliveryWindow", 5)),
    disputeWindow: num(field(r, "disputeWindow", 6)),
    arbiter: addr(field(r, "arbiter", 7)),
    active: Boolean(field(r, "active", 8)),
    createdAt: num(field(r, "createdAt", 9)),
  };
}

/** A listing version, or null when the listing or the version does not exist. */
export async function getVersion(cfg: ReadCfg, listingId: bigint | number, version: number): Promise<ListingVersion | null> {
  const r = await unlessUnknown(readMarket(cfg, "getVersion", [BigInt(listingId), version]), "UnknownListing", "UnknownVersion");
  if (r === null) return null;
  const publishedAt = num(field(r, "publishedAt", 3));
  const contentRoot = hex(field(r, "contentRoot", 0));
  if (!publishedAt && /^0x0{64}$/.test(contentRoot)) return null;
  return { listingId: BigInt(listingId), version, contentRoot, keyCommitment: hex(field(r, "keyCommitment", 1)), metaHash: hex(field(r, "metaHash", 2)), publishedAt };
}

/** A purchase, or null when there is none with this id. */
export async function getPurchase(cfg: ReadCfg, id: bigint | number): Promise<Purchase | null> {
  const r = await unlessUnknown(readMarket(cfg, "getPurchase", [BigInt(id)]), "UnknownPurchase");
  const buyer = addr(field(r, "buyer", 1));
  if (r === null || isZeroAddress(buyer)) return null;
  return {
    id: BigInt(id),
    listingId: big(field(r, "listingId", 0)),
    buyer,
    recipient: addr(field(r, "recipient", 2)),
    seller: addr(field(r, "seller", 3)),
    price: big(field(r, "price", 4)),
    version: num(field(r, "version", 5)),
    status: STATUS[num(field(r, "status", 6))] ?? "None",
    paidAt: num(field(r, "paidAt", 7)),
    deliveredAt: num(field(r, "deliveredAt", 8)),
    deliverer: addr(field(r, "deliverer", 9)),
    envelopeHash: hex(field(r, "envelopeHash", 10)),
    buyerBps: num(field(r, "buyerBps", 11)),
  };
}

/** What `withdraw(owner)` would pay out, in wei. */
export async function credit(cfg: ReadCfg, owner: string): Promise<bigint> {
  return big(await readMarket(cfg, "credit", [getAddress(lower(owner))]));
}

/** The buyer's live purchase id of a listing (0 when none, or when the listing does not exist). */
export async function activePurchase(cfg: ReadCfg, listingId: bigint | number, buyer: string): Promise<bigint> {
  return big((await unlessUnknown(readMarket(cfg, "activePurchase", [BigInt(listingId), getAddress(lower(buyer))]), "UnknownListing")) ?? 0n);
}

export async function stats(cfg: ReadCfg): Promise<MarketStats> {
  const r = await readMarket(cfg, "stats");
  return { listings: big(field(r, "listings", 0)), purchases: big(field(r, "purchases", 1)), volumeWei: big(field(r, "volumeWei", 2)), delivered: big(field(r, "delivered", 3)) };
}

export async function counts(cfg: ReadCfg): Promise<{ listings: bigint; purchases: bigint; shares: bigint }> {
  const [listings, purchases, shares] = await Promise.all([readMarket(cfg, "listingCount"), readMarket(cfg, "purchaseCount"), readMarket(cfg, "shareCount")]);
  return { listings: big(listings), purchases: big(purchases), shares: big(shares) };
}

/** The `nativeChainId` the contract checks signatures for. */
export async function marketChainId(cfg: ReadCfg): Promise<string> {
  return String(await readMarket(cfg, "nativeChainId"));
}

// ───────────────────────────── signed writes ─────────────────────────────

const intentLocks = new Map<string, Promise<unknown>>();
async function withIntentLock<T>(account: string, fn: () => Promise<T>): Promise<T> {
  const id = lower(account);
  const prev = intentLocks.get(id) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => (release = r));
  const chained = prev.then(() => next);
  intentLocks.set(id, chained);
  try {
    await prev.catch(() => undefined);
    return await fn();
  } finally {
    release();
    if (intentLocks.get(id) === chained) intentLocks.delete(id);
  }
}

export interface IntentTxResult extends MarketTxResult {
  /** The exact intent string the Folio key signed. */
  intent: string;
}

/** Read the nonce, build and sign the intent (deadline from the chain's clock), send. */
async function signedCall(
  cfg: Cfg,
  key: FolioKey,
  functionName: string,
  build: (h: IntentHead) => string,
  args: (nonce: bigint, deadline: bigint, sig: Hex) => readonly unknown[],
  value = 0n,
): Promise<IntentTxResult> {
  const market = requireMarket(cfg);
  return withIntentLock(key.evm, async () => {
    const [n, now] = await Promise.all([nonce(cfg, key.evm), chainTime(cfg)]);
    const deadline = deadlineIn(DEFAULT_INTENT_TTL, now);
    const intent = build({ market, sender: key.evm, nonce: n, deadline });
    const sig = signIntent(key, intent, cfg.chainId);
    const res = await sendMarketTx(cfg, key, functionName, args(n, deadline, sig), value);
    return { ...res, intent };
  });
}

function eventArgs(logs: Log[], eventName: string): Record<string, unknown>[] {
  return (parseEventLogs({ abi: ABI, logs, eventName } as never) as unknown as { args: Record<string, unknown> }[]).map((l) => l.args);
}

/** Owner proof: the owner's hybrid-signed native transaction, fetched and checked before any gas is spent. */
async function ownerProof(cfg: Cfg, owner: string, ownerTxHash: string, memo: string, what: string) {
  const tx = await waitForNativeTx(cfg, ownerTxHash, 90_000);
  if (tx.code !== 0) throw new FolioError("WRONG_OWNER_TX", `The owner's ${what} transaction failed on QoreChain (code ${tx.code}), so it proves nothing.`, { txHash: tx.txHash });
  const d = decodeNativeTx(tx.txRaw);
  if (d.memo !== memo) throw new FolioError("WRONG_OWNER_TX", `The owner's transaction does not carry the ${what} memo for this Folio key and market.`, { expected: memo, memo: d.memo });
  if (!d.hybrid) throw new FolioError("WRONG_OWNER_TX", "The owner's transaction is not signed with ML-DSA-87 (hybrid), so the contract cannot check it.");
  if (!d.bankSend || !sameAddress(d.bankSend.fromAddress, owner) || d.messages.length !== 1) {
    throw new FolioError("WRONG_OWNER_TX", `The ${what} transaction was not a transfer sent by ${toQor(owner)}.`, { from: d.bankSend?.fromAddress });
  }
  return { txHash: tx.txHash, ...splitTxRaw(tx.txRaw) };
}

/**
 * Link the Folio key to its owner, using the owner's QoreX top-up with memo
 * `folio:v1:link:<folioKey>:<market>`. The key must have its ML-DSA-87 key
 * registered. Returns `already` when it is linked to this owner and is the
 * owner's latest account; an active key that is not the latest is linked
 * again with the new proof, which makes it the latest. Throws `NOT_YOURS`
 * when it is linked to another owner and `ACCOUNT_REVOKED` when it was
 * unlinked (unlinking is final).
 */
export async function linkAccount(cfg: Cfg, key: FolioKey, owner: string, ownerTxHash: string): Promise<{ status: "linked" | "already"; hash?: Hex; blockNumber?: bigint; ownerTx: string }> {
  const market = requireMarket(cfg);
  const info = await accountInfo(cfg, key.evm);
  if (!isZeroAddress(info.owner) && !sameAddress(info.owner, owner)) {
    throw new FolioError("NOT_YOURS", `This Folio key is already linked to ${toQor(info.owner)}; create a new Folio key for ${toQor(owner)}.`, { owner: info.owner });
  }
  if (!isZeroAddress(info.owner) && !info.active) {
    throw new FolioError("ACCOUNT_REVOKED", "This Folio key was unlinked, and unlinking is final: create a new Folio key and link that one.", { account: key.evm });
  }
  if (info.active && sameAddress(await latestAccount(cfg, owner), key.evm)) return { status: "already", ownerTx: ownerTxHash.replace(/^0x/i, "").toUpperCase() };
  if (!(await pqcStatus(cfg, key.address)).registered) throw new FolioError("PQC_KEY_MISSING", "Register the Folio key's ML-DSA-87 key before linking it.");
  const p = await ownerProof(cfg, owner, ownerTxHash, linkMemo(key.evm, market), "link");
  const r = await sendMarketTx(cfg, key, "linkAccount", [getAddress(lower(owner)), p.body, p.authInfo, p.classicalSig]);
  return { status: "linked", hash: r.hash, blockNumber: r.blockNumber, ownerTx: p.txHash };
}

/**
 * Unlink `account` from `owner`, with the owner's 1 uqor self-send carrying
 * `folio:v1:unlink:<account>:<market>`. Any funded Folio key may relay it.
 */
export async function unlinkAccount(cfg: Cfg, relayerKey: FolioKey, account: string, owner: string, ownerTxHash: string): Promise<MarketTxResult & { ownerTx: string }> {
  const market = requireMarket(cfg);
  const p = await ownerProof(cfg, owner, ownerTxHash, unlinkMemo(account, market), "unlink");
  const r = await sendMarketTx(cfg, relayerKey, "unlinkAccount", [getAddress(lower(account)), getAddress(lower(owner)), p.body, p.authInfo, p.classicalSig]);
  return { ...r, ownerTx: p.txHash };
}

/** Allow (or stop) a deliverer (a bot's Folio key) to deliver the seller's purchases. */
export function setDeliverer(cfg: Cfg, key: FolioKey, deliverer: string, allowed: boolean): Promise<IntentTxResult> {
  const d = getAddress(lower(deliverer));
  return signedCall(cfg, key, "setDeliverer", (h) => delivererIntent(h, { deliverer: d, allowed }), (n, dl, sig) => [d, allowed, n, dl, sig]);
}

/** Create a listing; returns its id. */
export async function createListing(cfg: Cfg, key: FolioKey, terms: ListingTerms): Promise<IntentTxResult & { listingId: bigint }> {
  const input = {
    price: BigInt(terms.price),
    supply: Number(terms.supply),
    deliveryWindow: Number(terms.deliveryWindow),
    disputeWindow: Number(terms.disputeWindow),
    arbiter: getAddress(lower(terms.arbiter)),
    contentRoot: terms.contentRoot.toLowerCase() as Hex,
    keyCommitment: terms.keyCommitment.toLowerCase() as Hex,
    metaHash: terms.metaHash.toLowerCase() as Hex,
  };
  const r = await signedCall(cfg, key, "createListing", (h) => listIntent(h, terms), (n, dl, sig) => [input, n, dl, sig]);
  const ev = eventArgs(r.logs, "ListingCreated")[0];
  const listingId = ev ? big(ev.listingId) : big(await readMarket(cfg, "listingCount"));
  return { ...r, listingId };
}

/** Change a listing's price, supply or availability. */
export function updateListing(cfg: Cfg, key: FolioKey, listingId: bigint | number, f: { price: bigint; supply: number; active: boolean }): Promise<IntentTxResult> {
  const id = BigInt(listingId);
  return signedCall(cfg, key, "updateListing", (h) => updateIntent(h, { listingId: id, ...f }), (n, dl, sig) => [id, f.price, f.supply, f.active, n, dl, sig]);
}

/** Publish a new version of a listing's file; returns the new version number. */
export async function publishVersion(cfg: Cfg, key: FolioKey, listingId: bigint | number, f: { contentRoot: string; keyCommitment: string; metaHash: string }): Promise<IntentTxResult & { version: number }> {
  const id = BigInt(listingId);
  const v = { contentRoot: f.contentRoot.toLowerCase() as Hex, keyCommitment: f.keyCommitment.toLowerCase() as Hex, metaHash: f.metaHash.toLowerCase() as Hex };
  const r = await signedCall(cfg, key, "publishVersion", (h) => versionIntent(h, { listingId: id, ...v }), (n, dl, sig) => [id, v.contentRoot, v.keyCommitment, v.metaHash, n, dl, sig]);
  const ev = eventArgs(r.logs, "VersionPublished")[0];
  const version = ev ? num(ev.version) : ((await getListing(cfg, id))?.version ?? 0);
  return { ...r, version };
}

/**
 * Buy a listing (pays `price` in wei into escrow). `version` and `price`
 * default to the listing's current ones; pass what the buyer saw to refuse a
 * silent change. Returns the purchase id.
 */
export async function buy(cfg: Cfg, key: FolioKey, listingId: bigint | number, opts: { version?: number; price?: bigint } = {}): Promise<IntentTxResult & { purchaseId: bigint }> {
  const id = BigInt(listingId);
  let { version, price } = opts;
  if (version === undefined || price === undefined) {
    const l = await getListing(cfg, id);
    if (!l) throw new FolioError("NOT_FOUND", `There is no listing ${id}.`);
    version ??= l.version;
    price ??= l.price;
  }
  const v = version;
  const p = price;
  const r = await signedCall(cfg, key, "buy", (h) => buyIntent(h, { listingId: id, price: p, version: v }), (n, dl, sig) => [id, v, n, dl, sig], p);
  const ev = eventArgs(r.logs, "Purchased")[0];
  const purchaseId = ev ? big(ev.purchaseId) : await activePurchase(cfg, id, (await accountInfo(cfg, key.evm)).owner);
  return { ...r, purchaseId };
}

/** Record a delivery (first delivery or redelivery) of `version` to `recipient`. */
export function deliver(cfg: Cfg, key: FolioKey, f: { purchaseId: bigint | number; recipient: string; version: number; envelopeHash: string }): Promise<IntentTxResult> {
  const id = BigInt(f.purchaseId);
  const recipient = getAddress(lower(f.recipient));
  const eh = f.envelopeHash.toLowerCase() as Hex;
  return signedCall(cfg, key, "deliver", (h) => deliverIntent(h, { purchaseId: id, recipient, version: f.version, envelopeHash: eh }), (n, dl, sig) => [id, recipient, f.version, eh, n, dl, sig]);
}

/** The buyer confirms the delivery: the seller is credited. */
export function confirm(cfg: Cfg, key: FolioKey, purchaseId: bigint | number): Promise<IntentTxResult> {
  const id = BigInt(purchaseId);
  return signedCall(cfg, key, "confirm", (h) => confirmIntent(h, { purchaseId: id }), (n, dl, sig) => [id, n, dl, sig]);
}

/** SHA3-256 of a dispute reason's text (what `dispute` records). */
export const reasonHash = (reason: string): Hex => sha3Hex(reason.trim());

/** The buyer disputes a delivery (listing with an arbiter, inside the dispute window). */
export function dispute(cfg: Cfg, key: FolioKey, purchaseId: bigint | number, reason: Hex): Promise<IntentTxResult> {
  const id = BigInt(purchaseId);
  const rh = reason.toLowerCase() as Hex;
  return signedCall(cfg, key, "dispute", (h) => disputeIntent(h, { purchaseId: id, reasonHash: rh }), (n, dl, sig) => [id, rh, n, dl, sig]);
}

/** The arbiter splits a disputed payment: `buyerBps` of 10000 goes back to the buyer. */
export function resolve(cfg: Cfg, key: FolioKey, purchaseId: bigint | number, buyerBps: number): Promise<IntentTxResult> {
  const id = BigInt(purchaseId);
  return signedCall(cfg, key, "resolve", (h) => resolveIntent(h, { purchaseId: id, buyerBps }), (n, dl, sig) => [id, buyerBps, n, dl, sig]);
}

/** The seller cancels a purchase (paid or delivered): the buyer is credited. */
export function cancelPurchase(cfg: Cfg, key: FolioKey, purchaseId: bigint | number): Promise<IntentTxResult> {
  const id = BigInt(purchaseId);
  return signedCall(cfg, key, "cancelPurchase", (h) => cancelIntent(h, { purchaseId: id }), (n, dl, sig) => [id, n, dl, sig]);
}

/** Anyone: release a delivered purchase after its dispute window. */
export function release(cfg: Cfg, key: FolioKey, purchaseId: bigint | number): Promise<MarketTxResult> {
  return sendMarketTx(cfg, key, "release", [BigInt(purchaseId)]);
}

/** Anyone: refund a purchase that was not delivered in time. */
export function refund(cfg: Cfg, key: FolioKey, purchaseId: bigint | number): Promise<MarketTxResult> {
  return sendMarketTx(cfg, key, "refund", [BigInt(purchaseId)]);
}

/** Anyone: pay `credit(owner)` out to the owner. */
export function withdraw(cfg: Cfg, key: FolioKey, owner: string): Promise<MarketTxResult> {
  return sendMarketTx(cfg, key, "withdraw", [getAddress(lower(owner))]);
}

/** Record a share to 1..32 owners; returns the share id. */
export async function share(cfg: Cfg, key: FolioKey, f: { recipients: readonly string[]; envelopeHash: string; contentRoot: string }): Promise<IntentTxResult & { shareId: bigint }> {
  const recipients = f.recipients.map((r) => getAddress(lower(r)));
  const eh = f.envelopeHash.toLowerCase() as Hex;
  const cr = f.contentRoot.toLowerCase() as Hex;
  const r = await signedCall(cfg, key, "share", (h) => shareIntent(h, { recipients, envelopeHash: eh, contentRoot: cr }), (n, dl, sig) => [recipients, eh, cr, n, dl, sig]);
  const ev = eventArgs(r.logs, "Shared")[0];
  const shareId = ev ? big(ev.shareId) : big(await readMarket(cfg, "shareCount"));
  return { ...r, shareId };
}

// ───────────────────────────── events ─────────────────────────────

/** The EVM RPC answers eth_getLogs over at most 10,000 blocks (measured: 10,001 is refused). */
export const LOG_RANGE = 10_000n;
const SCAN_CONCURRENCY = 4;

export interface MarketLog {
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
  transactionHash: Hex;
  logIndex: number;
}

interface LogCache {
  toBlock: bigint;
  logs: MarketLog[];
  at: number;
  running?: Promise<void>;
}
const logCaches = new Map<string, LogCache>();

async function scanRange(cfg: ReadCfg, from: bigint, to: bigint): Promise<MarketLog[]> {
  const pc = publicClient(cfg);
  for (let attempt = 0; ; attempt++) {
    try {
      const raw = await pc.getLogs({ address: cfg.market, fromBlock: from, toBlock: to });
      return (parseEventLogs({ abi: ABI, logs: raw } as never) as unknown as (Log & { eventName: string; args: Record<string, unknown> })[]).map((l) => ({
        eventName: l.eventName,
        args: l.args,
        blockNumber: l.blockNumber as bigint,
        transactionHash: l.transactionHash as Hex,
        logIndex: Number(l.logIndex),
      }));
    } catch (e) {
      if (attempt >= 3) throw new FolioError("NETWORK", "The EVM RPC did not return FolioMarket's events; try again in a moment.", { from, to }, { cause: e });
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
}

/**
 * Every FolioMarket event from its deploy block to the latest block, oldest
 * first. Cached per process; later calls fetch only new blocks (at most
 * once per `maxAgeMs`, default 3 s).
 */
export async function marketLogs(cfg: ReadCfg & Pick<FolioConfig, "deployBlock">, opts: { maxAgeMs?: number } = {}): Promise<MarketLog[]> {
  const market = requireMarket(cfg);
  if (cfg.deployBlock <= 0n) throw new FolioError("NOT_CONFIGURED", "FolioMarket's deploy block is not configured, so its events cannot be scanned.");
  const id = `${cfg.evmRpc}|${market.toLowerCase()}|${cfg.deployBlock}`;
  let c = logCaches.get(id);
  if (!c) {
    c = { toBlock: cfg.deployBlock - 1n, logs: [], at: 0 };
    logCaches.set(id, c);
  }
  const cache = c;
  if (cache.running) await cache.running;
  else if (Date.now() - cache.at > (opts.maxAgeMs ?? 3_000)) {
    cache.running = (async () => {
      const latest = await publicClient(cfg).getBlockNumber();
      const ranges: [bigint, bigint][] = [];
      for (let from = cache.toBlock + 1n; from <= latest; from += LOG_RANGE) ranges.push([from, from + LOG_RANGE - 1n < latest ? from + LOG_RANGE - 1n : latest]);
      const found: MarketLog[][] = new Array(ranges.length);
      let next = 0;
      await Promise.all(
        Array.from({ length: Math.min(SCAN_CONCURRENCY, ranges.length) }, async () => {
          while (next < ranges.length) {
            const i = next++;
            found[i] = await scanRange(cfg, ranges[i][0], ranges[i][1]);
          }
        }),
      );
      for (const f of found) cache.logs.push(...f);
      cache.toBlock = latest;
      cache.at = Date.now();
    })().finally(() => {
      cache.running = undefined;
    });
    await cache.running;
  }
  return cache.logs;
}

/** Forget cached events (tests, or after switching networks). */
export function clearEventCache(): void {
  logCaches.clear();
}

interface EventMeta {
  blockNumber: bigint;
  transactionHash: Hex;
}

export interface AccountLinkedEvent extends EventMeta {
  owner: Address;
  account: Address;
  nativeTx: Hex;
}
export interface ListingCreatedEvent extends EventMeta {
  listingId: bigint;
  seller: Address;
  price: bigint;
  metaHash: Hex;
}
export interface VersionPublishedEvent extends EventMeta {
  listingId: bigint;
  version: number;
  contentRoot: Hex;
  keyCommitment: Hex;
  metaHash: Hex;
}
export interface PurchasedEvent extends EventMeta {
  purchaseId: bigint;
  listingId: bigint;
  buyer: Address;
  recipient: Address;
  seller: Address;
  price: bigint;
  version: number;
}
export interface DeliveredEvent extends EventMeta {
  purchaseId: bigint;
  recipient: Address;
  deliverer: Address;
  version: number;
  envelopeHash: Hex;
  first: boolean;
}
export interface SharedEvent extends EventMeta {
  shareId: bigint;
  from: Address;
  to: Address;
  senderAccount: Address;
  envelopeHash: Hex;
  contentRoot: Hex;
}
export interface DelivererSetEvent extends EventMeta {
  seller: Address;
  deliverer: Address;
  allowed: boolean;
}

const meta = (l: MarketLog): EventMeta => ({ blockNumber: l.blockNumber, transactionHash: l.transactionHash });
const of = (logs: MarketLog[], name: string) => logs.filter((l) => l.eventName === name);

const toLinked = (l: MarketLog): AccountLinkedEvent => ({ ...meta(l), owner: addr(l.args.owner), account: addr(l.args.account), nativeTx: hex(l.args.nativeTx) });
const toListing = (l: MarketLog): ListingCreatedEvent => ({ ...meta(l), listingId: big(l.args.listingId), seller: addr(l.args.seller), price: big(l.args.price), metaHash: hex(l.args.metaHash) });
const toVersion = (l: MarketLog): VersionPublishedEvent => ({
  ...meta(l),
  listingId: big(l.args.listingId),
  version: num(l.args.version),
  contentRoot: hex(l.args.contentRoot),
  keyCommitment: hex(l.args.keyCommitment),
  metaHash: hex(l.args.metaHash),
});
const toPurchased = (l: MarketLog): PurchasedEvent => ({
  ...meta(l),
  purchaseId: big(l.args.purchaseId),
  listingId: big(l.args.listingId),
  buyer: addr(l.args.buyer),
  recipient: addr(l.args.recipient),
  seller: addr(l.args.seller),
  price: big(l.args.price),
  version: num(l.args.version),
});
const toDelivered = (l: MarketLog): DeliveredEvent => ({
  ...meta(l),
  purchaseId: big(l.args.purchaseId),
  recipient: addr(l.args.recipient),
  deliverer: addr(l.args.deliverer),
  version: num(l.args.version),
  envelopeHash: hex(l.args.envelopeHash),
  first: Boolean(l.args.first),
});
const toShared = (l: MarketLog): SharedEvent => ({
  ...meta(l),
  shareId: big(l.args.shareId),
  from: addr(l.args.from),
  to: addr(l.args.to),
  senderAccount: addr(l.args.senderAccount),
  envelopeHash: hex(l.args.envelopeHash),
  contentRoot: hex(l.args.contentRoot),
});
const toDelivererSet = (l: MarketLog): DelivererSetEvent => ({ ...meta(l), seller: addr(l.args.seller), deliverer: addr(l.args.deliverer), allowed: Boolean(l.args.allowed) });

type EvCfg = ReadCfg & Pick<FolioConfig, "deployBlock">;

/** Every listing ever created, oldest first. */
export async function listingEvents(cfg: EvCfg): Promise<ListingCreatedEvent[]> {
  return of(await marketLogs(cfg), "ListingCreated").map(toListing);
}

/** Listings created by a seller (owner address). */
export async function listingsBySeller(cfg: EvCfg, seller: string): Promise<ListingCreatedEvent[]> {
  return (await listingEvents(cfg)).filter((e) => sameAddress(e.seller, seller));
}

/** Published versions (of one listing, or all), oldest first. */
export async function versionEvents(cfg: EvCfg, listingId?: bigint | number): Promise<VersionPublishedEvent[]> {
  const all = of(await marketLogs(cfg), "VersionPublished").map(toVersion);
  return listingId === undefined ? all : all.filter((e) => e.listingId === BigInt(listingId));
}

export async function purchaseEvents(cfg: EvCfg): Promise<PurchasedEvent[]> {
  return of(await marketLogs(cfg), "Purchased").map(toPurchased);
}
export async function purchasesByBuyer(cfg: EvCfg, buyer: string): Promise<PurchasedEvent[]> {
  return (await purchaseEvents(cfg)).filter((e) => sameAddress(e.buyer, buyer));
}
export async function purchasesBySeller(cfg: EvCfg, seller: string): Promise<PurchasedEvent[]> {
  return (await purchaseEvents(cfg)).filter((e) => sameAddress(e.seller, seller));
}
export async function purchasesByListing(cfg: EvCfg, listingId: bigint | number): Promise<PurchasedEvent[]> {
  return (await purchaseEvents(cfg)).filter((e) => e.listingId === BigInt(listingId));
}

/** Delivered events, optionally filtered. */
export async function deliveries(cfg: EvCfg, filter: { purchaseId?: bigint | number; recipient?: string; deliverer?: string } = {}): Promise<DeliveredEvent[]> {
  return of(await marketLogs(cfg), "Delivered")
    .map(toDelivered)
    .filter(
      (e) =>
        (filter.purchaseId === undefined || e.purchaseId === BigInt(filter.purchaseId)) &&
        (!filter.recipient || sameAddress(e.recipient, filter.recipient)) &&
        (!filter.deliverer || sameAddress(e.deliverer, filter.deliverer)),
    );
}

/** Shares sent to an owner, oldest first. */
export async function sharesTo(cfg: EvCfg, owner: string): Promise<SharedEvent[]> {
  return of(await marketLogs(cfg), "Shared")
    .map(toShared)
    .filter((e) => sameAddress(e.to, owner));
}

/** Shares sent by an owner (one event per recipient), oldest first. */
export async function sharesFrom(cfg: EvCfg, owner: string): Promise<SharedEvent[]> {
  return of(await marketLogs(cfg), "Shared")
    .map(toShared)
    .filter((e) => sameAddress(e.from, owner));
}

export interface OwnedAccount extends AccountInfo {
  /** The owner's native transaction that linked it. */
  linkedTx: Hex;
  linkedBlock: bigint;
}

/** Every Folio key ever linked to an owner, with its current state (active or not), oldest first. */
export async function accountsOf(cfg: EvCfg, owner: string): Promise<OwnedAccount[]> {
  const linked = of(await marketLogs(cfg), "AccountLinked")
    .map(toLinked)
    .filter((e) => sameAddress(e.owner, owner));
  const seen = new Map<string, AccountLinkedEvent>();
  for (const e of linked) seen.set(e.account.toLowerCase(), e);
  const out = await Promise.all(
    [...seen.values()].map(async (e) => {
      const info = await accountInfo(cfg, e.account);
      return { ...info, linkedTx: e.nativeTx, linkedBlock: e.blockNumber };
    }),
  );
  return out.filter((a) => sameAddress(a.owner, owner)).sort((a, b) => (a.linkedBlock < b.linkedBlock ? -1 : a.linkedBlock > b.linkedBlock ? 1 : 0));
}

/** The owner's active Folio keys. */
export async function activeAccountsOf(cfg: EvCfg, owner: string): Promise<Address[]> {
  return (await accountsOf(cfg, owner)).filter((a) => a.active).map((a) => a.account);
}

/**
 * Deliverers a seller allowed (latest `DelivererSet` per deliverer), confirmed
 * by the contract's `isDeliverer` (which leaves out unlinked Folio keys).
 */
export async function deliverersOf(cfg: EvCfg, seller: string): Promise<Address[]> {
  const latest = new Map<string, DelivererSetEvent>();
  for (const e of of(await marketLogs(cfg), "DelivererSet").map(toDelivererSet)) if (sameAddress(e.seller, seller)) latest.set(e.deliverer.toLowerCase(), e);
  const allowed = [...latest.values()].filter((e) => e.allowed).map((e) => e.deliverer);
  const checked = await Promise.all(allowed.map(async (d) => ((await isDeliverer(cfg, seller, d)) ? d : null)));
  return checked.filter((d): d is Address => d !== null);
}

/** Sellers that allowed this deliverer (latest `DelivererSet` per seller). */
export async function sellersFor(cfg: EvCfg, deliverer: string): Promise<Address[]> {
  const latest = new Map<string, DelivererSetEvent>();
  for (const e of of(await marketLogs(cfg), "DelivererSet").map(toDelivererSet)) if (sameAddress(e.deliverer, deliverer)) latest.set(e.seller.toLowerCase(), e);
  return [...latest.values()].filter((e) => e.allowed).map((e) => e.seller);
}

/**
 * The Folio key that published a listing version (the sender of the
 * transaction that recorded it). Its storage namespace holds that version's
 * metadata, encrypted file and file keys.
 */
export async function versionPublisher(cfg: EvCfg, listingId: bigint | number, version: number): Promise<Address> {
  const id = BigInt(listingId);
  const logs = await marketLogs(cfg);
  let ev: { transactionHash: Hex } | undefined = of(logs, "VersionPublished")
    .map(toVersion)
    .find((e) => e.listingId === id && e.version === version);
  if (!ev && version === 1) ev = of(logs, "ListingCreated").map(toListing).find((e) => e.listingId === id);
  if (!ev) throw new FolioError("NOT_FOUND", `Version ${version} of listing ${id} is not on chain.`);
  const tx = await publicClient(cfg).getTransaction({ hash: ev.transactionHash });
  return getAddress(tx.from);
}
