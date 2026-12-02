import type { ReactNode } from "react";
import type { Remote } from "../../lib/remote";
import type { ListingSummary } from "../../types";
import { EmptyState, ErrorState } from "../EmptyState";
import { ListingCard, ListingCardSkeleton } from "../ListingCard";

export interface ListingGridProps {
  state: Remote<ListingSummary[]>;
  /** Placeholder cards while loading. Default 8. */
  skeletons?: number;
  emptyTitle?: ReactNode;
  emptyText?: ReactNode;
  emptyActions?: ReactNode;
  /** Accessible name of the list. Default "Listings". */
  label?: string;
}

export function ListingGrid({ state, skeletons = 8, emptyTitle = "No listings yet", emptyText, emptyActions, label = "Listings" }: ListingGridProps) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true">
        <span className="visually-hidden" role="status">
          Loading listings
        </span>
        <div className="lgrid">
          {Array.from({ length: skeletons }, (_, i) => (
            <ListingCardSkeleton key={i} />
          ))}
        </div>
      </div>
    );
  }
  if (state.status === "error") return <ErrorState title="Listings did not load" error={state.error} onRetry={state.retry} />;
  if (state.data.length === 0) {
    return (
      <EmptyState icon="search" title={emptyTitle} actions={emptyActions}>
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="lgrid" aria-label={label}>
      {state.data.map((l) => (
        <li key={l.id}>
          <ListingCard listing={l} />
        </li>
      ))}
    </ul>
  );
}
