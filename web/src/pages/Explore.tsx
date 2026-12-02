import { useSearchParams } from "react-router-dom";
import { ButtonLink } from "../components/Button";
import { ExploreFilters, type ExploreSort } from "../components/market/ExploreFilters";
import { ListingGrid } from "../components/market/ListingGrid";
import { MarketRequired } from "../components/market/MarketRequired";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { loading, type Remote } from "../lib/remote";
import type { ListingSummary } from "../types";

export interface ExploreFiltersState {
  query: string;
  category: string;
  sort: ExploreSort;
}

const SORTS: ExploreSort[] = ["newest", "popular", "price-asc", "price-desc"];

/** Filters live in the URL (?q=&category=&sort=) so results can be shared and survive reloads. */
export function useExploreFilters(): [ExploreFiltersState, (next: Partial<ExploreFiltersState>) => void] {
  const [params, setParams] = useSearchParams();
  const sortParam = params.get("sort") as ExploreSort | null;
  const state: ExploreFiltersState = {
    query: params.get("q") ?? "",
    category: params.get("category") ?? "",
    sort: sortParam && SORTS.includes(sortParam) ? sortParam : "newest",
  };
  const update = (next: Partial<ExploreFiltersState>) => {
    const merged = { ...state, ...next };
    const p = new URLSearchParams();
    if (merged.query) p.set("q", merged.query);
    if (merged.category) p.set("category", merged.category);
    if (merged.sort !== "newest") p.set("sort", merged.sort);
    setParams(p, { replace: true });
  };
  return [state, update];
}

export interface ExploreViewProps {
  /** Listings after filtering and sorting. */
  state: Remote<ListingSummary[]>;
  filters: ExploreFiltersState;
  onFilters(next: Partial<ExploreFiltersState>): void;
}

export function ExploreView({ state, filters, onFilters }: ExploreViewProps) {
  const filtered = Boolean(filters.query || filters.category);
  return (
    <>
      <ExploreFilters
        query={filters.query}
        onQuery={(query) => onFilters({ query })}
        category={filters.category}
        onCategory={(category) => onFilters({ category })}
        sort={filters.sort}
        onSort={(sort) => onFilters({ sort })}
        resultCount={state.status === "ready" ? state.data.length : undefined}
      />
      <ListingGrid
        state={state}
        emptyTitle={filtered ? "Nothing matches" : "No listings yet"}
        emptyText={filtered ? "Try other words or another category." : "Be the first to sell a file on Folio."}
        emptyActions={
          filtered ? undefined : (
            <ButtonLink to="/sell" iconAfter="arrowRight">
              Sell a file
            </ButtonLink>
          )
        }
      />
    </>
  );
}

export default function Explore() {
  usePageTitle("Explore");
  const [filters, setFilters] = useExploreFilters();
  return (
    <div className="container page">
      <PageHeader
        title="Explore"
        description="Files for sale on Folio. Each one is encrypted; buying it seals the key to you, and your payment waits in escrow until delivery."
        actions={
          <ButtonLink to="/sell" variant="secondary" icon="plus">
            Sell a file
          </ButtonLink>
        }
      />
      <MarketRequired what="listings">
        <ExploreView state={loading()} filters={filters} onFilters={setFilters} />
      </MarketRequired>
    </div>
  );
}
