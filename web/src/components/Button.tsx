import { forwardRef, type AnchorHTMLAttributes, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Spinner";

export type ButtonVariant = "primary" | "secondary" | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

interface CommonProps {
  /** primary: white with black text; secondary: outlined; ghost: text only. */
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Icon before the label. */
  icon?: IconName;
  /** Icon after the label. */
  iconAfter?: IconName;
  /** Full width. */
  block?: boolean;
  children?: ReactNode;
}

export interface ButtonProps extends CommonProps, Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  /** Shows a spinner, disables the button and sets `aria-busy`. */
  loading?: boolean;
}

const iconSize = (size: ButtonSize) => (size === "sm" ? 16 : size === "lg" ? 20 : 18);

export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", block?: boolean, extra?: string) {
  return ["btn", `btn--${variant}`, `btn--${size}`, block ? "btn--block" : "", extra ?? ""].filter(Boolean).join(" ");
}

function Content({ icon, iconAfter, size = "md", loading, children }: CommonProps & { loading?: boolean }) {
  return (
    <>
      {loading ? <Spinner size={iconSize(size) - 2} /> : icon && <Icon name={icon} size={iconSize(size)} />}
      {children !== undefined && <span className="btn__label">{children}</span>}
      {iconAfter && !loading && <Icon name={iconAfter} size={iconSize(size)} />}
    </>
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = "primary", size = "md", icon, iconAfter, block, loading, disabled, className, children, type = "button", ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={buttonClass(variant, size, block, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      <Content icon={icon} iconAfter={iconAfter} size={size} loading={loading}>
        {children}
      </Content>
    </button>
  );
});

export interface ButtonLinkProps extends CommonProps, Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "children" | "href"> {
  /** In-app route (`/sell`) or an absolute URL (opens in a new tab). */
  to: string;
}

/** A link styled as a button. External URLs open in a new tab with `rel="noreferrer"`. */
export function ButtonLink({ to, variant = "primary", size = "md", icon, iconAfter, block, className, children, ...rest }: ButtonLinkProps) {
  const cls = buttonClass(variant, size, block, className);
  const external = /^https?:\/\//.test(to);
  const content = (
    <Content icon={icon} iconAfter={iconAfter ?? (external ? "external" : undefined)} size={size}>
      {children}
    </Content>
  );
  if (external) {
    return (
      <a className={cls} href={to} target="_blank" rel="noreferrer" {...rest}>
        {content}
      </a>
    );
  }
  return (
    <Link className={cls} to={to} {...rest}>
      {content}
    </Link>
  );
}

export interface IconButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> {
  icon: IconName;
  /** Required accessible name (also shown as the native tooltip). */
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { icon, label, variant = "ghost", size = "md", loading, disabled, className, type = "button", title, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={["icon-btn", `icon-btn--${variant}`, `icon-btn--${size}`, className ?? ""].filter(Boolean).join(" ")}
      aria-label={label}
      title={title ?? label}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <Spinner size={iconSize(size) - 2} /> : <Icon name={icon} size={iconSize(size)} />}
    </button>
  );
});
