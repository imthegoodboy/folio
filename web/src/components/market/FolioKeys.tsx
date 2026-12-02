import { useState, type FormEvent, type ReactNode } from "react";
import type { FolioKeySummary } from "../../types";
import { formatDate, formatUqor } from "../../lib/format";
import type { Remote } from "../../lib/remote";
import { Address } from "../Address";
import { Badge } from "../Badge";
import { Button } from "../Button";
import { Callout } from "../Callout";
import { EmptyState, ErrorState } from "../EmptyState";
import { Checkbox, Field, Input } from "../Form";
import { Icon } from "../Icon";
import { Skeleton } from "../Skeleton";

function Flag({ ok, children }: { ok: boolean | undefined; children: ReactNode }) {
  if (ok === undefined) return null;
  return (
    <li className={["fkey__flag", ok ? "is-ok" : "is-missing"].join(" ")}>
      <Icon name={ok ? "check" : "minus"} size={14} strokeWidth={2.25} />
      <span>
        {children}
        <span className="visually-hidden">{ok ? ": yes" : ": not yet"}</span>
      </span>
    </li>
  );
}

export interface FolioKeyCardProps {
  folioKey: FolioKeySummary;
  /** Buttons: Unlock, Lock, Top up, Unlink… */
  actions?: ReactNode;
}

export function FolioKeyCard({ folioKey: k, actions }: FolioKeyCardProps) {
  return (
    <li className={["fkey", k.active ? "" : "fkey--inactive"].filter(Boolean).join(" ")}>
      <div className="fkey__top">
        <span className="fkey__icon" aria-hidden>
          <Icon name="key" size={18} />
        </span>
        <div className="fkey__id">
          <Address address={k.address} head={10} tail={6} label="Folio key" />
          <span className="fkey__sub">{k.linkedAt ? `Linked ${formatDate(k.linkedAt)}` : "Not linked yet"}</span>
        </div>
        <div className="fkey__badges">
          {k.thisDevice && <Badge variant="solid">This browser</Badge>}
          {k.thisDevice && k.locked !== undefined && (
            <Badge variant="outline" icon={k.locked ? "lock" : "unlock"}>
              {k.locked ? "Locked" : "Unlocked"}
            </Badge>
          )}
          {!k.active && (
            <Badge variant="muted" icon="x">
              Unlinked
            </Badge>
          )}
        </div>
      </div>
      <ul className="fkey__flags" aria-label="Setup">
        <Flag ok={k.pqcRegistered}>ML-DSA-87 key registered</Flag>
        <Flag ok={k.kemRegistered}>ML-KEM-1024 key registered</Flag>
        <Flag ok={k.cardPublished}>Recipient card published</Flag>
        <Flag ok={k.windowOpen}>Contract window open</Flag>
      </ul>
      <div className="fkey__foot">
        {k.balanceUqor !== undefined && (
          <span className="fkey__balance">
            Balance <strong className="tabular">{formatUqor(k.balanceUqor, 4)}</strong>
          </span>
        )}
        {actions && <div className="fkey__actions">{actions}</div>}
      </div>
    </li>
  );
}

export interface FolioKeyListProps {
  state: Remote<FolioKeySummary[]>;
  renderActions?: (k: FolioKeySummary) => ReactNode;
  /** Shown in the empty state (e.g. a "Create a Folio key" button). */
  emptyActions?: ReactNode;
}

export function FolioKeyList({ state, renderActions, emptyActions }: FolioKeyListProps) {
  if (state.status === "loading") {
    return (
      <div aria-busy="true" className="stack-sm">
        <span className="visually-hidden" role="status">
          Loading Folio keys
        </span>
        <Skeleton height={120} radius={14} block />
      </div>
    );
  }
  if (state.status === "error") return <ErrorState error={state.error} onRetry={state.retry} compact />;
  if (state.data.length === 0) {
    return (
      <EmptyState icon="key" title="No Folio key yet" actions={emptyActions} compact>
        A Folio key lives in this browser. It holds your post-quantum keys, receives files sealed to you and signs your listings and purchases.
      </EmptyState>
    );
  }
  return (
    <ul className="fkeys" aria-label="Folio keys">
      {state.data.map((k) => (
        <FolioKeyCard key={k.address} folioKey={k} actions={renderActions?.(k)} />
      ))}
    </ul>
  );
}

/** Rough passphrase strength: length and character variety. Shown as words, not colour. */
export function passphraseStrength(p: string): { score: 0 | 1 | 2 | 3; label: string } {
  if (p.length === 0) return { score: 0, label: "" };
  const variety = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(p)).length;
  const words = p.trim().split(/\s+/).length;
  if (p.length >= 20 || (words >= 4 && p.length >= 16)) return { score: 3, label: "Strong" };
  if (p.length >= 12 && variety >= 2) return { score: 2, label: "Good" };
  return { score: 1, label: "Too weak" };
}

export const MIN_PASSPHRASE = 12;

export interface PassphraseFormProps {
  /** Called with a passphrase that passed the checks. */
  onSubmit(passphrase: string): void;
  busy?: boolean;
  error?: string | null;
  /** Button text. Default "Create Folio key". */
  submitLabel?: string;
}

/** Choose the passphrase that encrypts the Folio key in this browser (Argon2id + AES-256-GCM). */
export function PassphraseForm({ onSubmit, busy, error, submitLabel = "Create Folio key" }: PassphraseFormProps) {
  const [pass, setPass] = useState("");
  const [again, setAgain] = useState("");
  const [show, setShow] = useState(false);
  const [touched, setTouched] = useState(false);
  const strength = passphraseStrength(pass);
  const tooShort = pass.length < MIN_PASSPHRASE;
  const mismatch = again.length > 0 && again !== pass;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTouched(true);
    if (tooShort || pass !== again) return;
    onSubmit(pass);
  };

  return (
    <form className="stack" onSubmit={submit} noValidate>
      <Field
        label="Passphrase"
        hint={`At least ${MIN_PASSPHRASE} characters. A few unrelated words work well. Folio cannot recover it.`}
        error={touched && tooShort ? `Use at least ${MIN_PASSPHRASE} characters.` : undefined}
        aside={strength.label ? `Strength: ${strength.label}` : undefined}
      >
        <Input type={show ? "text" : "password"} autoComplete="new-password" value={pass} onChange={(e) => setPass(e.target.value)} disabled={busy} />
      </Field>
      <div className="meter" aria-hidden>
        {[1, 2, 3].map((i) => (
          <span key={i} className={["meter__seg", strength.score >= i ? "is-on" : ""].filter(Boolean).join(" ")} />
        ))}
      </div>
      <Field label="Repeat passphrase" error={(touched || again.length >= pass.length) && mismatch ? "The two passphrases are different." : undefined}>
        <Input type={show ? "text" : "password"} autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} disabled={busy} />
      </Field>
      <Checkbox checked={show} onChange={setShow} label="Show passphrase" />
      {error && (
        <Callout tone="error" live>
          {error}
        </Callout>
      )}
      <div>
        <Button type="submit" size="lg" loading={busy} icon="key">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

export interface RecoveryKitProps {
  /** Save the recovery kit text file. */
  onDownload(): void;
  /** Called once the person confirms they stored it. */
  onConfirm(): void;
  downloaded?: boolean;
}

/** Shown once at creation: the person must save the recovery kit before continuing. */
export function RecoveryKit({ onDownload, onConfirm, downloaded }: RecoveryKitProps) {
  const [saved, setSaved] = useState(false);
  return (
    <div className="stack">
      <Callout tone="warning" title="Save your recovery kit now">
        The kit is a text file with your Folio key's recovery phrase, your account and instructions. It is shown only once. Anyone with it can open the files
        sealed to this key, so keep it offline.
      </Callout>
      <div className="row">
        <Button icon="download" variant={downloaded ? "secondary" : "primary"} onClick={onDownload}>
          {downloaded ? "Download again" : "Download recovery kit"}
        </Button>
      </div>
      <Checkbox checked={saved} onChange={setSaved} disabled={!downloaded} label="I saved the recovery kit somewhere safe" description="Without it, a lost browser means linking a new key and waiting for sellers to redeliver." />
      <div>
        <Button size="lg" onClick={onConfirm} disabled={!saved || !downloaded} iconAfter="arrowRight">
          Continue
        </Button>
      </div>
    </div>
  );
}

export interface UnlockFormProps {
  onUnlock(passphrase: string): void;
  busy?: boolean;
  error?: string | null;
}

export function UnlockForm({ onUnlock, busy, error }: UnlockFormProps) {
  const [pass, setPass] = useState("");
  return (
    <form
      className="stack-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (pass) onUnlock(pass);
      }}
    >
      <Field label="Passphrase" hint="Unlocks your Folio key in this browser. It locks again after 15 minutes without activity.">
        <Input type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} disabled={busy} />
      </Field>
      {error && (
        <Callout tone="error" live>
          {error}
        </Callout>
      )}
      <div>
        <Button type="submit" icon="unlock" loading={busy} disabled={!pass}>
          Unlock
        </Button>
      </div>
    </form>
  );
}
