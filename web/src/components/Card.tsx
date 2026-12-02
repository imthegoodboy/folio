import type { HTMLAttributes, ReactNode } from "react";

export interface CardProps extends HTMLAttributes<HTMLElement> {
  /** Element to render. Default `div`. */
  as?: "div" | "section" | "article" | "aside" | "li";
  /** Inner padding. Default `md`. */
  padding?: "none" | "sm" | "md" | "lg";
  /** Raised background (#141414) instead of the surface (#0a0a0a). */
  raised?: boolean;
  /** Hover and focus-within styles for cards that contain a primary link. */
  interactive?: boolean;
  children?: ReactNode;
}

export function Card({ as: As = "div", padding = "md", raised, interactive, className, children, ...rest }: CardProps) {
  const cls = ["card", `card--pad-${padding}`, raised ? "card--raised" : "", interactive ? "card--interactive" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <As className={cls} {...rest}>
      {children}
    </As>
  );
}

export interface CardHeaderProps {
  title: ReactNode;
  /** Secondary line under the title. */
  description?: ReactNode;
  /** Right-aligned actions. */
  actions?: ReactNode;
  /** Heading level. Default 2. */
  level?: 2 | 3 | 4;
}

export function CardHeader({ title, description, actions, level = 2 }: CardHeaderProps) {
  const H = `h${level}` as "h2";
  return (
    <div className="card-header">
      <div className="card-header__text">
        <H className="card-header__title">{title}</H>
        {description && <p className="card-header__desc">{description}</p>}
      </div>
      {actions && <div className="card-header__actions">{actions}</div>}
    </div>
  );
}
