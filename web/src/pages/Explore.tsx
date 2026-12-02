import { useSearchParams } from "react-router-dom";
import { ButtonLink } from "../components/Button";
import { ExploreFilters, type ExploreSort } from "../components/market/ExploreFilters";
import { ListingGrid } from "../components/market/ListingGrid";
import { MarketRequired } from "../components/market/MarketRequired";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { loading as _loading, type Remote } from "../lib/remote";
import { useListings } from "../hooks/useMarket";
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
  const allListings = useListings();

  // client-side filter + sort from live chain data
  const state: Remote<ListingSummary[]> = (() => {
    if (allListings.status !== "ready") return allListings;
    let data = allListings.data;
    if (filters.query) {
      const q = filters.query.toLowerCase();
      data = data.filter((l) => l.title.toLowerCase().includes(q) || (l.category ?? "").toLowerCase().includes(q));
    }
    if (filters.category) data = data.filter((l) => l.category === filters.category);
    switch (filters.sort) {
      case "popular":    data = [...data].sort((a, b) => b.sold - a.sold); break;
      case "price-asc":  data = [...data].sort((a, b) => (a.priceWei < b.priceWei ? -1 : 1)); break;
      case "price-desc": data = [...data].sort((a, b) => (a.priceWei > b.priceWei ? -1 : 1)); break;
      default: break;
    }
    return { status: "ready", data };
  })();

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
        <ExploreView state={state} filters={filters} onFilters={setFilters} />
      </MarketRequired>
    </div>
  );
}
