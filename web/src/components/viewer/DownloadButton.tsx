import { Button, type ButtonSize, type ButtonVariant } from "../Button";

export interface DownloadButtonProps {
  blob: Blob;
  /** File name to save as (the original name from the manifest). */
  name: string;
  label?: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  block?: boolean;
}

/** Strip path separators and control characters; keep the original name otherwise. */
export function safeFileName(name: string): string {
  const cleaned = name.replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, "_").trim();
  return cleaned.replace(/^\.+/, "") || "download";
}

/** Save a Blob from memory to disk under its original name. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = safeFileName(name);
  a.rel = "noopener";
  a.style.display = "none";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser time to start the download before the URL goes away.
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function DownloadButton({ blob, name, label = "Download", variant = "secondary", size = "md", block }: DownloadButtonProps) {
  return (
    <Button variant={variant} size={size} icon="download" block={block} onClick={() => saveBlob(blob, name)}>
      {label}
    </Button>
  );
}

export default DownloadButton;
