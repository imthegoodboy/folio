import { useEffect, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon } from "./Icon";

/** Set `document.title` to "<title> · Folio". */
export function usePageTitle(title: string | null | undefined) {
  useEffect(() => {
    document.title = title ? `${title} · Folio` : "Folio: sell a file only the buyer can open";
  }, [title]);
}

export interface PageHeaderProps {
  /** Small label above the title. */
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  /** Right-aligned actions (buttons). */
  actions?: ReactNode;
  /** Back link above everything. */
  back?: { to: string; label: string };
}

export function PageHeader({ eyebrow, title, description, actions, back }: PageHeaderProps) {
  return (
    <header className="page-header">
      {back && (
        <Link to={back.to} className="page-header__back">
          <Icon name="arrowLeft" size={16} />
          {back.label}
        </Link>
      )}
      <div className="page-header__row">
        <div className="page-header__text">
          {eyebrow && <p className="eyebrow">{eyebrow}</p>}
          <h1 className="page-header__title">{title}</h1>
          {description && <p className="page-header__desc">{description}</p>}
        </div>
        {actions && <div className="page-header__actions">{actions}</div>}
      </div>
    </header>
  );
}

export interface SectionProps {
  id?: string;
  title?: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}

/** A titled block inside a page. */
export function Section({ id, title, description, actions, children }: SectionProps) {
  return (
    <section className="section" id={id} aria-labelledby={id && title ? `${id}-title` : undefined}>
      {(title || actions) && (
        <div className="section__head">
          <div>
            {title && (
              <h2 className="section__title" id={id ? `${id}-title` : undefined}>
                {title}
              </h2>
            )}
            {description && <p className="section__desc">{description}</p>}
          </div>
          {actions && <div className="section__actions">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
