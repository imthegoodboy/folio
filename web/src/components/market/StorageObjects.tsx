import type { StorageObject } from "../../types";
import { formatBytes } from "../../lib/format";
import type { Remote } from "../../lib/remote";
import { Badge } from "../Badge";
import { EmptyState, ErrorState } from "../EmptyState";
import { Icon, type IconName } from "../Icon";
import { Skeleton } from "../Skeleton";

const KIND: Record<StorageObject["kind"], { label: string; icon: IconName }> = {
  manifest: { label: "Sealed manifest", icon: "fileLock" },
  chunk: { label: "Encrypted chunk", icon: "lock" },
  metadata: { label: "Listing metadata", icon: "fileText" },
  preview: { label: "Preview image", icon: "image" },
  "seller-key": { label: "File key sealed to the seller", icon: "key" },
  licence: { label: "Licence sealed to a buyer", icon: "key" },
  share: { label: "Share envelope", icon: "send" },
  card: { label: "Recipient card", icon: "user" },
};

export interface StorageObjectListProps {
  state: Remote<StorageObject[]>;
}

/** Every object stored for a listing, with what it is and whether it is readable as-is. */
export function StorageObjectList({ state }: StorageObjectListProps) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true" className="stack-sm">
        <span className="visually-hidden" role="status">
          Loading storage objects
        </span>
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} height={52} radius={10} block />
        ))}
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={state.retry} compact />;
  if (state.data.length === 0) {
    return <EmptyState icon="server" title="No objects found" compact>Nothing is stored under this listing's account prefix.</EmptyState>;
  }
  const total = state.data.reduce((n, o) => n + o.size, 0);
  return (
    <div className="objects">
      <ul className="objects__list" aria-label="Storage objects">
        {state.data.map((o) => {
          const k = KIND[o.kind];
          return (
            <li key={o.path} className="objects__item">
              <Icon name={k.icon} size={18} className="objects__icon" />
              <div className="objects__main">
                <span className="objects__kind">{k.label}</span>
                {o.url ? (
                  <a className="objects__path mono" href={o.url} target="_blank" rel="noreferrer" title={o.path}>
                    {o.path}
                  </a>
                ) : (
                  <span className="objects__path mono" title={o.path}>
                    {o.path}
                  </span>
                )}
              </div>
              <div className="objects__side">
                <span className="objects__size tabular">{formatBytes(o.size)}</span>
                <Badge variant={o.visibility === "public" ? "outline" : "solid"} icon={o.visibility === "public" ? "eye" : "lock"}>
                  {o.visibility === "public" ? "Public" : "Encrypted"}
                </Badge>
                {o.verified !== undefined && (
                  <Badge variant={o.verified ? "outline" : "dashed"} icon={o.verified ? "check" : "alert"}>
                    {o.verified ? "Hash matches" : "Hash mismatch"}
                  </Badge>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <p className="objects__total">
        {state.data.length} objects · {formatBytes(total)} in total
      </p>
    </div>
  );
}
