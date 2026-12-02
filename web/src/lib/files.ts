import type { IconName } from "../components/Icon";

export type FileKind = "pdf" | "image" | "audio" | "video" | "text" | "archive" | "code" | "other";

const TEXT_TYPES = new Set(["application/json", "text/csv", "text/markdown", "text/plain", "application/x-ndjson", "text/tab-separated-values"]);
const CODE_EXT = /\.(js|ts|tsx|jsx|py|rs|go|sol|c|h|cpp|java|kt|swift|rb|sh|sql|yaml|yml|toml|xml|html|css)$/i;
const ARCHIVE = /zip|tar|gzip|x-7z|x-rar|x-bzip|x-xz/;

/** What kind of file this is, from its MIME type (and name as a tie-breaker). */
export function fileKind(type: string | undefined, name?: string): FileKind {
  const t = (type ?? "").toLowerCase();
  if (t === "application/pdf" || (!t && name?.toLowerCase().endsWith(".pdf"))) return "pdf";
  if (t.startsWith("image/")) return "image";
  if (t.startsWith("audio/")) return "audio";
  if (t.startsWith("video/")) return "video";
  if (ARCHIVE.test(t) || /\.(zip|tar|gz|tgz|7z|rar)$/i.test(name ?? "")) return "archive";
  if (name && CODE_EXT.test(name)) return "code";
  if (t.startsWith("text/") || TEXT_TYPES.has(t) || /\.(txt|md|json|csv|tsv)$/i.test(name ?? "")) return "text";
  return "other";
}

export const KIND_LABEL: Record<FileKind, string> = {
  pdf: "PDF",
  image: "Image",
  audio: "Audio",
  video: "Video",
  text: "Text",
  archive: "Archive",
  code: "Code",
  other: "File",
};

export const KIND_ICON: Record<FileKind, IconName> = {
  pdf: "fileText",
  image: "image",
  audio: "music",
  video: "video",
  text: "fileText",
  archive: "archive",
  code: "code",
  other: "file",
};

/** Short type label for a card: "PDF", "PNG", "MP4", "CSV"… */
export function typeLabel(type: string | undefined, name?: string): string {
  const kind = fileKind(type, name);
  if (kind === "pdf") return "PDF";
  const ext = name?.includes(".") ? name.split(".").pop() : undefined;
  if (ext && ext.length <= 5) return ext.toUpperCase();
  const sub = (type ?? "").split("/")[1]?.split(/[+;]/)[0];
  if (sub && sub.length <= 6 && !sub.startsWith("x-") && sub !== "octet-stream") return sub.toUpperCase();
  return KIND_LABEL[kind];
}

/** Can the in-browser viewer show this type? */
export function isViewable(type: string | undefined, name?: string): boolean {
  const kind = fileKind(type, name);
  if (kind === "image") return /^image\/(png|jpeg|gif|webp|avif|bmp|svg\+xml)$/i.test(type ?? "");
  return kind === "pdf" || kind === "audio" || kind === "video" || kind === "text" || kind === "code";
}
