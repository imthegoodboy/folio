import type { ReactNode } from "react";

export interface Stat {
  label: string;
  /** Already formatted, e.g. "1,204" or "312.5 QOR". */
  value: ReactNode;
  /** Small line under the value. */
  hint?: ReactNode;
}

export interface StatsStripProps {
  /** Nothing renders until stats are passed (no placeholders, no zeros). */
  stats?: Stat[] | null;
  /** Accessible name. Default "Folio on QoreChain". */
  label?: string;
}

export function StatsStrip({ stats, label = "Folio on QoreChain" }: StatsStripProps) {
  if (!stats || stats.length === 0) return null;
  return (
    <section className="stats" aria-label={label}>
      <dl className="stats__list">
        {stats.map((s) => (
          <div className="stats__item" key={s.label}>
            <dt className="stats__label">{s.label}</dt>
            <dd className="stats__value">{s.value}</dd>
            {s.hint && <dd className="stats__hint">{s.hint}</dd>}
          </div>
        ))}
      </dl>
    </section>
  );
}
