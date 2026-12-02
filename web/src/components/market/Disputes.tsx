import { useState } from "react";
import type { DisputeSummary } from "../../types";
import { formatDate, formatQor } from "../../lib/format";
import type { Remote } from "../../lib/remote";
import { Address, Hash } from "../Address";
import { StatusBadge } from "../Badge";
import { Button } from "../Button";
import { Callout } from "../Callout";
import { EmptyState, ErrorState } from "../EmptyState";
import { Field, Input } from "../Form";
import { KeyValue } from "../KeyValue";
import { Skeleton } from "../Skeleton";

export interface ResolveFormProps {
  priceWei: bigint;
  /** Called with basis points for the buyer (0..10000). */
  onResolve(buyerBps: number): void;
  busy?: boolean;
  error?: string | null;
}

/** Choose the buyer's share in percent; the rest goes to the seller. */
export function ResolveForm({ priceWei, onResolve, busy, error }: ResolveFormProps) {
  const [pct, setPct] = useState("50");
  const n = Number(pct);
  const valid = pct.trim() !== "" && Number.isFinite(n) && n >= 0 && n <= 100 && /^\d+(\.\d{1,2})?$/.test(pct.trim());
  const bps = valid ? Math.round(n * 100) : 0;
  const buyerWei = (priceWei * BigInt(bps)) / 10_000n;
  const sellerWei = priceWei - buyerWei;
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onResolve(bps);
      }}
    >
      <div className="resolve">
        <Field label="Buyer's share" hint="0 gives everything to the seller, 100 refunds the buyer in full." error={!valid && pct !== "" ? "Enter a number from 0 to 100, at most two decimals." : undefined}>
          <Input inputMode="decimal" suffix="%" value={pct} onChange={(e) => setPct(e.target.value)} disabled={busy} />
        </Field>
        <input
          type="range"
          className="range"
          min={0}
          max={100}
          step={1}
          value={valid ? Math.round(n) : 0}
          onChange={(e) => setPct(e.target.value)}
          aria-label="Buyer's share in percent"
          disabled={busy}
        />
      </div>
      <KeyValue
        items={[
          { label: "To the buyer", value: valid ? formatQor(buyerWei) : "—", mono: true },
          { label: "To the seller", value: valid ? formatQor(sellerWei) : "—", mono: true },
        ]}
      />
      {error && (
        <Callout tone="error" live>
          {error}
        </Callout>
      )}
      <div>
        <Button type="submit" icon="scale" loading={busy} disabled={!valid}>
          Resolve with this split
        </Button>
      </div>
    </form>
  );
}

export interface DisputeCardProps {
  dispute: DisputeSummary;
  onResolve?: (buyerBps: number) => void;
  busy?: boolean;
  error?: string | null;
}

export function DisputeCard({ dispute: d, onResolve, busy, error }: DisputeCardProps) {
  return (
    <li className="dispute">
      <div className="dispute__head">
        <div>
          <h3 className="dispute__title">{d.title}</h3>
          <p className="dispute__sub">
            Purchase #{d.id} · listing #{d.listingId}
          </p>
        </div>
        <StatusBadge status={d.status} />
      </div>
      <KeyValue
        items={[
          { label: "Amount in escrow", value: formatQor(d.priceWei), mono: true },
          { label: "Buyer", value: <Address address={d.buyer} format="qor" /> },
          { label: "Seller", value: <Address address={d.seller} format="qor" /> },
          { label: "Paid", value: formatDate(d.paidAt) },
          ...(d.deliveredAt ? [{ label: "Delivered", value: formatDate(d.deliveredAt) }] : []),
          ...(d.disputedAt ? [{ label: "Disputed", value: formatDate(d.disputedAt) }] : []),
          { label: "Reason", value: d.reason ? <span className="dispute__reason">{d.reason}</span> : <Hash value={d.reasonHash} label="Reason hash" />, hint: d.reason ? "Matches the reason hash on chain." : "The buyer did not publish the reason text." },
        ]}
      />
      {d.status === "disputed" && onResolve && <ResolveForm priceWei={d.priceWei} onResolve={onResolve} busy={busy} error={error} />}
    </li>
  );
}

export interface DisputeListProps {
  state: Remote<DisputeSummary[]>;
  onResolve?: (d: DisputeSummary, buyerBps: number) => void;
  busyId?: string | null;
  errors?: Record<string, string | undefined>;
}

export function DisputeList({ state, onResolve, busyId, errors }: DisputeListProps) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true" className="stack-sm">
        <span className="visually-hidden" role="status">
          Loading disputes
        </span>
        <Skeleton height={220} radius={14} block />
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={state.retry} />;
  if (state.data.length === 0) {
    return (
      <EmptyState icon="scale" title="No disputes for you">
        Sellers can name your account as the arbiter of a listing. When a buyer of such a listing opens a dispute, it appears here.
      </EmptyState>
    );
  }
  return (
    <ul className="disputes" aria-label="Disputes">
      {state.data.map((d) => (
        <DisputeCard key={d.id} dispute={d} onResolve={onResolve ? (bps) => onResolve(d, bps) : undefined} busy={busyId === d.id} error={errors?.[d.id]} />
      ))}
    </ul>
  );
}
