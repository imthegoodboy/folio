import type { ReactNode } from "react";

export interface ProgressBarProps {
  /** 0..1. Omit for an indeterminate bar. */
  value?: number;
  /** Visible label above the bar (also its accessible name). */
  label: ReactNode;
  /** Text on the right of the label, e.g. "3 of 12 chunks". Defaults to the percentage. */
  detail?: ReactNode;
  /** Hide the label row visually (keeps it for screen readers). */
  hideLabel?: boolean;
}

export function ProgressBar({ value, label, detail, hideLabel }: ProgressBarProps) {
  const pct = value === undefined ? undefined : Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="progress">
      <div className={["progress__top", hideLabel ? "visually-hidden" : ""].filter(Boolean).join(" ")}>
        <span className="progress__label">{label}</span>
        <span className="progress__detail">{detail ?? (pct === undefined ? "Working…" : `${pct}%`)}</span>
      </div>
      <div
        className={["progress__track", pct === undefined ? "progress__track--indeterminate" : ""].filter(Boolean).join(" ")}
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={pct}
        aria-valuetext={pct === undefined ? "In progress" : `${pct}%`}
        aria-label={typeof label === "string" ? label : undefined}
      >
        <span className="progress__fill" style={pct === undefined ? undefined : { width: `${pct}%` }} />
      </div>
    </div>
  );
}
