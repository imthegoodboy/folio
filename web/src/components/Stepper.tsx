import type { ReactNode } from "react";
import { TxLink } from "./Address";
import { Icon } from "./Icon";
import { Spinner } from "./Spinner";

export type StepStatus = "pending" | "active" | "done" | "failed" | "skipped";

export interface Step {
  id: string;
  title: ReactNode;
  /** One line under the title. */
  description?: ReactNode;
  status: StepStatus;
  /** Transaction for this step: shown as an explorer link. */
  txHash?: string;
  /** Text for the tx link. Default "View transaction". */
  txLabel?: string;
  /** Extra content under an active or failed step (progress bar, error, retry button). */
  detail?: ReactNode;
}

export interface StepperProps {
  steps: Step[];
  /** Accessible name of the list. */
  label: string;
}

const STATUS_TEXT: Record<StepStatus, string> = {
  pending: "Not started",
  active: "In progress",
  done: "Done",
  failed: "Failed",
  skipped: "Not needed",
};

function Marker({ status, index }: { status: StepStatus; index: number }) {
  if (status === "active") return <Spinner size={16} />;
  if (status === "done") return <Icon name="check" size={16} strokeWidth={2.25} />;
  if (status === "failed") return <Icon name="x" size={16} strokeWidth={2.25} />;
  if (status === "skipped") return <Icon name="minus" size={16} strokeWidth={2} />;
  return <span className="stepper__num">{index + 1}</span>;
}

/** Vertical progress list for multi-transaction flows. Status is written out, not only drawn. */
export function Stepper({ steps, label }: StepperProps) {
  return (
    <ol className="stepper" aria-label={label}>
      {steps.map((step, i) => (
        <li key={step.id} className={`stepper__item stepper__item--${step.status}`} aria-current={step.status === "active" ? "step" : undefined}>
          <span className="stepper__marker" aria-hidden>
            <Marker status={step.status} index={i} />
          </span>
          <div className="stepper__content">
            <div className="stepper__row">
              <span className="stepper__title">{step.title}</span>
              <span className="stepper__status">{STATUS_TEXT[step.status]}</span>
            </div>
            {step.description && <p className="stepper__desc">{step.description}</p>}
            {step.txHash && (
              <span className="stepper__tx">
                <TxLink hash={step.txHash}>{step.txLabel ?? "View transaction"}</TxLink>
              </span>
            )}
            {step.detail && (step.status === "active" || step.status === "failed") && <div className="stepper__detail">{step.detail}</div>}
          </div>
        </li>
      ))}
    </ol>
  );
}
