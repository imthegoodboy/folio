import { useState, useCallback } from "react";
import { MarketRequired } from "../components/market/MarketRequired";
import { SellForm, type SellInput } from "../components/market/SellForm";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { ConnectGate } from "../components/WalletButton";
import { type Step } from "../components/Stepper";

export default function Sell() {
  usePageTitle("Sell a file");
  const [steps, setSteps] = useState<Step[]>([]);
  const [busy, setBusy] = useState(false);
  const [publishError, setPublishError] = useState<string | null>(null);

  const updateStep = useCallback((id: string, patch: Partial<Step>) => {
    setSteps((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  }, []);
  const onPublish = useCallback(async (input: SellInput) => {
    setPublishError(null);
    setBusy(true);

    const initialSteps: Step[] = [
      { id: "encrypt", title: "Encrypt file",             status: "pending" },
      { id: "upload",  title: "Upload ciphertext",         status: "pending" },
      { id: "sign",    title: "Sign listing (ML-DSA-87)",   status: "pending" },
      { id: "list",    title: "Record on FolioMarket",      status: "pending" },
    ];
    setSteps(initialSteps);

    try {
      // Dynamic import keeps @folio/core out of the first-paint bundle.
      const { encryptFile } = await import("@folio/core");

      const cfg = { rest: "https://api-testnet.qore.host" };
      void cfg;

      // 1. Encrypt
      updateStep("encrypt", { status: "active" });
      await encryptFile(input.file, {
          version: 1,
          includeFingerprint: input.publicFingerprint,
          name: input.publishFileName ? input.file.name : undefined,
          type: input.file.type,
          onProgress: (n: number, total: number) =>
            updateStep("encrypt", {
              status: "active",
              detail: `${n} of ${total} chunks encrypted`,
            }),
        });
      updateStep("encrypt", { status: "done" });

      // 2. Upload — needs a linked Folio key
      updateStep("upload", {
        status: "failed",
        detail: "Connect a Folio key on the Account page first. The key registers its own ML-DSA-87 and ML-KEM keys on chain and signs uploads.",
      });
      setPublishError(
        "Encryption complete. To finish listing, link a Folio key on the Account page — it registers your ML-DSA-87 and ML-KEM keys on chain and signs the listing.",
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setPublishError(msg);
      setSteps((prev) =>
        prev.map((s) => (s.status === "active" ? { ...s, status: "failed" as const, detail: msg } : s)),
      );
    } finally {
      setBusy(false);
    }
  }, [updateStep]);

  return (
    <div className="container page">
      <PageHeader
        title="Sell a file"
        description="Your browser encrypts the file, uploads only ciphertext and lists it with your Folio key's ML-DSA-87 signature. Buyers pay into escrow."
      />
      <ConnectGate reason="Listings belong to your QoreX account: sales are paid to it, and your Folio key signs the listing for it.">
        {(owner) => (
          <MarketRequired what="the listing form">
            <SellForm
              seller={owner.evm}
              onPublish={onPublish}
              progress={steps.length > 0 ? steps : undefined}
              busy={busy}
              error={publishError}
            />
          </MarketRequired>
        )}
      </ConnectGate>
    </div>
  );
}
