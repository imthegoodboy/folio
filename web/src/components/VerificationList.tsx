import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Spinner";

export type CheckStatus = "pending" | "running" | "pass" | "fail" | "skipped";

export interface Check {
  id: string;
  /** What is checked, e.g. "Envelope matches the Delivered event". */
  label: ReactNode;
  status: CheckStatus;
  /** Why it failed, or the value that was compared. */
  detail?: ReactNode;
}

export interface VerificationListProps {
  checks: Check[];
  label: string;
}

const ICON: Partial<Record<CheckStatus, IconName>> = { pass: "checkCircle", fail: "xCircle", skipped: "minus", pending: "clock" };
const TEXT: Record<CheckStatus, string> = { pending: "Waiting", running: "Checking", pass: "Passed", fail: "Failed", skipped: "Not applicable" };

/** A list of integrity checks with written results. A failure is never hidden. */
export function VerificationList({ checks, label }: VerificationListProps) {
  return (
    <ul className="checks" aria-label={label}>
      {checks.map((c) => (
        <li key={c.id} className={`checks__item checks__item--${c.status}`}>
          <span className="checks__icon" aria-hidden>
            {c.status === "running" ? <Spinner size={16} /> : <Icon name={ICON[c.status] ?? "clock"} size={18} />}
          </span>
          <span className="checks__text">
            <span className="checks__label">{c.label}</span>
            {c.detail && <span className="checks__detail">{c.detail}</span>}
          </span>
          <span className="checks__status">{TEXT[c.status]}</span>
        </li>
      ))}
    </ul>
  );
}

/** Overall result of a list of checks. */
export function summarizeChecks(checks: Check[]): "running" | "pass" | "fail" {
  if (checks.some((c) => c.status === "fail")) return "fail";
  if (checks.some((c) => c.status === "running" || c.status === "pending")) return "running";
  return "pass";
}
