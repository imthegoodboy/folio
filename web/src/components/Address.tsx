import type { ReactNode } from "react";
import { middleEllipsis, parseParty } from "../lib/address";
import { explorerAddress, explorerTx } from "../lib/config";
import { CopyButton } from "./CopyButton";
import { Icon } from "./Icon";

export interface AddressProps {
  /** `qor1…` or `0x…`. */
  address: string;
  /** Which form to show. `auto` shows the input as given. Default `auto`. */
  format?: "auto" | "qor" | "evm";
  /** Characters kept at the start and end. Default 10 / 6. */
  head?: number;
  tail?: number;
  /** Show the whole address (wraps on small screens). */
  full?: boolean;
  /** Link to the QoreChain explorer. Default true. */
  link?: boolean;
  /** Show a copy button. Default true. */
  copy?: boolean;
  /** Text before the address, e.g. "Seller". Also used in the copy button's name. */
  label?: string;
  /** Mark as the viewer's own address ("You"). */
  you?: boolean;
}

/** An account address in mono, middle-ellipsised, with copy and explorer link. */
export function Address({ address, format = "auto", head = 10, tail = 6, full, link = true, copy = true, label, you }: AddressProps) {
  const party = parseParty(address);
  const shown = !party || format === "auto" ? address : format === "qor" ? party.qor : party.evm;
  const text = full ? shown : middleEllipsis(shown, head, tail);
  const body = <span className={["mono", "addr__text", full ? "addr__text--full" : ""].filter(Boolean).join(" ")}>{text}</span>;
  return (
    <span className="addr" title={shown}>
      {label && <span className="addr__label">{label}</span>}
      {link && party ? (
        <a className="addr__link" href={explorerAddress(shown)} target="_blank" rel="noreferrer" aria-label={`${label ? `${label} ` : ""}${shown} on the QoreChain explorer`}>
          {body}
          <Icon name="external" size={14} />
        </a>
      ) : (
        body
      )}
      {you && <span className="addr__you">You</span>}
      {copy && <CopyButton value={shown} ariaLabel={`Copy ${label ? `${label.toLowerCase()} ` : ""}address`} size="sm" />}
    </span>
  );
}

export interface HashProps {
  /** Hex value (`0x…` or bare), e.g. a content root or envelope hash. */
  value: string;
  head?: number;
  tail?: number;
  full?: boolean;
  /** Optional link target (e.g. an explorer page). */
  href?: string;
  copy?: boolean;
  /** Visible text before the value. */
  label?: string;
  /** What the value is, for the copy button's accessible name when there is no visible label. */
  name?: string;
}

/** A hash or other long identifier in mono with middle ellipsis and copy. */
export function Hash({ value, head = 10, tail = 8, full, href, copy = true, label, name }: HashProps) {
  const text = full ? value : middleEllipsis(value, head, tail);
  const what = (label ?? name)?.toLowerCase() ?? "value";
  const body = <span className={["mono", "addr__text", full ? "addr__text--full" : ""].filter(Boolean).join(" ")}>{text}</span>;
  return (
    <span className="addr" title={value}>
      {label && <span className="addr__label">{label}</span>}
      {href ? (
        <a className="addr__link" href={href} target="_blank" rel="noreferrer">
          {body}
          <Icon name="external" size={14} />
        </a>
      ) : (
        body
      )}
      {copy && <CopyButton value={value} ariaLabel={`Copy ${what}`} size="sm" />}
    </span>
  );
}

export interface TxLinkProps {
  /** Native (hex, any case) or EVM (`0x…`) transaction hash. */
  hash: string;
  /** Visible text. Default: the shortened hash. */
  children?: ReactNode;
  /** Also show a copy button. Default false. */
  copy?: boolean;
}

/** Link to a transaction on the QoreChain explorer. */
export function TxLink({ hash, children, copy }: TxLinkProps) {
  return (
    <span className="addr">
      <a className="addr__link txlink" href={explorerTx(hash)} target="_blank" rel="noreferrer" aria-label={`Transaction ${hash} on the QoreChain explorer`}>
        {children ?? <span className="mono addr__text">{middleEllipsis(hash.replace(/^0x/i, "").toUpperCase(), 8, 6)}</span>}
        <Icon name="external" size={14} />
      </a>
      {copy && <CopyButton value={hash} ariaLabel="Copy transaction hash" size="sm" />}
    </span>
  );
}
