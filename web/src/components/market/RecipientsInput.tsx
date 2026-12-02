import { useState, type KeyboardEvent } from "react";
import { middleEllipsis, parseParty, type Party } from "../../lib/address";
import { LIMITS } from "../../lib/config";
import { Button, IconButton } from "../Button";
import { Field, Input } from "../Form";

export interface RecipientsInputProps {
  value: Party[];
  onChange(next: Party[]): void;
  /** Maximum recipients. Default 32 (FolioMarket MAX_SHARE_RECIPIENTS). */
  max?: number;
  /** The sender's own account, refused as a recipient. */
  self?: string;
  disabled?: boolean;
  error?: string;
}

/** Add QoreX accounts (qor1… or 0x…) one by one or pasted as a list. */
export function RecipientsInput({ value, onChange, max = LIMITS.maxShareRecipients, self, disabled, error }: RecipientsInputProps) {
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const selfParty = self ? parseParty(self) : undefined;

  const add = () => {
    const parts = draft.split(/[\s,;]+/).filter(Boolean);
    if (parts.length === 0) return;
    const next = [...value];
    const bad: string[] = [];
    for (const p of parts) {
      const party = parseParty(p);
      if (!party) {
        bad.push(p);
        continue;
      }
      if (selfParty && party.evm === selfParty.evm) {
        setProblem("That is your own account.");
        continue;
      }
      if (next.some((r) => r.evm === party.evm)) continue;
      if (next.length >= max) {
        setProblem(`A share can go to at most ${max} accounts.`);
        break;
      }
      next.push(party);
    }
    onChange(next);
    if (bad.length) {
      setProblem(`Not a QoreChain address: ${bad.map((b) => middleEllipsis(b, 10, 4)).join(", ")}`);
      setDraft(bad.join(" "));
    } else {
      setDraft("");
      if (next.length < max) setProblem(null);
    }
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      add();
    }
  };

  return (
    <div className="recipients">
      <Field
        label="Recipients"
        hint={`QoreX accounts, qor1… or 0x…. Press Enter to add; paste several separated by spaces or commas. Up to ${max}.`}
        error={error ?? problem ?? undefined}
        aside={`${value.length} of ${max}`}
      >
        <div className="recipients__add">
          <Input mono placeholder="qor1…" value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} disabled={disabled || value.length >= max} autoComplete="off" spellCheck={false} />
          <Button variant="secondary" onClick={add} disabled={disabled || !draft.trim()}>
            Add
          </Button>
        </div>
      </Field>
      {value.length > 0 && (
        <ul className="recipients__list" aria-label="Recipients added">
          {value.map((r) => (
            <li key={r.evm} className="recipients__item">
              <span className="mono" title={r.qor}>
                {middleEllipsis(r.qor, 12, 6)}
              </span>
              <IconButton icon="x" size="sm" label={`Remove ${r.qor}`} onClick={() => onChange(value.filter((x) => x.evm !== r.evm))} disabled={disabled} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
