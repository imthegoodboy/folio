import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { IconButton } from "./Button";
import { Icon, type IconName } from "./Icon";

export type ToastTone = "info" | "success" | "warning" | "error";

export interface ToastInput {
  title: ReactNode;
  description?: ReactNode;
  tone?: ToastTone;
  /** Milliseconds before it hides. Default 6000 (errors: 10000). 0 keeps it until closed. */
  duration?: number;
  /** One action, e.g. a link to the transaction. */
  action?: ReactNode;
}

interface ToastItem extends ToastInput {
  id: number;
}

export interface ToastApi {
  /** Show a toast; returns its id. */
  show(toast: ToastInput): number;
  dismiss(id: number): void;
}

const ToastContext = createContext<ToastApi | null>(null);
const ICON: Record<ToastTone, IconName> = { info: "info", success: "checkCircle", warning: "alert", error: "xCircle" };
const LABEL: Record<ToastTone, string> = { info: "Note", success: "Done", warning: "Warning", error: "Error" };

function ToastView({ toast, onClose }: { toast: ToastItem; onClose(): void }) {
  const tone = toast.tone ?? "info";
  const duration = toast.duration ?? (tone === "error" ? 10_000 : 6_000);
  const [paused, setPaused] = useState(false);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    if (duration === 0 || paused) return;
    const t = window.setTimeout(() => close.current(), duration);
    return () => window.clearTimeout(t);
  }, [duration, paused]);

  return (
    <div
      className={`toast toast--${tone}`}
      role={tone === "error" ? "alert" : undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon name={ICON[tone]} size={20} className="toast__icon" title={LABEL[tone]} />
      <div className="toast__body">
        <p className="toast__title">{toast.title}</p>
        {toast.description && <p className="toast__desc">{toast.description}</p>}
        {toast.action && <div className="toast__action">{toast.action}</div>}
      </div>
      <IconButton icon="x" label="Dismiss" size="sm" onClick={onClose} />
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const next = useRef(1);

  const dismiss = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const show = useCallback((toast: ToastInput) => {
    const id = next.current++;
    setToasts((t) => [...t.slice(-3), { ...toast, id }]);
    return id;
  }, []);

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);
  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toasts" aria-live="polite" aria-label="Notifications">
        {toasts.map((t) => (
          <ToastView key={t.id} toast={t} onClose={() => dismiss(t.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>.");
  return ctx;
}
