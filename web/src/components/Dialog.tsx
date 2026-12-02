import { useEffect, useId, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { IconButton } from "./Button";

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keep keyboard focus inside `ref` while `active`, close on Escape, lock page
 * scroll, and give focus back to whatever had it before.
 */
export function useFocusTrap(ref: RefObject<HTMLElement>, active: boolean, onEscape?: () => void, initialFocus?: RefObject<HTMLElement>) {
  const escape = useRef(onEscape);
  escape.current = onEscape;

  useEffect(() => {
    if (!active) return;
    const node = ref.current;
    if (!node) return;
    const before = document.activeElement as HTMLElement | null;
    const focusables = () => Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
    const first = initialFocus?.current ?? focusables()[0] ?? node;
    first.focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        escape.current?.();
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const firstItem = items[0];
      const lastItem = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === firstItem || document.activeElement === node)) {
        e.preventDefault();
        lastItem.focus();
      } else if (!e.shiftKey && document.activeElement === lastItem) {
        e.preventDefault();
        firstItem.focus();
      }
    };
    node.addEventListener("keydown", onKey);

    const { overflow, paddingRight } = document.body.style;
    const scrollbar = window.innerWidth - document.documentElement.clientWidth;
    document.body.style.overflow = "hidden";
    if (scrollbar > 0) document.body.style.paddingRight = `${scrollbar}px`;

    return () => {
      node.removeEventListener("keydown", onKey);
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
      if (before && document.contains(before)) before.focus({ preventScroll: true });
    };
  }, [active, ref, initialFocus]);
}

export interface DialogProps {
  open: boolean;
  onClose(): void;
  title: ReactNode;
  /** Sentence under the title (also the dialog's accessible description). */
  description?: ReactNode;
  children?: ReactNode;
  /** Buttons, right-aligned at the bottom. */
  footer?: ReactNode;
  /** Width. Default `md` (520px). */
  size?: "sm" | "md" | "lg";
  /** Block closing by Escape, backdrop click and the close button (e.g. while signing). */
  dismissible?: boolean;
  /** Element to focus first. */
  initialFocus?: RefObject<HTMLElement>;
}

/** A modal dialog (`role="dialog"`, `aria-modal`), rendered in a portal, with a focus trap. */
export function Dialog({ open, onClose, title, description, children, footer, size = "md", dismissible = true, initialFocus }: DialogProps) {
  const panel = useRef<HTMLDivElement>(null);
  const id = useId().replace(/:/g, "");
  useFocusTrap(panel, open, dismissible ? onClose : undefined, initialFocus);
  if (!open) return null;
  return createPortal(
    <div className="overlay" onMouseDown={(e) => dismissible && e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        className={`dialog dialog--${size}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`d${id}-t`}
        aria-describedby={description ? `d${id}-d` : undefined}
        tabIndex={-1}
      >
        <div className="dialog__head">
          <div>
            <h2 className="dialog__title" id={`d${id}-t`}>
              {title}
            </h2>
            {description && (
              <p className="dialog__desc" id={`d${id}-d`}>
                {description}
              </p>
            )}
          </div>
          {dismissible && <IconButton icon="x" label="Close" onClick={onClose} />}
        </div>
        {children && <div className="dialog__body">{children}</div>}
        {footer && <div className="dialog__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** Alias: some call sites read better as `<Modal>`. */
export const Modal = Dialog;

export interface DrawerProps {
  open: boolean;
  onClose(): void;
  title: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  /** Which edge it slides from. Default `right`. */
  side?: "right" | "left";
  initialFocus?: RefObject<HTMLElement>;
}

/** A side panel with the same focus and Escape behaviour as Dialog. */
export function Drawer({ open, onClose, title, children, footer, side = "right", initialFocus }: DrawerProps) {
  const panel = useRef<HTMLDivElement>(null);
  const id = useId().replace(/:/g, "");
  useFocusTrap(panel, open, onClose, initialFocus);
  if (!open) return null;
  return createPortal(
    <div className="overlay overlay--drawer" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={panel} className={`drawer drawer--${side}`} role="dialog" aria-modal="true" aria-labelledby={`dr${id}`} tabIndex={-1}>
        <div className="drawer__head">
          <h2 className="drawer__title" id={`dr${id}`}>
            {title}
          </h2>
          <IconButton icon="x" label="Close" onClick={onClose} />
        </div>
        <div className="drawer__body">{children}</div>
        {footer && <div className="drawer__foot">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}
