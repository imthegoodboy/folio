/** 1 QOR = 10^18 wei (EVM `msg.value`) = 10^6 uqor (native bank sends). */
export const WEI_PER_QOR = 10n ** 18n;
export const UQOR_PER_QOR = 1_000_000n;

function trimFraction(whole: bigint, frac: bigint, decimals: number, maxDecimals: number): string {
  let f = frac.toString().padStart(decimals, "0").slice(0, Math.max(0, maxDecimals));
  f = f.replace(/0+$/, "");
  const w = whole.toLocaleString("en-US");
  return f ? `${w}.${f}` : w;
}

function formatUnits(value: bigint, decimals: number, maxDecimals: number): string {
  const negative = value < 0n;
  const v = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const out = trimFraction(v / base, v % base, decimals, maxDecimals);
  return negative ? `-${out}` : out;
}

/** `1500000000000000000n` → `"1.5"` (no unit). */
export const qorAmount = (wei: bigint, maxDecimals = 6) => formatUnits(wei, 18, maxDecimals);

/** `1500000000000000000n` → `"1.5 QOR"`. */
export const formatQor = (wei: bigint, maxDecimals = 6) => `${qorAmount(wei, maxDecimals)} QOR`;

/** Native amounts: `1500000n` uqor → `"1.5 QOR"`. */
export const formatUqor = (uqor: bigint, maxDecimals = 6) => `${formatUnits(uqor, 6, maxDecimals)} QOR`;

/**
 * Parse a QOR amount typed by a person (`"1.25"`) into wei. Returns undefined
 * for anything that is not a plain non-negative decimal with at most 18 decimals.
 */
export function parseQor(input: string): bigint | undefined {
  const s = input.trim().replace(/,/g, "");
  const m = /^(\d+)(?:\.(\d{0,18}))?$/.exec(s);
  if (!m) return undefined;
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? "").padEnd(18, "0") || "0");
  return whole * WEI_PER_QOR + frac;
}

const SIZE_UNITS = ["B", "KB", "MB", "GB", "TB"];

/** Decimal (SI) units, as file managers on macOS and phones show them. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "Unknown size";
  if (bytes < 1000) return `${bytes} B`;
  let v = bytes;
  let i = 0;
  while (v >= 1000 && i < SIZE_UNITS.length - 1) {
    v /= 1000;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1).replace(/\.0$/, "")} ${SIZE_UNITS[i]}`;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** `93784` → `"1 day 2 hours"`; at most two units, rounded down. */
export function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const units: Array<[number, string]> = [
    [86_400, "day"],
    [3_600, "hour"],
    [60, "minute"],
    [1, "second"],
  ];
  const parts: string[] = [];
  let rest = s;
  for (const [size, word] of units) {
    if (parts.length === 2) break;
    const n = Math.floor(rest / size);
    if (n > 0 || (parts.length === 0 && size === 1)) {
      parts.push(plural(n, word));
      rest -= n * size;
    } else if (parts.length === 1) {
      break;
    }
  }
  return parts.join(" ");
}

const toDate = (when: Date | number) => (when instanceof Date ? when : new Date(when * 1000));

/** Unix seconds or a Date → `"3 Dec 2026, 14:05"` in the reader's locale. */
export function formatDate(when: Date | number, withTime = true): string {
  return toDate(when).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

/** `"5 minutes ago"`, `"in 2 hours"`. */
export function formatRelative(when: Date | number, now = Date.now()): string {
  const diff = Math.round((toDate(when).getTime() - now) / 1000);
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (abs < 45) return diff >= 0 ? "in a few seconds" : "just now";
  if (abs < 3_600) return rtf.format(Math.round(diff / 60), "minute");
  if (abs < 86_400) return rtf.format(Math.round(diff / 3_600), "hour");
  if (abs < 30 * 86_400) return rtf.format(Math.round(diff / 86_400), "day");
  return formatDate(when, false);
}

export const formatCount = (n: number | bigint) => (typeof n === "bigint" ? n.toLocaleString("en-US") : n.toLocaleString("en-US"));

/** UTF-8 byte length (memos and contract limits count bytes, not characters). */
export const byteLength = (s: string) => new TextEncoder().encode(s).length;
