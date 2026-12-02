import type { ReactNode } from "react";

export interface KeyValueItem {
  /** Row label. */
  label: ReactNode;
  value: ReactNode;
  /** Monospace value (hashes, addresses, numbers). */
  mono?: boolean;
  /** Small text under the value. */
  hint?: ReactNode;
}

export interface KeyValueProps {
  items: KeyValueItem[];
  /** Two columns on wide screens. */
  columns?: 1 | 2;
  /** Accessible name for the list. */
  label?: string;
}

/** A definition list: labels on the left, values on the right; stacked on phones. */
export function KeyValue({ items, columns = 1, label }: KeyValueProps) {
  return (
    <dl className={`kv kv--cols-${columns}`} aria-label={label}>
      {items.map((item, i) => (
        <div className="kv__row" key={i}>
          <dt className="kv__key">{item.label}</dt>
          <dd className={["kv__value", item.mono ? "mono" : ""].filter(Boolean).join(" ")}>
            {item.value}
            {item.hint && <span className="kv__hint">{item.hint}</span>}
          </dd>
        </div>
      ))}
    </dl>
  );
}
