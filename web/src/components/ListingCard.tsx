import { Link } from "react-router-dom";
import { middleEllipsis, ownerForm } from "../lib/address";
import { formatBytes, formatCount } from "../lib/format";
import { fileKind, KIND_ICON, typeLabel } from "../lib/files";
import { Icon } from "./Icon";
import { PriceTag } from "./PriceTag";
import { Skeleton } from "./Skeleton";
import type { ListingSummary } from "../types";

export type { ListingSummary };

export interface TypeGlyphProps {
  type: string;
  name?: string;
  /** Pixel size of the icon. Default 32. */
  size?: number;
}

/** Monochrome placeholder art for a file type: big icon + type label. */
export function TypeGlyph({ type, name, size = 32 }: TypeGlyphProps) {
  const kind = fileKind(type, name);
  return (
    <span className="glyph" aria-hidden>
      <Icon name={KIND_ICON[kind]} size={size} strokeWidth={1.25} />
      <span className="glyph__label">{typeLabel(type, name)}</span>
    </span>
  );
}

export interface ListingCardProps {
  listing: ListingSummary;
  /** Link target. Default `/l/:id`. */
  to?: string;
}

export function ListingCard({ listing, to }: ListingCardProps) {
  const soldOut = listing.supply > 0 && listing.sold >= listing.supply;
  const href = to ?? `/l/${listing.id}`;
  return (
    <article className="lcard">
      <div className="lcard__media">
        {listing.previewUrl ? (
          <img src={listing.previewUrl} alt="" loading="lazy" decoding="async" />
        ) : (
          <TypeGlyph type={listing.fileType} name={listing.fileName} />
        )}
        {(soldOut || listing.active === false) && <span className="lcard__flag">{soldOut ? "Sold out" : "Not for sale"}</span>}
      </div>
      <div className="lcard__body">
        <h3 className="lcard__title">
          <Link to={href} className="lcard__link">
            {listing.title}
          </Link>
        </h3>
        <p className="lcard__meta">
          <span>{typeLabel(listing.fileType, listing.fileName)}</span>
          <span aria-hidden>·</span>
          <span>{formatBytes(listing.fileSize)}</span>
          {listing.pages ? (
            <>
              <span aria-hidden>·</span>
              <span>
                {listing.pages} {listing.pages === 1 ? "page" : "pages"}
              </span>
            </>
          ) : null}
        </p>
        <div className="lcard__foot">
          <PriceTag wei={listing.priceWei} />
          <span className="lcard__sold">
            {formatCount(listing.sold)} sold{listing.supply > 0 ? ` of ${formatCount(listing.supply)}` : ""}
          </span>
        </div>
        <p className="lcard__seller">
          <span className="visually-hidden">Seller </span>
          <Icon name="user" size={14} />
          <span className="mono">{middleEllipsis(ownerForm(listing.seller), 9, 5)}</span>
        </p>
      </div>
    </article>
  );
}

/** Placeholder with the same footprint as a ListingCard. */
export function ListingCardSkeleton() {
  return (
    <div className="lcard lcard--skeleton" aria-hidden>
      <div className="lcard__media">
        <Skeleton width="100%" height="100%" radius={0} />
      </div>
      <div className="lcard__body">
        <Skeleton width="80%" height={18} />
        <Skeleton width="45%" height={12} />
        <div className="lcard__foot">
          <Skeleton width={72} height={20} />
          <Skeleton width={56} height={12} />
        </div>
        <Skeleton width="55%" height={12} />
      </div>
    </div>
  );
}
