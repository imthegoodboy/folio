import { DisputeList, type DisputeListProps } from "../components/market/Disputes";
import { MarketRequired } from "../components/market/MarketRequired";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { ConnectGate } from "../components/WalletButton";
import { loading } from "../lib/remote";

export type ArbiterViewProps = DisputeListProps;

export function ArbiterView(props: ArbiterViewProps) {
  return <DisputeList {...props} />;
}

export default function Arbiter() {
  usePageTitle("Arbiter desk");
  return (
    <div className="container page">
      <PageHeader
        title="Arbiter desk"
        description="Disputes on listings that name your account as arbiter. You decide how the escrowed payment is split; your Folio key signs the decision."
      />
      <ConnectGate reason="Disputes are assigned to the arbiter's QoreX account.">
        <MarketRequired what="your disputes">
          <ArbiterView state={loading()} />
        </MarketRequired>
      </ConnectGate>
    </div>
  );
}
