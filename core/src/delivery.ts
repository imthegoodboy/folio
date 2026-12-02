/**
 * Delivery (SPEC section 5), used by the bot and by the seller's browser.
 *
 * For every purchase of a seller this deliverer may deliver for:
 * - `Paid` within its delivery window: first delivery to the buyer's Folio key;
 * - delivered (or resolved with buyerBps < 10000): redelivery to every active
 *   Folio key of the buyer that does not have the listing's latest version
 *   (a new device, or a new version).
 *
 * A delivery reads the recipient's card from storage, checks it against the
 * chain, opens the file key sealed to the deliverer, checks it against the
 * listing's keyCommitment, seals the licence, uploads it and calls `deliver`.
 * Running it again does nothing new (a stored licence is reused).
 */
import type { Address, Hex } from "viem";
import { lower, sameAddress } from "./address.ts";
import { recipientFor } from "./cards.ts";
import type { FolioConfig } from "./config.ts";
import { keyMatchesCommitment, type EpochKey } from "./crypto/file.ts";
import { envelopeHash, sealLicense } from "./crypto/keys.ts";
import { FolioError, explain, isFolioError } from "./errors.ts";
import { chainTime } from "./evm.ts";
import type { FolioKey } from "./folioKey.ts";
import {
  accountInfo,
  activeAccountsOf,
  deliver,
  deliveries,
  getListing,
  getPurchase,
  getVersion,
  isDeliverer,
  latestAccount,
  purchaseEvents,
  sellersFor,
  versionPublisher,
  type Listing,
  type ListingVersion,
  type Purchase,
} from "./market.ts";
import { readMeta, type ListingMeta } from "./meta.ts";
import { openGrantedFileKey } from "./publish.ts";
import { paths, read, uploadOnce } from "./storage.ts";

export interface DeliveryContext {
  cfg: FolioConfig;
  /** The Folio key delivering (the seller's own key or an allowed bot). */
  deliverer: FolioKey;
  /** Limit to these sellers (owner addresses). Default: the deliverer's own owner and every seller that allowed it. */
  sellers?: readonly string[];
  /** Progress lines (never contain secrets). */
  log?: (line: string) => void;
}

export interface DeliveryDone {
  purchaseId: bigint;
  recipient: Address;
  version: number;
  kind: "first" | "redelivery";
  hash: Hex;
  envelopeHash: Hex;
  /** True when a licence stored by an earlier attempt was reused. */
  reusedLicense: boolean;
}

export interface DeliveryReport {
  delivered: DeliveryDone[];
  /** Nothing to do, or nothing this deliverer can do (with the reason). */
  skipped: { purchaseId: bigint; recipient?: Address; reason: string }[];
  failed: { purchaseId: bigint; recipient?: Address; code?: string; error: string }[];
  /** Purchases looked at. */
  checked: number;
}

const emptyReport = (): DeliveryReport => ({ delivered: [], skipped: [], failed: [], checked: 0 });
function merge(into: DeliveryReport, r: DeliveryReport) {
  into.delivered.push(...r.delivered);
  into.skipped.push(...r.skipped);
  into.failed.push(...r.failed);
  into.checked += r.checked;
}

/** Per-run caches (versions, publishers, metadata, opened file keys). */
interface RunCache {
  versions: Map<string, Promise<ListingVersion | null>>;
  publishers: Map<string, Promise<Address>>;
  metas: Map<string, Promise<ListingMeta | null>>;
  fileKeys: Map<string, Promise<EpochKey | null>>;
  buyers: Map<string, Promise<Address[]>>;
}
const newCache = (): RunCache => ({ versions: new Map(), publishers: new Map(), metas: new Map(), fileKeys: new Map(), buyers: new Map() });

function memo<T>(m: Map<string, Promise<T>>, k: string, f: () => Promise<T>): Promise<T> {
  let p = m.get(k);
  if (!p) {
    p = f();
    p.catch(() => m.delete(k));
    m.set(k, p);
  }
  return p;
}

class Skip extends Error {}

async function deliverTo(ctx: DeliveryContext, cache: RunCache, p: Purchase, recipient: Address, version: number, kind: DeliveryDone["kind"]): Promise<DeliveryDone> {
  const { cfg, deliverer: me } = ctx;
  const vk = `${p.listingId}:${version}`;
  const ver = await memo(cache.versions, vk, () => getVersion(cfg, p.listingId, version));
  if (!ver) throw new FolioError("NOT_FOUND", `Version ${version} of listing ${p.listingId} is not on chain.`);
  const publisher = await memo(cache.publishers, vk, () => versionPublisher(cfg, p.listingId, version));
  const meta = await memo(cache.metas, `${publisher}:${ver.metaHash}`, () => readMeta(cfg, publisher, ver.metaHash));
  if (!meta) throw new FolioError("NOT_FOUND", `The metadata of listing ${p.listingId} version ${version} is not in storage.`);
  const fileKey = await memo(cache.fileKeys, vk, () => openGrantedFileKey(cfg, me, { storageAccount: publisher, fileId: meta.fileId, version }));
  if (!fileKey) throw new Skip(`No file key for listing ${p.listingId} version ${version} is sealed to this deliverer; the seller has to grant it (grantFileKey).`);
  if (!keyMatchesCommitment(meta.fileId, version, fileKey, ver.keyCommitment)) {
    throw new FolioError("KEY_COMMITMENT_MISMATCH", `The file key sealed to this deliverer does not match listing ${p.listingId} version ${version}'s key commitment.`);
  }

  const path = paths.license(p.id, recipient, version);
  let envelope = await read(cfg, me.evm, path);
  const reusedLicense = !!envelope;
  if (!envelope) {
    let recipientKeys;
    try {
      recipientKeys = await recipientFor(cfg, recipient);
    } catch (e) {
      if (isFolioError(e) && ["CARD_MISSING", "KEM_KEY_MISSING", "PQC_KEY_MISSING", "CARD_INVALID"].includes(e.code)) throw new Skip(explain(e));
      throw e;
    }
    envelope = sealLicense({ chainId: cfg.chainId, market: cfg.market, purchaseId: p.id, listingId: p.listingId, version, recipient, recipientKeys, fileKey });
    const up = await uploadOnce(cfg, me, path, envelope);
    if (up.existed) {
      const stored = await read(cfg, me.evm, path);
      if (!stored) throw new FolioError("STORAGE", `The licence at ${path} exists but cannot be read back.`);
      envelope = stored;
    }
  }
  const eh = envelopeHash(envelope);
  ctx.log?.(`purchase ${p.id}: delivering version ${version} to ${recipient} (${kind})`);
  const tx = await deliver(cfg, me, { purchaseId: p.id, recipient, version, envelopeHash: eh });
  ctx.log?.(`purchase ${p.id}: delivered in ${tx.hash}`);
  return { purchaseId: p.id, recipient, version, kind, hash: tx.hash, envelopeHash: eh, reusedLicense };
}

async function attempt(report: DeliveryReport, p: Purchase, recipient: Address, run: () => Promise<DeliveryDone>) {
  try {
    report.delivered.push(await run());
  } catch (e) {
    if (e instanceof Skip) report.skipped.push({ purchaseId: p.id, recipient, reason: e.message });
    else report.failed.push({ purchaseId: p.id, recipient, code: isFolioError(e) ? e.code : undefined, error: explain(e) });
  }
}

async function redeliveries(ctx: DeliveryContext, cache: RunCache, p: Purchase, listing: Listing, report: DeliveryReport) {
  const active = await memo(cache.buyers, lower(p.buyer), () => activeAccountsOf(ctx.cfg, p.buyer));
  const dels = await deliveries(ctx.cfg, { purchaseId: p.id });
  let any = false;
  for (const a of active) {
    const onChain = dels.filter((d) => sameAddress(d.recipient, a)).reduce((m, d) => Math.max(m, d.version), 0);
    const thisRun = report.delivered.filter((d) => d.purchaseId === p.id && sameAddress(d.recipient, a)).reduce((m, d) => Math.max(m, d.version), 0);
    if (Math.max(onChain, thisRun) >= listing.version) continue;
    any = true;
    await attempt(report, p, a, () => deliverTo(ctx, cache, p, a, listing.version, "redelivery"));
  }
  if (!any && !report.delivered.some((d) => d.purchaseId === p.id)) report.skipped.push({ purchaseId: p.id, reason: "Every active Folio key of the buyer has the latest version." });
}

async function deliverOneWith(ctx: DeliveryContext, cache: RunCache, purchaseId: bigint): Promise<DeliveryReport> {
  const { cfg, deliverer: me } = ctx;
  const report = emptyReport();
  report.checked = 1;
  try {
    const p = await getPurchase(cfg, purchaseId);
    if (!p) {
      report.skipped.push({ purchaseId, reason: `There is no purchase ${purchaseId}.` });
      return report;
    }
    if (!(await isDeliverer(cfg, p.seller, me.evm))) {
      report.skipped.push({ purchaseId, reason: "This Folio key may not deliver for this purchase's seller." });
      return report;
    }
    const listing = await getListing(cfg, p.listingId);
    if (!listing) throw new FolioError("NOT_FOUND", `Listing ${p.listingId} of purchase ${purchaseId} is not on chain.`);

    if (p.status === "Paid") {
      const now = await chainTime(cfg);
      if (now > p.paidAt + listing.deliveryWindow) {
        report.skipped.push({ purchaseId, reason: "The delivery window has passed; the buyer can get a refund." });
        return report;
      }
      let recipient: Address | null = null;
      const r = await accountInfo(cfg, p.recipient);
      if (r.active && sameAddress(r.owner, p.buyer)) recipient = p.recipient;
      else recipient = await latestAccount(cfg, p.buyer);
      if (!recipient) {
        report.skipped.push({ purchaseId, reason: "The buyer has no active Folio key to deliver to." });
        return report;
      }
      const target = recipient;
      await attempt(report, p, target, () => deliverTo(ctx, cache, p, target, listing.version, "first"));
      if (!report.delivered.length) return report;
      const after = await getPurchase(cfg, purchaseId);
      if (after) await redeliveries(ctx, cache, after, listing, report);
      return report;
    }
    if (p.status === "Delivered" || p.status === "Disputed" || p.status === "Released" || (p.status === "Resolved" && p.buyerBps < 10_000)) {
      await redeliveries(ctx, cache, p, listing, report);
      return report;
    }
    report.skipped.push({ purchaseId, reason: `The purchase is ${p.status.toLowerCase()}; there is nothing to deliver.` });
  } catch (e) {
    report.failed.push({ purchaseId, code: isFolioError(e) ? e.code : undefined, error: explain(e) });
  }
  return report;
}

/** Deliver (or redeliver) one purchase. Idempotent. */
export async function deliverOne(ctx: DeliveryContext, purchaseId: bigint | number): Promise<DeliveryReport> {
  return deliverOneWith(ctx, newCache(), BigInt(purchaseId));
}

/** The sellers this deliverer works for: its own owner (when linked) and every seller that allowed it. */
export async function deliveringFor(ctx: Pick<DeliveryContext, "cfg" | "deliverer" | "sellers">): Promise<Address[]> {
  const { cfg, deliverer } = ctx;
  let candidates: string[];
  if (ctx.sellers) candidates = [...ctx.sellers];
  else {
    const [info, allowedBy] = await Promise.all([accountInfo(cfg, deliverer.evm), sellersFor(cfg, deliverer.evm)]);
    candidates = [...(info.active ? [info.owner] : []), ...allowedBy];
  }
  const unique = [...new Map(candidates.map((c) => [lower(c), c])).keys()];
  const ok = await Promise.all(unique.map(async (s) => ((await isDeliverer(cfg, s, deliverer.evm)) ? (s as Address) : null)));
  return ok.filter((s): s is Address => s !== null);
}

/** Deliver every pending purchase and redelivery for the sellers this deliverer works for. Idempotent. */
export async function deliverPending(ctx: DeliveryContext): Promise<DeliveryReport> {
  const sellers = await deliveringFor(ctx);
  const report = emptyReport();
  if (!sellers.length) {
    ctx.log?.("this Folio key delivers for no seller (not linked, and no seller allowed it)");
    return report;
  }
  const cache = newCache();
  const purchases = (await purchaseEvents(ctx.cfg)).filter((e) => sellers.some((s) => sameAddress(s, e.seller)));
  ctx.log?.(`${purchases.length} purchase(s) of ${sellers.length} seller(s) to check`);
  for (const e of purchases) merge(report, await deliverOneWith(ctx, cache, e.purchaseId));
  return report;
}
