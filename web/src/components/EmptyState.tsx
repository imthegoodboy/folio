import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";

export interface EmptyStateProps {
  icon?: IconName;
  title: ReactNode;
  children?: ReactNode;
  /** Buttons or links. */
  actions?: ReactNode;
  /** Smaller padding for use inside cards. */
  compact?: boolean;
}

export function EmptyState({ icon = "inbox", title, children, actions, compact }: EmptyStateProps) {
  return (
    <div className={["empty", compact ? "empty--compact" : ""].filter(Boolean).join(" ")}>
      <span className="empty__icon">
        <Icon name={icon} size={compact ? 22 : 26} />
      </span>
      <h2 className="empty__title">{title}</h2>
      {children && <div className="empty__text">{children}</div>}
      {actions && <div className="empty__actions">{actions}</div>}
    </div>
  );
}

export interface ErrorStateProps {
  title?: ReactNode;
  /** The error, as a sentence. */
  error: ReactNode;
  onRetry?: () => void;
  compact?: boolean;
}

export function ErrorState({ title = "This did not load", error, onRetry, compact }: ErrorStateProps) {
  return (
    <div className={["empty", "empty--error", compact ? "empty--compact" : ""].filter(Boolean).join(" ")} role="alert">
      <span className="empty__icon">
        <Icon name="alert" size={compact ? 22 : 26} />
      </span>
      <h2 className="empty__title">{title}</h2>
      <div className="empty__text">{error}</div>
      {onRetry && (
        <div className="empty__actions">
          <Button variant="secondary" icon="refresh" onClick={onRetry}>
            Try again
          </Button>
        </div>
      )}
    </div>
  );
}
