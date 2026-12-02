import type { ReactNode } from "react";
import type { DelivererSummary } from "../../types";
import { formatRelative } from "../../lib/format";
import type { Remote } from "../../lib/remote";
import { Address } from "../Address";
import { Badge } from "../Badge";
import { EmptyState, ErrorState } from "../EmptyState";
import { Skeleton } from "../Skeleton";

export interface DelivererListProps {
  state: Remote<DelivererSummary[]>;
  /** Revoke / Allow buttons for bots. */
  renderActions?: (d: DelivererSummary) => ReactNode;
  emptyActions?: ReactNode;
}

/** Accounts that may deliver keys for this seller: own Folio keys (always) and authorised bots. */
export function DelivererList({ state, renderActions, emptyActions }: DelivererListProps) {
  if (state.status === "loading") return <Skeleton height={64} radius={10} block />;
  if (state.status === "error") return <ErrorState error={state.error} onRetry={state.retry} compact />;
  if (state.data.length === 0) {
    return (
      <EmptyState icon="server" title="No deliverers" actions={emptyActions} compact>
        Your own Folio keys deliver while this page is open. Authorise a delivery bot to deliver while you are away.
      </EmptyState>
    );
  }
  return (
    <ul className="deliverers" aria-label="Deliverers">
      {state.data.map((d) => (
        <li key={d.address} className="deliverers__item">
          <div className="deliverers__main">
            <span className="deliverers__label">{d.label ?? (d.kind === "bot" ? "Delivery bot" : "Your Folio key")}</span>
            <Address address={d.address} />
          </div>
          <div className="deliverers__side">
            {d.lastDeliveryAt && <span className="deliverers__last">Last delivery {formatRelative(d.lastDeliveryAt)}</span>}
            <Badge variant={d.allowed ? "outline" : "muted"} icon={d.allowed ? "check" : "x"}>
              {d.allowed ? "Allowed" : "Revoked"}
            </Badge>
            {renderActions?.(d)}
          </div>
        </li>
      ))}
    </ul>
  );
}
