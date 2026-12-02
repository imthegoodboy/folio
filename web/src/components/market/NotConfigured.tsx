import { ButtonLink } from "../Button";
import { EmptyState } from "../EmptyState";

export interface NotConfiguredProps {
  /** What cannot be shown, e.g. "listings". */
  what?: string;
  /** Heading level; 1 when nothing else on the page has a heading. Default 2. */
  level?: 1 | 2;
}

/** Shown when this build has no FolioMarket address (no @folio/core deployment and no VITE_FOLIO_MARKET). */
export function NotConfigured({ what = "this page", level = 2 }: NotConfiguredProps) {
  return (
    <EmptyState
      icon="blocks"
      level={level}
      title="The market contract is not configured"
      actions={
        <ButtonLink to="/status" variant="secondary" icon="activity">
          Open status
        </ButtonLink>
      }
    >
      This build of Folio does not know the FolioMarket address on the QoreChain testnet yet, so it cannot load {what}.
    </EmptyState>
  );
}
