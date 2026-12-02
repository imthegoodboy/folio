import { Link, useParams } from "react-router-dom";
import { Address, Hash } from "../components/Address";
import { Badge } from "../components/Badge";
import { ButtonLink } from "../components/Button";
import { Card, CardHeader } from "../components/Card";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { KeyValue } from "../components/KeyValue";
import { TypeGlyph } from "../components/ListingCard";
import { CheckoutPanel, type CheckoutPanelProps } from "../components/market/CheckoutPanel";
import { CATEGORIES } from "../components/market/ExploreFilters";
import { MarketRequired } from "../components/market/MarketRequired";
import { usePageTitle } from "../components/PageHeader";
import { Skeleton, SkeletonText } from "../components/Skeleton";
import { formatBytes, formatDate, formatDuration } from "../lib/format";
import { typeLabel } from "../lib/files";
import { loading, type Remote } from "../lib/remote";
import type { ListingDetail } from "../types";

export interface ListingViewProps {
  state: Remote<ListingDetail>;
  /** Checkout state for the visitor; the panel is hidden until it is known. */
  checkout?: Omit<CheckoutPanelProps, "listing">;
}

function ListingSkeleton() {
  return (
    <div className="listing" aria-busy="true">
      <span className="visually-hidden" role="status">
        Loading listing
      </span>
      <div className="listing__main">
        <Skeleton width="100%" height={360} radius={14} block />
        <div style={{ height: 24 }} />
        <Skeleton width="70%" height={32} />
        <div style={{ height: 16 }} />
        <SkeletonText lines={4} />
      </div>
      <div className="listing__side">
        <Skeleton width="100%" height={320} radius={14} block />
      </div>
    </div>
  );
}

export function ListingView({ state, checkout }: ListingViewProps) {
  usePageTitle(state.status === "ready" ? state.data.title : "Listing");
  if (state.status === "loading") return <ListingSkeleton />;
  if (state.status === "error") return <ErrorState title="This listing did not load" error={state.error} onRetry={state.retry} />;
  const l = state.data;
  const category = CATEGORIES.find((c) => c.value === l.category)?.label;
  return (
    <div className="listing">
      <div className="listing__main">
        <div className="listing__media">{l.previewUrl ? <img src={l.previewUrl} alt={`Preview of ${l.title}`} /> : <TypeGlyph type={l.fileType} name={l.fileName} size={56} />}</div>

        <div className="listing__head">
          <div className="listing__badges">
            <Badge variant="outline">{typeLabel(l.fileType, l.fileName)}</Badge>
            {category && <Badge variant="muted">{category}</Badge>}
            {l.version > 1 && <Badge variant="muted">Version {l.version}</Badge>}
            {l.active === false && (
              <Badge variant="dashed" icon="clock">
                Paused
              </Badge>
            )}
          </div>
          <h1 className="listing__title">{l.title}</h1>
          <p className="listing__seller">
            <Address address={l.seller} format="qor" label="Seller" />
          </p>
        </div>

        {l.description && <div className="listing__desc">{l.description}</div>}
        {l.tags.length > 0 && (
          <ul className="tags" aria-label="Tags">
            {l.tags.map((t) => (
              <li key={t} className="tags__item">
                {t}
              </li>
            ))}
          </ul>
        )}

        <Card as="section" aria-labelledby="l-file">
          <CardHeader title={<span id="l-file">The file</span>} />
          <KeyValue
            items={[
              { label: "Type", value: l.fileName ? `${typeLabel(l.fileType, l.fileName)} · ${l.fileName}` : typeLabel(l.fileType) },
              { label: "Size", value: formatBytes(l.fileSize) },
              ...(l.pages ? [{ label: "Pages", value: l.pages.toLocaleString() }] : []),
              { label: "Listed", value: formatDate(l.createdAt, false) },
              { label: "Delivery window", value: formatDuration(l.deliveryWindow) },
              { label: "Dispute window", value: l.disputeWindow > 0 ? formatDuration(l.disputeWindow) : "None" },
              ...(l.arbiter ? [{ label: "Arbiter", value: <Address address={l.arbiter} format="qor" /> }] : []),
              { label: "Authenticity check", value: l.hasFingerprint ? "Fingerprint published: anyone can verify a copy" : "No public fingerprint" },
            ]}
          />
        </Card>

        <Card as="section" aria-labelledby="l-proof">
          <CardHeader
            title={<span id="l-proof">On chain</span>}
            description="Signed by the seller's Folio key with ML-DSA-87 and checked by FolioMarket."
            actions={
              <ButtonLink to={`/inspect/${l.id}`} size="sm" variant="secondary" icon="server">
                Inspect storage
              </ButtonLink>
            }
          />
          <KeyValue
            items={[
              { label: "Listing", value: `#${l.id}`, mono: true },
              { label: "Content root", value: <Hash value={l.contentRoot} label="Content root" /> },
              { label: "Key commitment", value: <Hash value={l.keyCommitment} label="Key commitment" /> },
              { label: "Metadata hash", value: <Hash value={l.metaHash} label="Metadata hash" /> },
            ]}
          />
        </Card>
      </div>
      <div className="listing__side">{checkout ? <CheckoutPanel listing={l} {...checkout} /> : <Skeleton width="100%" height={320} radius={14} block />}</div>
    </div>
  );
}

export default function ListingPage() {
  const { id = "" } = useParams();
  const valid = /^[1-9]\d{0,19}$/.test(id);
  return (
    <div className="container page">
      <Link to="/explore" className="page-header__back">
        <Icon name="arrowLeft" size={16} />
        Explore
      </Link>
      {!valid ? (
        <EmptyState icon="search" title="This is not a listing link" actions={<ButtonLink to="/explore">Explore files</ButtonLink>}>
          Listing links look like <span className="mono">/l/12</span>. Check that the link was copied in full.
        </EmptyState>
      ) : (
        <MarketRequired what="this listing">
          <ListingView state={loading()} />
        </MarketRequired>
      )}
    </div>
  );
}
