import type { ReactNode } from "react";
import { ButtonLink } from "../components/Button";
import { MarketRequired } from "../components/market/MarketRequired";
import { ShareList } from "../components/market/ShareList";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { ConnectGate } from "../components/WalletButton";
import { loading, type Remote } from "../lib/remote";
import type { ShareSummary } from "../types";

export interface InboxViewProps {
  shares: Remote<ShareSummary[]>;
  renderActions?: (s: ShareSummary) => ReactNode;
}

export function InboxView({ shares, renderActions }: InboxViewProps) {
  return (
    <ShareList
      state={shares}
      renderActions={renderActions}
      emptyActions={
        <ButtonLink to="/send" variant="secondary" icon="send">
          Send a file
        </ButtonLink>
      }
    />
  );
}

export default function Inbox() {
  usePageTitle("Inbox");
  return (
    <div className="container page">
      <PageHeader
        title="Inbox"
        description="Files people sent to your account with Folio. Each is sealed to your Folio keys and opens in this browser."
        actions={
          <ButtonLink to="/send" variant="secondary" icon="send">
            Send a file
          </ButtonLink>
        }
      />
      <ConnectGate reason="Your inbox lists the files shared with your QoreX account.">
        <MarketRequired what="your inbox">
          <InboxView shares={loading()} />
        </MarketRequired>
      </ConnectGate>
    </div>
  );
}
