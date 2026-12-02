/**
 * useMarket.ts - TanStack Query hooks that read FolioMarket and storage,
 * returning view models the pages render.
 *
 * Every hook calls @folio/core functions against the live testnet. No mock
 * data. Hooks return { status: "loading" | "error" | "ready", data?, error? }
 * via fromQuery so pages can pass them directly to view components.
 */
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import {
  type FolioConfig,
  getListing,
  getVersion,
  getPurchase,
  stats,
  counts,
  listingsBySeller,
  purchasesByBuyer,
  purchasesBySeller,
  purchasesByListing,
  sharesTo,
  sharesFrom,
  accountsOf,
  deliverersOf,
  credit,
  activePurchase as _activePurchase,
  marketLogs,
  balance,
  pqcStatus,
  kemStatus,
  windowStatus,
  withdraw,
  release,
  refund,
  cancelPurchase,
  confirm as confirmPurchase,
  dispute,
  resolve as resolveDispute,
  setDeliverer,
  deliverPending,
  readMeta,
  blobUrl,
  paths,
  sameAddress,
  lower,
  type FolioKey,
} from "@folio/core";
import { fromQuery } from "../lib/remote";
import { MARKET_ADDRESS, MARKET_DEPLOY_BLOCK, BLOB_BASE } from "../lib/config";
import type {
  ListingSummary,
  ListingDetail,
  PurchaseSummary,
  ShareSummary,
  FolioKeySummary,
  DelivererSummary,
  StorageObject,
  DisputeSummary,
} from "../types";

/** Build a FolioConfig from the web app's env. */
export function buildCfg(): FolioConfig {
  return {
    rest: "https://api-testnet.qore.host",
    rpc: "https://rpc-testnet.qore.host",
    evmRpc: "https://evm-testnet.qore.host",
    chainId: "qorechain-diana",
    evmChainId: 9800,
    explorer: "https://explore.qore.network",
    market: (MARKET_ADDRESS ?? "0x0000000000000000000000000000000000000000") as `0x${string}`,
    deployBlock: MARKET_DEPLOY_BLOCK ?? 11153811n,
    blobBase: BLOB_BASE ?? "",
    apiBase: "",
  };
}

function qk(...parts: (string | number | bigint | boolean | null | undefined)[]) {
  return parts.map((p) => String(p ?? "null"));
}

/** How long listing data can sit in the cache (listings don't change often). */
const STALE_LISTING = 30_000;
const STALE_SHORT = 8_000;

// ── types mapping ────────────────────────────────────────────────────────────

function statusKey(raw: string): import("../types").PurchaseStatusKey {
  const map: Record<string, import("../types").PurchaseStatusKey> = {
    None: "awaiting",
    Paid: "awaiting",
    Delivered: "delivered",
    Disputed: "disputed",
    Released: "released",
    Refunded: "refunded",
    Resolved: "resolved",
  };
  return map[raw] ?? "awaiting";
}

async function fetchListingSummary(cfg: FolioConfig, id: string): Promise<ListingSummary | null> {
  const listing = await getListing(cfg, BigInt(id));
  if (!listing) return null;
  // metaHash is on the latest version, not on the listing itself
  const ver = await getVersion(cfg, BigInt(id), listing.version).catch(() => null);
  const metaHash = ver?.metaHash;
  const meta = metaHash ? await readMeta(cfg, listing.seller, metaHash).catch(() => null) : null;
  const previewUrl =
    meta?.preview && BLOB_BASE
      ? blobUrl(cfg, listing.seller, paths.preview(meta.preview.sha3, meta.preview.type.split("/")[1] ?? "jpg"))
      : undefined;
  return {
    id,
    title: meta?.title ?? `Listing #${id}`,
    fileType: meta?.fileType ?? "application/octet-stream",
    fileName: meta?.fileName,
    fileSize: meta?.fileSize ?? 0,
    priceWei: listing.price,
    seller: listing.seller,
    sold: listing.sold,
    supply: listing.supply,
    previewUrl,
    category: meta?.category,
    pages: meta?.pages,
    active: listing.active,
  };
}

async function fetchListingDetail(cfg: FolioConfig, id: string): Promise<ListingDetail | null> {
  const listing = await getListing(cfg, BigInt(id));
  if (!listing) return null;
  const ver = await getVersion(cfg, BigInt(id), listing.version).catch(() => null);
  const metaHash = ver?.metaHash;
  const meta = metaHash ? await readMeta(cfg, listing.seller, metaHash).catch(() => null) : null;
  const previewUrl =
    meta?.preview && BLOB_BASE
      ? blobUrl(cfg, listing.seller, paths.preview(meta.preview.sha3, meta.preview.type.split("/")[1] ?? "jpg"))
      : undefined;
  return {
    id,
    title: meta?.title ?? `Listing #${id}`,
    fileType: meta?.fileType ?? "application/octet-stream",
    fileName: meta?.fileName,
    fileSize: meta?.fileSize ?? 0,
    priceWei: listing.price,
    seller: listing.seller,
    sold: listing.sold,
    supply: listing.supply,
    previewUrl,
    category: meta?.category,
    pages: meta?.pages,
    active: listing.active,
    description: meta?.description ?? "",
    tags: meta?.tags ?? [],
    version: listing.version,
    deliveryWindow: listing.deliveryWindow,
    disputeWindow: listing.disputeWindow,
    arbiter: listing.arbiter === "0x0000000000000000000000000000000000000000" ? null : listing.arbiter,
    contentRoot: ver?.contentRoot ?? "0x" + "0".repeat(64),
    keyCommitment: ver?.keyCommitment ?? "0x" + "0".repeat(64),
    metaHash: metaHash ?? "0x" + "0".repeat(64),
    createdAt: listing.createdAt,
    hasFingerprint: Boolean(meta?.fingerprint),
    botUrl: meta?.botUrl,
  };
}

async function fetchPurchaseSummary(cfg: FolioConfig, id: string): Promise<PurchaseSummary | null> {
  const p = await getPurchase(cfg, BigInt(id));
  if (!p) return null;
  const listing = await getListing(cfg, p.listingId).catch(() => null);
  const ver = listing ? await getVersion(cfg, p.listingId, listing.version).catch(() => null) : null;
  const metaHash = ver?.metaHash;
  const metaData = metaHash ? await readMeta(cfg, p.seller, metaHash).catch(() => null) : null;
  return {
    id,
    listingId: String(p.listingId),
    title: metaData?.title ?? `Listing #${p.listingId}`,
    fileType: metaData?.fileType ?? "application/octet-stream",
    fileName: metaData?.fileName,
    fileSize: metaData?.fileSize ?? 0,
    priceWei: p.price,
    buyer: p.buyer,
    seller: p.seller,
    recipient: p.recipient,
    status: statusKey(p.status),
    version: p.version,
    paidAt: p.paidAt,
    deliveredAt: p.deliveredAt || undefined,
    deliverBy: p.paidAt + (listing?.deliveryWindow ?? 86400),
    disputeUntil: p.deliveredAt ? p.deliveredAt + (listing?.disputeWindow ?? 0) : undefined,
    buyerBps: p.buyerBps,
  };
}

// ── chain stats ──────────────────────────────────────────────────────────────

export function useChainStats() {
  const cfg = buildCfg();
  const q = useQuery({
    queryKey: qk("stats"),
    queryFn: () => stats(cfg),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

export function useChainCounts() {
  const cfg = buildCfg();
  return useQuery({ queryKey: qk("counts"), queryFn: () => counts(cfg), staleTime: STALE_SHORT });
}

// ── listings ─────────────────────────────────────────────────────────────────

/** All active listings, newest first. */
export function useListings() {
  const cfg = buildCfg();
  const q = useQuery<ListingSummary[]>({
    queryKey: qk("listings"),
    queryFn: async () => {
      const c = await counts(cfg);
      const total = Number(c.listings);
      const all = await Promise.all(
        Array.from({ length: total }, (_, i) =>
          fetchListingSummary(cfg, String(total - i)).catch(() => null),
        ),
      );
      return all.filter((l): l is ListingSummary => l !== null && (l.active !== false));
    },
    staleTime: STALE_LISTING,
  });
  return fromQuery(q);
}

export function useListing(id: string | undefined) {
  const cfg = buildCfg();
  const q = useQuery<ListingDetail | null>({
    queryKey: qk("listing", id),
    queryFn: () => fetchListingDetail(cfg, id!),
    enabled: Boolean(id),
    staleTime: STALE_LISTING,
  });
  return fromQuery(q);
}

export function useSellerListings(owner: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<ListingSummary[]>({
    queryKey: qk("listings-by-seller", owner),
    queryFn: async () => {
      const events = await listingsBySeller(cfg, owner!);
      const details = await Promise.all(events.map((e) => fetchListingSummary(cfg, String(e.listingId)).catch(() => null)));
      return details.filter((l): l is ListingSummary => l !== null);
    },
    enabled: Boolean(owner),
    staleTime: STALE_LISTING,
  });
  return fromQuery(q);
}

// ── purchases ────────────────────────────────────────────────────────────────

export function useBuyerPurchases(buyer: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<PurchaseSummary[]>({
    queryKey: qk("purchases-buyer", buyer),
    queryFn: async () => {
      const evs = await purchasesByBuyer(cfg, buyer!);
      const all = await Promise.all(evs.map((e) => fetchPurchaseSummary(cfg, String(e.purchaseId)).catch(() => null)));
      return all.filter((p): p is PurchaseSummary => p !== null).reverse();
    },
    enabled: Boolean(buyer),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

export function useSellerSales(seller: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<PurchaseSummary[]>({
    queryKey: qk("purchases-seller", seller),
    queryFn: async () => {
      const evs = await purchasesBySeller(cfg, seller!);
      const all = await Promise.all(evs.map((e) => fetchPurchaseSummary(cfg, String(e.purchaseId)).catch(() => null)));
      return all.filter((p): p is PurchaseSummary => p !== null).reverse();
    },
    enabled: Boolean(seller),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

export function usePurchase(purchaseId: string | undefined) {
  const cfg = buildCfg();
  const q = useQuery<PurchaseSummary | null>({
    queryKey: qk("purchase", purchaseId),
    queryFn: () => fetchPurchaseSummary(cfg, purchaseId!),
    enabled: Boolean(purchaseId),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

export function useListingPurchases(listingId: string | undefined) {
  const cfg = buildCfg();
  const q = useQuery<PurchaseSummary[]>({
    queryKey: qk("purchases-listing", listingId),
    queryFn: async () => {
      const evs = await purchasesByListing(cfg, BigInt(listingId!));
      const all = await Promise.all(evs.map((e) => fetchPurchaseSummary(cfg, String(e.purchaseId)).catch(() => null)));
      return all.filter((p): p is PurchaseSummary => p !== null).reverse();
    },
    enabled: Boolean(listingId),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

// ── seller credit & totals ────────────────────────────────────────────────────

export function useSellerCredit(owner: string | null | undefined) {
  const cfg = buildCfg();
  return useQuery({
    queryKey: qk("credit", owner),
    queryFn: () => credit(cfg, owner!),
    enabled: Boolean(owner),
    staleTime: STALE_SHORT,
  });
}

export function useSellerTotals(owner: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery({
    queryKey: qk("seller-totals", owner),
    queryFn: async () => {
      const [creditWei, salesEvs] = await Promise.all([credit(cfg, owner!), purchasesBySeller(cfg, owner!)]);
      const sales = await Promise.all(salesEvs.map((e) => getPurchase(cfg, BigInt(e.purchaseId)).catch(() => null)));
      const valid = sales.filter(Boolean);
      return {
        creditWei,
        sales: valid.length,
        awaitingDelivery: valid.filter((p) => p!.status === "Paid").length,
      };
    },
    enabled: Boolean(owner),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

// ── deliverers ────────────────────────────────────────────────────────────────

export function useDeliverers(seller: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<DelivererSummary[]>({
    queryKey: qk("deliverers", seller),
    queryFn: async () => {
      const addrs = await deliverersOf(cfg, seller!);
      return addrs.map((addr) => ({
        address: addr,
        kind: "bot" as const,
        allowed: true,
      }));
    },
    enabled: Boolean(seller),
    staleTime: STALE_LISTING,
  });
  return fromQuery(q);
}

// ── Folio keys ───────────────────────────────────────────────────────────────

export function useFolioKeys(owner: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<FolioKeySummary[]>({
    queryKey: qk("folio-keys", owner),
    queryFn: async () => {
      const accs = await accountsOf(cfg, owner!);
      const details = await Promise.all(
        accs.map(async (a): Promise<FolioKeySummary> => {
          const [bal, pqc, kem, win] = await Promise.allSettled([
            balance(cfg, a.account),
            pqcStatus(cfg, a.account),
            kemStatus(cfg, a.account),
            windowStatus(cfg, { address: a.account }),
          ]);
          return {
            address: a.account,
            linkedAt: a.linkedAt,
            active: a.active,
            balanceUqor: bal.status === "fulfilled" ? bal.value : undefined,
            pqcRegistered: pqc.status === "fulfilled" ? pqc.value.registered : undefined,
            kemRegistered: kem.status === "fulfilled" ? kem.value.registered : undefined,
            windowOpen: win.status === "fulfilled" ? (win.value.found && win.value.live) : undefined,
          };
        }),
      );
      return details;
    },
    enabled: Boolean(owner),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

// ── shares (inbox / sent) ─────────────────────────────────────────────────────

export function useSharesTo(owner: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<ShareSummary[]>({
    queryKey: qk("shares-to", owner),
    queryFn: async () => {
      const evs = await sharesTo(cfg, owner!);
      return evs.map((e) => ({
        id: String(e.shareId),
        from: e.from,
        senderAccount: e.senderAccount,
        contentRoot: e.contentRoot,
        envelopeHash: e.envelopeHash,
        at: e.blockNumber ? Number(e.blockNumber) : undefined,
        txHash: e.transactionHash,
      }));
    },
    enabled: Boolean(owner),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

export function useSharesFrom(owner: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<ShareSummary[]>({
    queryKey: qk("shares-from", owner),
    queryFn: async () => {
      const evs = await sharesFrom(cfg, owner!);
      return evs.map((e) => ({
        id: String(e.shareId),
        from: e.from,
        senderAccount: e.senderAccount,
        contentRoot: e.contentRoot,
        envelopeHash: e.envelopeHash,
        at: e.blockNumber ? Number(e.blockNumber) : undefined,
        txHash: e.transactionHash,
      }));
    },
    enabled: Boolean(owner),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

// ── arbiter disputes ──────────────────────────────────────────────────────────

export function useArbiterDisputes(arbiter: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<DisputeSummary[]>({
    queryKey: qk("arbiter-disputes", arbiter),
    queryFn: async () => {
      if (!arbiter) return [];
      // Use chain events to find Disputed events where the listing's arbiter matches
      const logs = await marketLogs(cfg);
      const disputedEvents = logs.filter((l) => l.eventName === "Disputed");
      const all = await Promise.all(
        disputedEvents.map(async (l): Promise<DisputeSummary | null> => {
          const args = l.args as Record<string, unknown>;
          const pid = args.purchaseId as bigint | undefined;
          if (!pid) return null;
          const p = await getPurchase(cfg, pid).catch(() => null);
          if (!p) return null;
          const listing = await getListing(cfg, p.listingId).catch(() => null);
          if (!listing || !sameAddress(listing.arbiter, arbiter)) return null;
          const summary = await fetchPurchaseSummary(cfg, String(pid)).catch(() => null);
          if (!summary) return null;
          return { ...summary, reasonHash: (args.reasonHash as string) ?? "0x" + "0".repeat(64) };
        }),
      );
      return all.filter((d): d is DisputeSummary => d !== null);
    },
    enabled: Boolean(arbiter),
    staleTime: STALE_SHORT,
  });
  return fromQuery(q);
}

// ── storage objects (Inspect page) ───────────────────────────────────────────

export function useStorageObjects(account: string | null | undefined) {
  const cfg = buildCfg();
  const q = useQuery<StorageObject[]>({
    queryKey: qk("storage-objects", account),
    queryFn: async () => {
      if (!BLOB_BASE || !account) return [];
      const accs = await accountsOf(cfg, account).catch(() => [] as Array<{ account: string; active: boolean; owner: string; linkedAt: number }>);
      const objects: StorageObject[] = [];
      for (const a of accs) {
        const addr = lower(a.account);
        const cardPath = `${addr}/card.json`;
        const cardUrl = `${BLOB_BASE}/${cardPath}`;
        const cardRes = await fetch(cardUrl, { method: "HEAD" }).catch(() => null);
        if (cardRes?.ok) {
          objects.push({ path: cardPath, size: Number(cardRes.headers.get("content-length") ?? 0), kind: "card", visibility: "public", url: cardUrl });
        }
        const events = await listingsBySeller(cfg, account).catch(() => []);
        for (const ev of events) {
          const listing = await getListing(cfg, ev.listingId).catch(() => null);
          if (!listing) continue;
          const ver = await getVersion(cfg, ev.listingId, listing.version).catch(() => null);
          if (ver?.metaHash) {
            const metaPath = paths.meta(ver.metaHash);
            objects.push({ path: `${addr}/${metaPath}`, size: 0, kind: "metadata", visibility: "public", url: `${BLOB_BASE}/${addr}/${metaPath}`, hash: ver.metaHash, verified: true });
          }
        }
      }
      return objects;
    },
    enabled: Boolean(account),
    staleTime: 60_000,
  });
  return fromQuery(q);
}

// ── mutations ─────────────────────────────────────────────────────────────────

export function useWithdraw(key: FolioKey | null, owner: string | null | undefined) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: () => withdraw(cfg, key!, owner!),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk("credit", owner) }),
  });
}

export function useRelease(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: (purchaseId: string) => release(cfg, key!, BigInt(purchaseId)),
    onSuccess: (_, purchaseId) => void qc.invalidateQueries({ queryKey: qk("purchase", purchaseId) }),
  });
}

export function useRefund(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: (purchaseId: string) => refund(cfg, key!, BigInt(purchaseId)),
    onSuccess: (_, purchaseId) => void qc.invalidateQueries({ queryKey: qk("purchase", purchaseId) }),
  });
}

export function useCancelPurchase(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: (purchaseId: string) => cancelPurchase(cfg, key!, BigInt(purchaseId)),
    onSuccess: (_, purchaseId) => void qc.invalidateQueries({ queryKey: qk("purchase", purchaseId) }),
  });
}

export function useConfirmPurchase(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: (purchaseId: string) => confirmPurchase(cfg, key!, BigInt(purchaseId)),
    onSuccess: (_, purchaseId) => void qc.invalidateQueries({ queryKey: qk("purchase", purchaseId) }),
  });
}

export function useDisputePurchase(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: async ({ purchaseId, reasonText }: { purchaseId: string; reasonText: string }) => {
      const { reasonHash } = await import("@folio/core");
      return dispute(cfg, key!, BigInt(purchaseId), reasonHash(reasonText));
    },
    onSuccess: (_, { purchaseId }) => void qc.invalidateQueries({ queryKey: qk("purchase", purchaseId) }),
  });
}

export function useDeliverNow(key: FolioKey | null, seller: string | null | undefined) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: () => deliverPending({ cfg, deliverer: key!, sellers: seller ? [seller as `0x${string}`] : undefined }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk("purchases-seller", seller) }),
  });
}

export function useSetDeliverer(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: ({ delivererAddr, allowed }: { delivererAddr: string; allowed: boolean }) =>
      setDeliverer(cfg, key!, delivererAddr as `0x${string}`, allowed),
    onSuccess: () => void qc.invalidateQueries(),
  });
}

export function useResolveDispute(key: FolioKey | null) {
  const qc = useQueryClient();
  const cfg = buildCfg();
  return useMutation({
    mutationFn: ({ purchaseId, buyerBps }: { purchaseId: string; buyerBps: number }) =>
      resolveDispute(cfg, key!, BigInt(purchaseId), buyerBps),
    onSuccess: (_, { purchaseId }) => void qc.invalidateQueries({ queryKey: qk("purchase", purchaseId) }),
  });
}
