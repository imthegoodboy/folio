import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";
import { formatBytes } from "../lib/format";
import { fileKind, KIND_ICON, typeLabel } from "../lib/files";
import { Button } from "./Button";
import { Icon } from "./Icon";

export interface DropzoneProps {
  /** Called with the chosen file once it passes `maxBytes` and `accept`. */
  onFile(file: File): void;
  /** The chosen file, to show its name, size and type. */
  file?: File | null;
  /** Called when the person removes the chosen file. */
  onClear?: () => void;
  /** Largest allowed file in bytes. */
  maxBytes?: number;
  /** `accept` attribute for the file picker, e.g. "application/pdf,image/*". */
  accept?: string;
  /** Main line. Default "Drop a file here, or choose one". */
  label?: ReactNode;
  /** Second line, e.g. what happens to the file. */
  hint?: ReactNode;
  disabled?: boolean;
  /** External error (e.g. the file could not be read). */
  error?: ReactNode;
}

function matchesAccept(file: File, accept?: string): boolean {
  if (!accept) return true;
  const rules = accept.split(",").map((r) => r.trim().toLowerCase()).filter(Boolean);
  const type = file.type.toLowerCase();
  const name = file.name.toLowerCase();
  return rules.some((r) => (r.startsWith(".") ? name.endsWith(r) : r.endsWith("/*") ? type.startsWith(r.slice(0, -1)) : type === r));
}

/** Drag and drop or click to choose one file. Keyboard: Enter/Space opens the picker. */
export function Dropzone({ onFile, file, onClear, maxBytes, accept, label, hint, disabled, error }: DropzoneProps) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const id = useId().replace(/:/g, "");

  const take = (f: File | undefined) => {
    if (!f) return;
    if (maxBytes !== undefined && f.size > maxBytes) {
      setProblem(`${f.name} is ${formatBytes(f.size)}. The limit is ${formatBytes(maxBytes)}.`);
      return;
    }
    if (f.size === 0) {
      setProblem(`${f.name} is empty.`);
      return;
    }
    if (!matchesAccept(f, accept)) {
      setProblem(`${f.name} is not a supported file type.`);
      return;
    }
    setProblem(null);
    onFile(f);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    if (disabled) return;
    take(e.dataTransfer.files?.[0]);
  };

  const shownError = error ?? problem;

  if (file) {
    const kind = fileKind(file.type, file.name);
    return (
      <div className="dropzone dropzone--filled">
        <span className="dropzone__glyph">
          <Icon name={KIND_ICON[kind]} size={24} />
        </span>
        <div className="dropzone__file">
          <span className="dropzone__name">{file.name}</span>
          <span className="dropzone__meta">
            {typeLabel(file.type, file.name)} · {formatBytes(file.size)}
            {file.type ? ` · ${file.type}` : ""}
          </span>
        </div>
        {onClear && (
          <Button variant="secondary" size="sm" onClick={onClear} disabled={disabled}>
            Change file
          </Button>
        )}
      </div>
    );
  }

  return (
    <div>
      <div
        className={["dropzone", over ? "dropzone--over" : "", disabled ? "dropzone--disabled" : "", shownError ? "dropzone--invalid" : ""].filter(Boolean).join(" ")}
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-disabled={disabled || undefined}
        aria-describedby={`${id}-hint${shownError ? ` ${id}-err` : ""}`}
        onClick={() => !disabled && input.current?.click()}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            input.current?.click();
          }
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          if (!disabled) setOver(true);
        }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
        }}
        onDrop={onDrop}
      >
        <span className="dropzone__icon">
          <Icon name="upload" size={22} />
        </span>
        <span className="dropzone__label">{label ?? "Drop a file here, or choose one"}</span>
        <span className="dropzone__hint" id={`${id}-hint`}>
          {hint}
          {hint && maxBytes !== undefined ? " · " : ""}
          {maxBytes !== undefined ? `Up to ${formatBytes(maxBytes)}` : ""}
        </span>
        <input
          ref={input}
          type="file"
          className="visually-hidden"
          tabIndex={-1}
          accept={accept}
          disabled={disabled}
          onChange={(e) => {
            take(e.target.files?.[0]);
            e.target.value = "";
          }}
          aria-hidden
        />
      </div>
      {shownError && (
        <p className="field__error" id={`${id}-err`} role="alert">
          <Icon name="alertCircle" size={16} />
          <span>{shownError}</span>
        </p>
      )}
    </div>
  );
}
