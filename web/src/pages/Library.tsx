import { useState, type ReactNode } from "react";
import { useWallet } from "../state/wallet";
import { useBuyerPurchases } from "../hooks/useMarket";
import { ButtonLink } from "../components/Button";
import { MarketRequired } from "../components/market/MarketRequired";
import { PurchaseList } from "../components/market/PurchaseList";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { Tabs } from "../components/Tabs";
import { ConnectGate } from "../components/WalletButton";
import { loading as _loading, type Remote } from "../lib/remote";
import type { PurchaseSummary } from "../types";

type Filter = "all" | "waiting" | "ready" | "closed";

const IN: Record<Filter, (p: PurchaseSummary) => boolean> = {
  all: () => true,
  waiting: (p) => p.status === "awaiting" || p.status === "paid",
  ready: (p) => p.status === "delivered" || p.status === "released" || p.status === "disputed" || p.status === "resolved",
  closed: (p) => p.status === "refunded",
};

export interface LibraryViewProps {
  purchases: Remote<PurchaseSummary[]>;
  /** Open / Confirm / Dispute / Refund buttons per purchase. */
  renderActions?: (p: PurchaseSummary) => ReactNode;
}

export function LibraryView({ purchases, renderActions }: LibraryViewProps) {
  const [tab, setTab] = useState<Filter>("all");
  const list = (f: Filter): Remote<PurchaseSummary[]> => (purchases.status === "ready" ? { status: "ready", data: purchases.data.filter(IN[f]) } : purchases);
  const count = (f: Filter) => (purchases.status === "ready" ? purchases.data.filter(IN[f]).length : undefined);
  const panel = (f: Filter, emptyTitle: string, emptyText: string) => (
    <PurchaseList
      state={list(f)}
      viewer="buyer"
      renderActions={renderActions}
      label="Your purchases"
      emptyTitle={emptyTitle}
      emptyText={emptyText}
      emptyActions={
        f === "all" ? (
          <ButtonLink to="/explore" iconAfter="arrowRight">
            Explore files
          </ButtonLink>
        ) : undefined
      }
    />
  );
  return (
    <Tabs
      label="Purchases"
      value={tab}
      onChange={(id) => setTab(id as Filter)}
      items={[
        { id: "all", label: "All", count: count("all"), content: panel("all", "You have not bought anything yet", "Files you buy appear here, ready to open in this browser.") },
        { id: "ready", label: "Ready to open", count: count("ready"), content: panel("ready", "Nothing delivered yet", "Once a seller delivers, the file can be opened here.") },
        { id: "waiting", label: "Awaiting delivery", count: count("waiting"), content: panel("waiting", "Nothing waiting", "Purchases waiting for the seller to deliver the key show here.") },
        { id: "closed", label: "Refunded", count: count("closed"), content: panel("closed", "No refunds", "Refunded purchases show here.") },
      ]}
    />
  );
}

export default function Library() {
  usePageTitle("Library");
  const { owner } = useWallet();
  const purchases = useBuyerPurchases(owner?.address ?? null);
  return (
    <div className="container page">
      <PageHeader title="Library" description="Files you bought. They are decrypted in this browser with your Folio key, and checked against the chain before they open." />
      <ConnectGate reason="Your library lists the purchases made by your QoreX account.">
        <MarketRequired what="your purchases">
          <LibraryView purchases={purchases} />
        </MarketRequired>
      </ConnectGate>
    </div>
  );
}
