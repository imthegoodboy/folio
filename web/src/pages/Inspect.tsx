import { Link, useParams } from "react-router-dom";
import { Address, Hash } from "../components/Address";
import { ButtonLink } from "../components/Button";
import { Callout } from "../components/Callout";
import { Card, CardHeader } from "../components/Card";
import { CodeBlock } from "../components/CodeBlock";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { KeyValue } from "../components/KeyValue";
import { MarketRequired } from "../components/market/MarketRequired";
import { StorageObjectList } from "../components/market/StorageObjects";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { Skeleton, SkeletonText } from "../components/Skeleton";
import { formatDate, formatDuration, formatQor } from "../lib/format";
import { loading, type Remote } from "../lib/remote";
import type { ListingDetail, StorageObject } from "../types";

export interface InspectViewProps {
  listingId: string;
  listing: Remote<ListingDetail>;
  objects: Remote<StorageObject[]>;
  /** The public metadata JSON exactly as stored (its SHA3-256 is the metadata hash). */
  metadata: Remote<{ text: string; hashMatches: boolean }>;
}

export function InspectView({ listingId, listing, objects, metadata }: InspectViewProps) {
  return (
    <div className="stack-lg">
      <Callout tone="info" title="Nothing here needs a key">
        This page shows only what anyone can read. The encrypted objects stay unreadable: their keys are sealed to the seller's Folio keys, the seller's
        delivery bots and each buyer.
      </Callout>

      <section aria-labelledby="ins-chain">
        <Card>
          <CardHeader
            title={<span id="ins-chain">On chain</span>}
            description="FolioMarket getListing and getVersion, signed by the seller's Folio key with ML-DSA-87."
            actions={
              <ButtonLink to={`/l/${listingId}`} size="sm" variant="secondary">
                Open listing
              </ButtonLink>
            }
          />
          {listing.status === "loading" ? (
            <div aria-busy="true">
              <SkeletonText lines={6} />
            </div>
          ) : listing.status === "error" ? (
            <ErrorState error={listing.error} onRetry={listing.retry} compact />
          ) : (
            <KeyValue
              columns={2}
              items={[
                { label: "Seller", value: <Address address={listing.data.seller} format="qor" /> },
                { label: "Price", value: listing.data.priceWei === 0n ? "Free" : formatQor(listing.data.priceWei), mono: true },
                { label: "Copies", value: listing.data.supply > 0 ? `${listing.data.sold} of ${listing.data.supply} sold` : `${listing.data.sold} sold, unlimited` },
                { label: "Version", value: String(listing.data.version), mono: true },
                { label: "Delivery window", value: formatDuration(listing.data.deliveryWindow) },
                { label: "Dispute window", value: listing.data.disputeWindow > 0 ? formatDuration(listing.data.disputeWindow) : "None" },
                { label: "Arbiter", value: listing.data.arbiter ? <Address address={listing.data.arbiter} format="qor" /> : "None" },
                { label: "Created", value: formatDate(listing.data.createdAt) },
                { label: "Content root", value: <Hash value={listing.data.contentRoot} label="Content root" /> },
                { label: "Key commitment", value: <Hash value={listing.data.keyCommitment} label="Key commitment" /> },
                { label: "Metadata hash", value: <Hash value={listing.data.metaHash} label="Metadata hash" /> },
                { label: "For sale", value: listing.data.active === false ? "Paused" : "Yes" },
              ]}
            />
          )}
        </Card>
      </section>

      <section aria-labelledby="ins-store">
        <Card>
          <CardHeader title={<span id="ins-store">In storage</span>} description="Every object under the seller's Folio key prefix that belongs to this listing." />
          <StorageObjectList state={objects} />
        </Card>
      </section>

      <section aria-labelledby="ins-meta">
        <Card>
          <CardHeader title={<span id="ins-meta">Public metadata</span>} description="Exactly as stored. Its SHA3-256 must equal the metadata hash on chain." />
          {metadata.status === "loading" ? (
            <Skeleton height={200} radius={10} block />
          ) : metadata.status === "error" ? (
            <ErrorState error={metadata.error} onRetry={metadata.retry} compact />
          ) : (
            <div className="stack-sm">
              <p className="hash-check">
                <Icon name={metadata.data.hashMatches ? "checkCircle" : "xCircle"} size={18} />
                {metadata.data.hashMatches ? "The hash matches the chain." : "The hash does not match the chain. Do not trust this metadata."}
              </p>
              <CodeBlock code={metadata.data.text} label="metadata.json" maxHeight={420} wrap />
            </div>
          )}
        </Card>
      </section>
    </div>
  );
}

export default function Inspect() {
  const { listingId = "" } = useParams();
  usePageTitle(`Inspect listing ${listingId}`);
  const valid = /^[1-9]\d{0,19}$/.test(listingId);
  return (
    <div className="container page">
      <Link to="/inspect" className="page-header__back">
        <Icon name="arrowLeft" size={16} />
        Inspect another listing
      </Link>
      <PageHeader eyebrow="Inspect storage" title={valid ? `Listing #${listingId}` : "Not a listing number"} description="What QoreChain and Folio's storage hold for this listing." />
      {!valid ? (
        <EmptyState icon="search" title="Listing numbers are whole numbers" actions={<ButtonLink to="/inspect">Enter a listing number</ButtonLink>}>
          Use the number in the listing's link, like <span className="mono">/inspect/12</span>.
        </EmptyState>
      ) : (
        <MarketRequired what="this listing">
          <InspectView listingId={listingId} listing={loading()} objects={loading()} metadata={loading()} />
        </MarketRequired>
      )}
    </div>
  );
}
