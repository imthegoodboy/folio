import { useEffect, useState, type ReactNode } from "react";
import { formatBytes } from "../../lib/format";
import { Callout } from "../Callout";
import { ErrorState } from "../EmptyState";
import { SkeletonText } from "../Skeleton";

export interface TextViewerProps {
  blob: Blob;
  /** MIME type (text/plain, text/markdown, application/json, text/csv…). */
  type: string;
  name?: string;
  /** Bytes read for display; the rest is cut with a notice. Default 2 MB. */
  maxBytes?: number;
  /** Rows shown for CSV. Default 500. */
  maxRows?: number;
}

type Mode = "csv" | "json" | "plain";

function modeOf(type: string, name?: string): Mode {
  const t = type.toLowerCase();
  const n = name?.toLowerCase() ?? "";
  if (t === "text/csv" || t === "text/tab-separated-values" || n.endsWith(".csv") || n.endsWith(".tsv")) return "csv";
  if (t === "application/json" || n.endsWith(".json")) return "json";
  return "plain";
}

/** RFC 4180-style CSV parsing: quotes, escaped quotes, newlines inside quotes. */
function parseCsv(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= maxRows + 1) return rows;
    } else cell += ch;
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** Shows text from memory as plain text (never as HTML), pretty JSON, or a CSV table. */
export function TextViewer({ blob, type, name, maxBytes = 2_000_000, maxRows = 500 }: TextViewerProps) {
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const truncated = blob.size > maxBytes;
  const mode = modeOf(type, name);

  useEffect(() => {
    let live = true;
    setText(null);
    setError(null);
    blob
      .slice(0, maxBytes)
      .text()
      .then((t) => live && setText(t))
      .catch(() => live && setError("The file could not be read as text."));
    return () => {
      live = false;
    };
  }, [blob, maxBytes]);

  if (error) return <ErrorState title="The text could not be shown" error={error} compact />;
  if (text === null) {
    return (
      <div className="viewer viewer--text" aria-busy="true">
        <div className="viewer__text-pad">
          <SkeletonText lines={8} />
        </div>
      </div>
    );
  }

  let body: ReactNode;
  if (mode === "csv") {
    const rows = parseCsv(text, type.includes("tab-separated") || name?.toLowerCase().endsWith(".tsv") ? "\t" : ",", maxRows);
    const [head, ...rest] = rows;
    body = (
      <div className="viewer__table-wrap" tabIndex={0} aria-label="Table">
        <table className="viewer__table">
          {head && (
            <thead>
              <tr>
                {head.map((h, i) => (
                  <th key={i} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
          )}
          <tbody>
            {rest.slice(0, maxRows).map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j}>{c}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        {rest.length > maxRows && <p className="viewer__note">Showing the first {maxRows} rows. Download the file to see all of them.</p>}
      </div>
    );
  } else {
    let shown = text;
    if (mode === "json" && !truncated) {
      try {
        shown = JSON.stringify(JSON.parse(text), null, 2);
      } catch {
        shown = text;
      }
    }
    body = (
      <pre className="viewer__text" tabIndex={0} aria-label={name ?? "Text"}>
        {shown}
      </pre>
    );
  }

  return (
    <div className="viewer viewer--text">
      {truncated && (
        <div className="viewer__text-pad">
          <Callout tone="info">
            This file is {formatBytes(blob.size)}. The viewer shows the first {formatBytes(maxBytes)}; download it to read everything.
          </Callout>
        </div>
      )}
      {body}
    </div>
  );
}

export default TextViewer;
