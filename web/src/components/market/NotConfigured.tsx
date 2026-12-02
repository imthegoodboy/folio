import { EmptyState } from "../EmptyState";
import { ButtonLink } from "../Button";

export interface NotConfiguredProps {
  /** What cannot be shown, e.g. "listings". */
  what?: string;
}

/** Shown when this build has no FolioMarket address (no @folio/core deployment and no VITE_FOLIO_MARKET). */
export function NotConfigured({ what = "this page" }: NotConfiguredProps) {
  return (
    <EmptyState icon="blocks" title="The market contract is not configured" actions={<ButtonLink to="/status" variant="secondary" icon="activity">Open status</ButtonLink>}>
      This build of Folio does not know the FolioMarket address on the QoreChain testnet yet, so it cannot load {what}.
    </EmptyState>
  );
}
