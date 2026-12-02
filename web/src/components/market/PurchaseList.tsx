import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { middleEllipsis, ownerForm } from "../../lib/address";
import { formatBytes, formatDate } from "../../lib/format";
import { fileKind, KIND_ICON, typeLabel } from "../../lib/files";
import type { Remote } from "../../lib/remote";
import type { PurchaseSummary } from "../../types";
import { StatusBadge } from "../Badge";
import { EmptyState, ErrorState } from "../EmptyState";
import { Icon } from "../Icon";
import { PriceTag } from "../PriceTag";
import { Skeleton } from "../Skeleton";
import { TimeLeft } from "./TimeLeft";

export interface PurchaseRowProps {
  purchase: PurchaseSummary;
  /** Whose list this is: decides which party is shown and where the title links. */
  viewer: "buyer" | "seller" | "arbiter";
  /** Buttons on the right (Open, Confirm, Dispute, Refund…). */
  actions?: ReactNode;
  /** Title link. Default: buyer → /view/:id once delivered, else /l/:listingId. */
  to?: string;
}

function deadline(p: PurchaseSummary): ReactNode {
  if ((p.status === "awaiting" || p.status === "paid") && p.deliverBy) return <TimeLeft until={p.deliverBy} prefix="Delivery: " ended="Delivery window passed, refundable" />;
  if (p.status === "delivered" && p.disputeUntil) return <TimeLeft until={p.disputeUntil} prefix="Dispute window: " ended="Dispute window closed" />;
  return null;
}

export function PurchaseRow({ purchase: p, viewer, actions, to }: PurchaseRowProps) {
  const kind = fileKind(p.fileType, p.fileName);
  const delivered = p.status === "delivered" || p.status === "released" || p.status === "disputed" || p.status === "resolved";
  const href = to ?? (viewer === "buyer" && delivered ? `/view/${p.id}` : `/l/${p.listingId}`);
  const party = viewer === "buyer" ? { label: "Seller", addr: p.seller } : { label: "Buyer", addr: p.buyer };
  const due = deadline(p);
  return (
    <li className="prow">
      <span className="prow__glyph" aria-hidden>
        <Icon name={KIND_ICON[kind]} size={20} />
      </span>
      <div className="prow__main">
        <div className="prow__top">
          <Link to={href} className="prow__title">
            {p.title}
          </Link>
          <StatusBadge status={p.status} />
        </div>
        <p className="prow__meta">
          <span>
            Purchase #{p.id} · {typeLabel(p.fileType, p.fileName)} · {formatBytes(p.fileSize)}
          </span>
          <span>
            {party.label} <span className="mono">{middleEllipsis(ownerForm(party.addr), 9, 5)}</span>
          </span>
          <span>Paid {formatDate(p.paidAt)}</span>
        </p>
        {due && <p className="prow__due">{due}</p>}
      </div>
      <div className="prow__side">
        <PriceTag wei={p.priceWei} size="sm" />
        {actions && <div className="prow__actions">{actions}</div>}
      </div>
    </li>
  );
}

export interface PurchaseListProps {
  state: Remote<PurchaseSummary[]>;
  viewer: "buyer" | "seller" | "arbiter";
  renderActions?: (p: PurchaseSummary) => ReactNode;
  emptyTitle: ReactNode;
  emptyText?: ReactNode;
  emptyActions?: ReactNode;
  label: string;
}

export function PurchaseRowSkeleton() {
  return (
    <li className="prow" aria-hidden>
      <Skeleton width={40} height={40} radius={10} />
      <div className="prow__main">
        <Skeleton width="50%" height={16} />
        <Skeleton width="70%" height={12} />
      </div>
      <div className="prow__side">
        <Skeleton width={64} height={16} />
      </div>
    </li>
  );
}

export function PurchaseList({ state, viewer, renderActions, emptyTitle, emptyText, emptyActions, label }: PurchaseListProps) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true">
        <span className="visually-hidden" role="status">
          Loading
        </span>
        <ul className="plist">
          {Array.from({ length: 4 }, (_, i) => (
            <PurchaseRowSkeleton key={i} />
          ))}
        </ul>
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={state.retry} />;
  if (state.data.length === 0) {
    return (
      <EmptyState icon="library" title={emptyTitle} actions={emptyActions}>
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="plist" aria-label={label}>
      {state.data.map((p) => (
        <PurchaseRow key={p.id} purchase={p} viewer={viewer} actions={renderActions?.(p)} />
      ))}
    </ul>
  );
}
