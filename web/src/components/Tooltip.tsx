import { cloneElement, isValidElement, useEffect, useId, useState, type ReactElement, type ReactNode } from "react";

export interface TooltipProps {
  /** Tooltip text. Keep it short: it is also read by screen readers via aria-describedby. */
  content: ReactNode;
  /** One focusable element (button, link). */
  children: ReactElement;
  side?: "top" | "bottom";
}

/** Shows on hover and keyboard focus, hides on Escape. Not for essential information. */
export function Tooltip({ content, children, side = "top" }: TooltipProps) {
  const [open, setOpen] = useState(false);
  const id = `tt${useId().replace(/:/g, "")}`;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  if (!isValidElement<Record<string, unknown>>(children)) return children;
  const existing = children.props["aria-describedby"];
  const trigger = cloneElement(children, {
    "aria-describedby": [existing, id].filter(Boolean).join(" "),
  });

  return (
    <span
      className="tooltip"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocus={() => setOpen(true)}
      onBlur={() => setOpen(false)}
    >
      {trigger}
      <span role="tooltip" id={id} className={["tooltip__bubble", `tooltip__bubble--${side}`, open ? "is-open" : ""].filter(Boolean).join(" ")}>
        {content}
      </span>
    </span>
  );
}
