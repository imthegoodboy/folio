import { useEffect, useRef, useState } from "react";
import { Icon } from "./Icon";

export interface CopyButtonProps {
  value: string;
  /** Visible text. Omit for an icon-only button (then `ariaLabel` is used). */
  label?: string;
  /** Accessible name for the icon-only form. Default "Copy". */
  ariaLabel?: string;
  size?: "sm" | "md";
  onCopied?: () => void;
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Older browsers or no permission: fall back to a hidden textarea.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

export function CopyButton({ value, label, ariaLabel = "Copy", size = "md", onCopied }: CopyButtonProps) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<number>();
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const copy = async () => {
    const ok = await writeClipboard(value);
    setState(ok ? "copied" : "failed");
    if (ok) onCopied?.();
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setState("idle"), 1600);
  };

  const text = state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : label;
  return (
    <button
      type="button"
      className={["copy-btn", `copy-btn--${size}`, label ? "copy-btn--text" : ""].filter(Boolean).join(" ")}
      onClick={() => void copy()}
      aria-label={label ? undefined : state === "copied" ? "Copied" : ariaLabel}
      title={label ? undefined : ariaLabel}
    >
      <Icon name={state === "copied" ? "check" : state === "failed" ? "x" : "copy"} size={size === "sm" ? 14 : 16} />
      {label && <span>{text}</span>}
      <span className="visually-hidden" aria-live="polite">
        {state === "copied" ? "Copied to the clipboard" : state === "failed" ? "Could not copy" : ""}
      </span>
    </button>
  );
}
