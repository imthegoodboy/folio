import type { CSSProperties, ReactNode } from "react";

export interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  /** Border radius. Default 6. */
  radius?: number | string;
  /** Render as a block (full line) instead of inline-block. */
  block?: boolean;
  style?: CSSProperties;
  className?: string;
}

/** A placeholder shape. Decorative: wrap groups in an element with `aria-busy` and a label. */
export function Skeleton({ width = "100%", height = 14, radius = 6, block, style, className }: SkeletonProps) {
  return (
    <span
      className={["skeleton", block ? "skeleton--block" : "", className ?? ""].filter(Boolean).join(" ")}
      style={{ width, height, borderRadius: radius, ...style }}
      aria-hidden
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  /** Width of the last line. */
  lastWidth?: string;
}

export function SkeletonText({ lines = 3, lastWidth = "60%" }: SkeletonTextProps) {
  return (
    <span className="skeleton-text" aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} block height={12} width={i === lines - 1 ? lastWidth : "100%"} />
      ))}
    </span>
  );
}

/** Screen-reader announcement + visual skeleton children. */
export function LoadingRegion({ label = "Loading", children }: { label?: string; children: ReactNode }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <span className="visually-hidden">{label}</span>
      {children}
    </div>
  );
}
