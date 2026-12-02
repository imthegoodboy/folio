import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Address } from "../components/Address";
import { StatusBadge } from "../components/Badge";
import { ButtonLink } from "../components/Button";
import { Callout } from "../components/Callout";
import { Card, CardHeader } from "../components/Card";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { Icon } from "../components/Icon";
import { EscrowTimeline } from "../components/market/EscrowTimeline";
import { MarketRequired } from "../components/market/MarketRequired";
import { usePageTitle } from "../components/PageHeader";
import { ProgressBar } from "../components/ProgressBar";
import { Skeleton } from "../components/Skeleton";
import { VerificationList, summarizeChecks, type Check } from "../components/VerificationList";
import { DownloadButton } from "../components/viewer/DownloadButton";
import { FileViewer } from "../components/viewer/FileViewer";
import { ConnectGate } from "../components/WalletButton";
import { formatBytes } from "../lib/format";
import { loading, type Remote } from "../lib/remote";
import type { PurchaseSummary } from "../types";

/**
 * needs-unlock: the Folio key in this browser is locked.
 * waiting-delivery: paid, no licence yet.
 * decrypting: fetching and opening chunks (see `progress`).
 * ready: `file` is decrypted and every check passed.
 * failed: a check failed or decryption failed (see `checks` / `error`).
 */
export type ViewerPhase = "needs-unlock" | "waiting-delivery" | "decrypting" | "ready" | "failed";

export interface OpenedFile {
  blob: Blob;
  name: string;
  type: string;
}

export interface ViewerViewProps {
  purchase: Remote<PurchaseSummary>;
  phase?: ViewerPhase;
  checks?: Check[];
  /** Chunks fetched and decrypted so far. */
  progress?: { done: number; total: number };
  file?: OpenedFile;
  error?: string | null;
  /** Unlock form for `needs-unlock`. */
  unlock?: ReactNode;
  /** Confirm / Dispute buttons. */
  actions?: ReactNode;
  disputable?: boolean;
}

export function ViewerView({ purchase, phase, checks = [], progress, file, error, unlock, actions, disputable }: ViewerViewProps) {
  usePageTitle(purchase.status === "ready" ? purchase.data.title : "Open file");
  if (purchase.status === "loading") {
    return (
      <div className="viewer-page" aria-busy="true">
        <h1 className="visually-hidden">Loading purchase</h1>
        <div className="viewer-page__main">
          <Skeleton width="60%" height={32} />
          <div style={{ height: 20 }} />
          <Skeleton width="100%" height={480} radius={14} block />
        </div>
        <div className="viewer-page__side">
          <Skeleton width="100%" height={260} radius={14} block />
        </div>
      </div>
    );
  }
  if (purchase.status === "error") return <ErrorState level={1} title="This purchase did not load" error={purchase.error} onRetry={purchase.retry} />;
  const p = purchase.data;
  const overall = checks.length ? summarizeChecks(checks) : null;

  return (
    <div className="viewer-page">
      <div className="viewer-page__main">
        <header className="viewer-page__head">
          <div className="viewer-page__title-row">
            <h1 className="viewer-page__title">{p.title}</h1>
            <StatusBadge status={p.status} />
          </div>
          <p className="viewer-page__meta">
            <span>Purchase #{p.id}</span>
            <span>{formatBytes(p.fileSize)}</span>
            <Address address={p.seller} format="qor" label="Seller" />
          </p>
        </header>

        {phase === "needs-unlock" && (
          <Card>
            <CardHeader title="Unlock your Folio key" description="The licence for this file is sealed to the Folio key in this browser." />
            {unlock}
          </Card>
        )}
        {phase === "waiting-delivery" && (
          <EmptyState icon="clock" title="Waiting for the seller to deliver">
            You paid into escrow. The file opens here as soon as its key is sealed to your Folio key. If the delivery window passes first, you can get a refund.
          </EmptyState>
        )}
        {phase === "decrypting" && (
          <Card>
            <ProgressBar
              label="Decrypting in this browser"
              value={progress && progress.total > 0 ? progress.done / progress.total : undefined}
              detail={progress ? `${progress.done} of ${progress.total} chunks` : undefined}
            />
          </Card>
        )}
        {phase === "failed" && (
          <Callout tone="error" title="The file was not opened" live>
            {error ?? "A check failed, so Folio did not show the file. The failed check is listed on this page."}
          </Callout>
        )}
        {phase === "ready" && file && (
          <>
            <FileViewer blob={file.blob} name={file.name} type={file.type} />
            <div className="viewer-page__download">
              <span className="viewer-page__file">
                <Icon name="file" size={16} />
                <span className="mono">{file.name}</span>
              </span>
              <DownloadButton blob={file.blob} name={file.name} />
            </div>
          </>
        )}
        {!phase && (
          <div aria-busy="true">
            <Skeleton width="100%" height={480} radius={14} block />
          </div>
        )}
      </div>

      <aside className="viewer-page__side" aria-label="Checks and escrow">
        <Card>
          <CardHeader
            title="Checks"
            level={2}
            description={overall === "pass" ? "Every check passed." : overall === "fail" ? "A check failed." : "Run in this browser against the chain."}
          />
          {checks.length > 0 ? (
            <VerificationList checks={checks} label="Integrity checks" />
          ) : (
            <p className="muted small">Checks run when the file is opened.</p>
          )}
        </Card>
        <Card>
          <CardHeader title="Escrow" level={2} />
          <EscrowTimeline purchase={p} disputable={disputable} />
          {actions && <div className="viewer-page__actions">{actions}</div>}
        </Card>
      </aside>
    </div>
  );
}

export default function Viewer() {
  const { purchaseId = "" } = useParams();
  const valid = /^[1-9]\d{0,19}$/.test(purchaseId);
  return (
    <div className="container page">
      <Link to="/library" className="page-header__back">
        <Icon name="arrowLeft" size={16} />
        Library
      </Link>
      {!valid ? (
        <EmptyState level={1} icon="search" title="This is not a purchase link" actions={<ButtonLink to="/library">Open your library</ButtonLink>}>
          Purchase links look like <span className="mono">/view/7</span>.
        </EmptyState>
      ) : (
        <ConnectGate level={1} reason="Files open only for the account that bought them.">
          <MarketRequired what="this purchase" level={1}>
            <ViewerView purchase={loading()} />
          </MarketRequired>
        </ConnectGate>
      )}
    </div>
  );
}
