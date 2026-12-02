import { CopyButton } from "./CopyButton";

export interface CodeBlockProps {
  code: string;
  /** Label shown in the header, e.g. "JSON" or a file path. */
  label?: string;
  /** Show a copy button. Default true. */
  copy?: boolean;
  /** Limit the height and scroll inside. */
  maxHeight?: number;
  /** Wrap long lines instead of scrolling sideways. */
  wrap?: boolean;
}

export function CodeBlock({ code, label, copy = true, maxHeight, wrap }: CodeBlockProps) {
  return (
    <div className="codeblock">
      {(label || copy) && (
        <div className="codeblock__head">
          <span className="codeblock__label">{label}</span>
          {copy && <CopyButton value={code} label="Copy" size="sm" />}
        </div>
      )}
      <pre className={["codeblock__pre", wrap ? "codeblock__pre--wrap" : ""].filter(Boolean).join(" ")} style={maxHeight ? { maxHeight } : undefined} tabIndex={0}>
        <code>{code}</code>
      </pre>
    </div>
  );
}
