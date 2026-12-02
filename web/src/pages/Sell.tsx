import { MarketRequired } from "../components/market/MarketRequired";
import { SellForm } from "../components/market/SellForm";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { ConnectGate } from "../components/WalletButton";

export default function Sell() {
  usePageTitle("Sell a file");
  return (
    <div className="container page">
      <PageHeader
        title="Sell a file"
        description="Your browser encrypts the file, uploads only ciphertext and lists it with your Folio key's ML-DSA-87 signature. Buyers pay into escrow."
      />
      <ConnectGate reason="Listings belong to your QoreX account: sales are paid to it, and your Folio key signs the listing for it.">
        {(owner) => (
          <MarketRequired what="the listing form">
            <SellForm seller={owner.evm} />
          </MarketRequired>
        )}
      </ConnectGate>
    </div>
  );
}
