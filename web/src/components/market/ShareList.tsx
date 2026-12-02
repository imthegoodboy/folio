import type { ReactNode } from "react";
import { middleEllipsis, ownerForm } from "../../lib/address";
import { formatBytes, formatDate } from "../../lib/format";
import { fileKind, KIND_ICON, typeLabel } from "../../lib/files";
import type { Remote } from "../../lib/remote";
import type { ShareSummary } from "../../types";
import { StatusBadge } from "../Badge";
import { EmptyState, ErrorState } from "../EmptyState";
import { Icon } from "../Icon";
import { PurchaseRowSkeleton } from "./PurchaseList";

export interface ShareRowProps {
  share: ShareSummary;
  /** Open / Download buttons. */
  actions?: ReactNode;
}

export function ShareRow({ share: s, actions }: ShareRowProps) {
  const kind = fileKind(s.fileType, s.fileName);
  return (
    <li className="prow">
      <span className="prow__glyph" aria-hidden>
        <Icon name={s.fileType ? KIND_ICON[kind] : "fileLock"} size={20} />
      </span>
      <div className="prow__main">
        <div className="prow__top">
          <span className="prow__title">{s.fileName ?? "Sealed file"}</span>
          <StatusBadge status="shared" />
        </div>
        <p className="prow__meta">
          <span>
            From <span className="mono">{middleEllipsis(ownerForm(s.from), 9, 5)}</span>
          </span>
          {s.fileType && s.fileSize !== undefined && (
            <span>
              {typeLabel(s.fileType, s.fileName)} · {formatBytes(s.fileSize)}
            </span>
          )}
          {s.at && <span>{formatDate(s.at)}</span>}
        </p>
      </div>
      {actions && (
        <div className="prow__side">
          <div className="prow__actions">{actions}</div>
        </div>
      )}
    </li>
  );
}

export interface ShareListProps {
  state: Remote<ShareSummary[]>;
  renderActions?: (s: ShareSummary) => ReactNode;
  emptyActions?: ReactNode;
}

export function ShareList({ state, renderActions, emptyActions }: ShareListProps) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true">
        <span className="visually-hidden" role="status">
          Loading shared files
        </span>
        <ul className="plist">
          {Array.from({ length: 3 }, (_, i) => (
            <PurchaseRowSkeleton key={i} />
          ))}
        </ul>
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={state.retry} />;
  if (state.data.length === 0) {
    return (
      <EmptyState icon="inbox" title="Nothing shared with you yet" actions={emptyActions}>
        When someone sends you a file with Folio, it appears here. Only your Folio keys can open it.
      </EmptyState>
    );
  }
  return (
    <ul className="plist" aria-label="Files shared with you">
      {state.data.map((s) => (
        <ShareRow key={s.id} share={s} actions={renderActions?.(s)} />
      ))}
    </ul>
  );
}
