import { useEffect, useState } from "react";
import { formatDate, formatDuration } from "../../lib/format";

export interface TimeLeftProps {
  /** Deadline, unix seconds. */
  until: number;
  /** Text before the duration while it runs. Default "". */
  prefix?: string;
  /** Text shown once the deadline passed. Default "Ended". */
  ended?: string;
}

/** "2 hours 5 minutes left", updating every 30 s; the exact time in a tooltip. */
export function TimeLeft({ until, prefix = "", ended = "Ended" }: TimeLeftProps) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => window.clearInterval(t);
  }, []);
  const left = until - now;
  return (
    <time dateTime={new Date(until * 1000).toISOString()} title={formatDate(until)} className="tabular">
      {left > 0 ? `${prefix}${formatDuration(left)} left` : ended}
    </time>
  );
}
