import type { ReactNode } from "react";
import { LIMITS } from "../../lib/config";
import { Stepper, type Step, type StepStatus } from "../Stepper";

/** The steps that turn a fresh Folio key into a working one, in the order they must run. */
export type SetupStepId = "create" | "kit" | "topup" | "pqc" | "kem" | "window" | "link" | "card";

const STEPS: Array<{ id: SetupStepId; title: string; description: string }> = [
  { id: "create", title: "Create the key in this browser", description: "A new recovery phrase, encrypted with your passphrase and stored only here." },
  { id: "kit", title: "Save the recovery kit", description: "Shown once. Keep it offline." },
  {
    id: "topup",
    title: "Fund and link it with QoreX",
    description: `QoreX sends ${LIMITS.linkTopUpQor} QOR to the new key with a link memo. This is the only step you approve in QoreX.`,
  },
  { id: "pqc", title: "Register its ML-DSA-87 key", description: "So the chain and FolioMarket can check its signatures." },
  { id: "kem", title: "Register its ML-KEM-1024 key", description: "So sellers can seal files to it." },
  { id: "window", title: "Open its contract window", description: "Lets the key call FolioMarket, and only FolioMarket, from the EVM." },
  { id: "link", title: "Prove the link to FolioMarket", description: "The contract checks your ML-DSA-87 signature on the QoreX transfer." },
  { id: "card", title: "Publish its recipient card", description: "The public keys senders use, signed by both of the key's signatures." },
];

export interface AccountSetupStepsProps {
  /** Status per step; missing steps are pending. */
  status: Partial<Record<SetupStepId, StepStatus>>;
  /** Transaction per step, when there is one. */
  tx?: Partial<Record<SetupStepId, string>>;
  /** Extra content under the active or failed step (progress, error, retry). */
  detail?: Partial<Record<SetupStepId, ReactNode>>;
}

export function AccountSetupSteps({ status, tx, detail }: AccountSetupStepsProps) {
  const steps: Step[] = STEPS.map((s) => ({
    ...s,
    status: status[s.id] ?? "pending",
    txHash: tx?.[s.id],
    detail: detail?.[s.id],
  }));
  return <Stepper steps={steps} label="Folio key setup" />;
}
