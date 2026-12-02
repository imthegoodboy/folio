import type { ReactNode } from "react";
import { Button } from "./Button";
import { Icon, type IconName } from "./Icon";

type HeadingLevel = 1 | 2 | 3;

function Heading({ level, children }: { level: HeadingLevel; children: ReactNode }) {
  const H = `h${level}` as "h2";
  return <H className="empty__title">{children}</H>;
}

export interface EmptyStateProps {
  icon?: IconName;
  title: ReactNode;
  children?: ReactNode;
  /** Buttons or links. */
  actions?: ReactNode;
  /** Smaller padding for use inside cards. */
  compact?: boolean;
  /** Heading level of the title. Use 1 when the empty state is the whole page. Default 2. */
  level?: HeadingLevel;
}

export function EmptyState({ icon = "inbox", title, children, actions, compact, level = 2 }: EmptyStateProps) {
  return (
    <div className={["empty", compact ? "empty--compact" : ""].filter(Boolean).join(" ")}>
      <span className="empty__icon">
        <Icon name={icon} size={compact ? 22 : 26} />
      </span>
      <Heading level={level}>{title}</Heading>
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
  /** Heading level of the title. Use 1 when the error replaces the whole page. Default 2. */
  level?: HeadingLevel;
}

export function ErrorState({ title = "This did not load", error, onRetry, compact, level = 2 }: ErrorStateProps) {
  return (
    <div className={["empty", "empty--error", compact ? "empty--compact" : ""].filter(Boolean).join(" ")} role="alert">
      <span className="empty__icon">
        <Icon name="alert" size={compact ? 22 : 26} />
      </span>
      <Heading level={level}>{title}</Heading>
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
