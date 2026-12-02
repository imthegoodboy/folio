import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type CalloutTone = "info" | "warning" | "error" | "success";

const ICON: Record<CalloutTone, IconName> = { info: "info", warning: "alert", error: "xCircle", success: "checkCircle" };
const LABEL: Record<CalloutTone, string> = { info: "Note", warning: "Warning", error: "Error", success: "Done" };

export interface CalloutProps {
  /** Monochrome: tone changes the icon and the border (solid, dashed, double, thick). */
  tone?: CalloutTone;
  title?: ReactNode;
  children?: ReactNode;
  /** Replace the default icon. */
  icon?: IconName;
  /** Buttons or links under the text. */
  actions?: ReactNode;
  /** `role="alert"` for errors that appear after an action. */
  live?: boolean;
}

export function Callout({ tone = "info", title, children, icon, actions, live }: CalloutProps) {
  return (
    <div className={`callout callout--${tone}`} role={live ? (tone === "error" ? "alert" : "status") : undefined}>
      <Icon name={icon ?? ICON[tone]} size={20} className="callout__icon" title={LABEL[tone]} />
      <div className="callout__body">
        {title && <p className="callout__title">{title}</p>}
        {children && <div className="callout__text">{children}</div>}
        {actions && <div className="callout__actions">{actions}</div>}
      </div>
    </div>
  );
}
