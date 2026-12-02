import { useState, type ReactNode } from "react";
import { Button, ButtonLink } from "../components/Button";
import { Card } from "../components/Card";
import { ListingGrid } from "../components/market/ListingGrid";
import { DelivererList } from "../components/market/Deliverers";
import { MarketRequired } from "../components/market/MarketRequired";
import { PurchaseList } from "../components/market/PurchaseList";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { PriceTag } from "../components/PriceTag";
import { Skeleton } from "../components/Skeleton";
import { Tabs } from "../components/Tabs";
import { ConnectGate } from "../components/WalletButton";
import { Callout } from "../components/Callout";
import { type Remote } from "../lib/remote";
import type { DelivererSummary, ListingSummary, PurchaseSummary } from "../types";

export interface SellerTotals {
  /** Credit waiting in FolioMarket for this owner (wei). */
  creditWei: bigint;
  /** Purchases of the seller's listings not refunded. */
  sales: number;
  /** Purchases paid and not yet delivered. */
  awaitingDelivery: number;
}

export interface DashboardViewProps {
  totals: Remote<SellerTotals>;
  sales: Remote<PurchaseSummary[]>;
  listings: Remote<ListingSummary[]>;
  deliverers: Remote<DelivererSummary[]>;
  /** Pay the credit out to the owner account. */
  onWithdraw?: () => void;
  withdrawing?: boolean;
  /** Deliver every pending purchase from this browser now. */
  onDeliverNow?: () => void;
  delivering?: boolean;
  renderSaleActions?: (p: PurchaseSummary) => ReactNode;
  renderDelivererActions?: (d: DelivererSummary) => ReactNode;
  error?: string | null;
}

function Tile({ label, value, foot }: { label: string; value: ReactNode; foot?: ReactNode }) {
  return (
    <Card className="tile">
      <span className="tile__label">{label}</span>
      <span className="tile__value tabular">{value}</span>
      <span className="tile__foot">{foot ?? "\u00a0"}</span>
    </Card>
  );
}

export function DashboardView({
  totals,
  sales,
  listings,
  deliverers,
  onWithdraw,
  withdrawing,
  onDeliverNow,
  delivering,
  renderSaleActions,
  renderDelivererActions,
  error,
}: DashboardViewProps) {
  const [tab, setTab] = useState("sales");
  const t = totals.status === "ready" ? totals.data : null;
  const skeleton = <Skeleton width="50%" height={30} />;
  return (
    <div className="stack">
      <div className="tiles">
        <Tile
          label="Ready to withdraw"
          value={t ? <PriceTag wei={t.creditWei} size="lg" /> : totals.status === "error" ? "Unavailable" : skeleton}
          foot={
            <Button size="sm" variant="secondary" icon="download" onClick={onWithdraw} loading={withdrawing} disabled={!onWithdraw || !t || t.creditWei === 0n}>
              Withdraw
            </Button>
          }
        />
        <Tile label="Sales" value={t ? t.sales.toLocaleString() : totals.status === "error" ? "Unavailable" : skeleton} foot="Purchases not refunded" />
        <Tile
          label="Awaiting delivery"
          value={t ? t.awaitingDelivery.toLocaleString() : totals.status === "error" ? "Unavailable" : skeleton}
          foot={
            <Button size="sm" variant="secondary" icon="send" onClick={onDeliverNow} loading={delivering} disabled={!onDeliverNow || !t || t.awaitingDelivery === 0}>
              Deliver now
            </Button>
          }
        />
      </div>
      {error && (
        <Callout tone="error" live>
          {error}
        </Callout>
      )}
      <Tabs
        label="Seller dashboard"
        value={tab}
        onChange={setTab}
        items={[
          {
            id: "sales",
            label: "Sales",
            content: (
              <PurchaseList
                state={sales}
                viewer="seller"
                renderActions={renderSaleActions}
                label="Sales"
                emptyTitle="No sales yet"
                emptyText="When someone buys one of your files, the purchase shows here with its escrow status."
              />
            ),
          },
          {
            id: "listings",
            label: "Listings",
            content: (
              <ListingGrid
                state={listings}
                skeletons={4}
                label="Your listings"
                emptyTitle="You have no listings"
                emptyText="List a file: it is encrypted in your browser and sold through escrow."
                emptyActions={
                  <ButtonLink to="/sell" icon="plus">
                    Sell a file
                  </ButtonLink>
                }
              />
            ),
          },
          {
            id: "delivery",
            label: "Delivery",
            content: (
              <div className="stack">
                <p className="muted">
                  Keys are delivered by your Folio keys while Folio is open in your browser, and by delivery bots you authorise to deliver while you are away.
                </p>
                <DelivererList state={deliverers} renderActions={renderDelivererActions} />
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

export default function Dashboard() {
  usePageTitle("Seller dashboard");
  const { owner } = useWallet();
  const totals = useSellerTotals(owner?.address ?? null);
  const sales = useSellerSales(owner?.address ?? null);
  const listings = useSellerListings(owner?.address ?? null);
  const deliverers = useDeliverers(owner?.address ?? null);
  const withdrawMut = useWithdraw(null, owner?.address ?? null);
  return (
    <div className="container page">
      <PageHeader
        title="Seller dashboard"
        description="Your sales, listings, earnings and delivery, read from FolioMarket."
        actions={
          <ButtonLink to="/sell" icon="plus">
            Sell a file
          </ButtonLink>
        }
      />
      <ConnectGate reason="The dashboard shows the sales and earnings of your QoreX account.">
        <MarketRequired what="your sales">
          <DashboardView
            totals={totals}
            sales={sales}
            listings={listings}
            deliverers={deliverers}
            onWithdraw={owner ? () => void withdrawMut.mutateAsync(undefined) : undefined}
            withdrawing={withdrawMut.isPending}
          />
        </MarketRequired>
      </ConnectGate>
    </div>
  );
}

// ── wired imports ─────────────────────────────────────────────────────────────
import { useSellerTotals, useSellerListings, useSellerSales, useDeliverers, useWithdraw } from "../hooks/useMarket";
import { useWallet } from "../state/wallet";
