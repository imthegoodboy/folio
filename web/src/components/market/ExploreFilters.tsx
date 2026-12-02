import { Input, Select, type SelectOption } from "../Form";

export type ExploreSort = "newest" | "popular" | "price-asc" | "price-desc";

export const SORT_OPTIONS: SelectOption[] = [
  { value: "newest", label: "Newest" },
  { value: "popular", label: "Most bought" },
  { value: "price-asc", label: "Price: low to high" },
  { value: "price-desc", label: "Price: high to low" },
];

/** Categories offered when listing a file (stored in listing metadata). */
export const CATEGORIES: SelectOption[] = [
  { value: "documents", label: "Documents and e-books" },
  { value: "research", label: "Research and reports" },
  { value: "data", label: "Datasets" },
  { value: "design", label: "Design and templates" },
  { value: "audio", label: "Music and audio" },
  { value: "video", label: "Video and courses" },
  { value: "software", label: "Code and software" },
  { value: "other", label: "Other" },
];

export interface ExploreFiltersProps {
  query: string;
  onQuery(q: string): void;
  /** "" = all categories. */
  category: string;
  onCategory(c: string): void;
  sort: ExploreSort;
  onSort(s: ExploreSort): void;
  /** Override the category list (e.g. only categories present). */
  categories?: SelectOption[];
  /** Results count to announce, when known. */
  resultCount?: number;
}

export function ExploreFilters({ query, onQuery, category, onCategory, sort, onSort, categories = CATEGORIES, resultCount }: ExploreFiltersProps) {
  return (
    <div className="filters" role="search">
      <div className="filters__search">
        <label className="visually-hidden" htmlFor="explore-q">
          Search listings
        </label>
        <Input id="explore-q" icon="search" type="search" placeholder="Search titles, descriptions and tags" value={query} onChange={(e) => onQuery(e.target.value)} />
      </div>
      <div className="filters__select">
        <label className="visually-hidden" htmlFor="explore-cat">
          Category
        </label>
        <Select id="explore-cat" value={category} onChange={(e) => onCategory(e.target.value)} options={categories} placeholder="All categories" />
      </div>
      <div className="filters__select">
        <label className="visually-hidden" htmlFor="explore-sort">
          Sort
        </label>
        <Select id="explore-sort" value={sort} onChange={(e) => onSort(e.target.value as ExploreSort)} options={SORT_OPTIONS} />
      </div>
      {resultCount !== undefined && (
        <p className="visually-hidden" role="status">
          {resultCount} {resultCount === 1 ? "listing" : "listings"}
        </p>
      )}
    </div>
  );
}
