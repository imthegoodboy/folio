import { useState, type FormEvent } from "react";
import { Button } from "../components/Button";
import { Callout } from "../components/Callout";
import { Card, CardHeader } from "../components/Card";
import { Dropzone } from "../components/Dropzone";
import { MarketRequired } from "../components/market/MarketRequired";
import { RecipientsInput } from "../components/market/RecipientsInput";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { Stepper, type Step } from "../components/Stepper";
import { ConnectGate } from "../components/WalletButton";
import type { Party } from "../lib/address";
import { LIMITS } from "../lib/config";

export interface SendInput {
  file: File;
  recipients: Party[];
}

export interface SendFormProps {
  /** Sender's owner address (refused as a recipient). */
  self?: string;
  onSend?: (input: SendInput) => void;
  progress?: Step[];
  busy?: boolean;
  error?: string | null;
  maxFileBytes?: number;
}

export function SendForm({ self, onSend, progress, busy, error, maxFileBytes = LIMITS.maxFileBytes }: SendFormProps) {
  const [file, setFile] = useState<File | null>(null);
  const [recipients, setRecipients] = useState<Party[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const fileError = submitted && !file ? "Choose the file to send." : undefined;
  const recipientError = submitted && recipients.length === 0 ? "Add at least one recipient." : undefined;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!file || recipients.length === 0 || !onSend) return;
    onSend({ file, recipients });
  };

  return (
    <form className="send" onSubmit={submit} noValidate>
      <Card as="section" aria-labelledby="send-file">
        <CardHeader title={<span id="send-file">File</span>} description="Encrypted in this browser. The name and type are sealed inside it too." />
        <Dropzone file={file} onFile={setFile} onClear={() => setFile(null)} maxBytes={maxFileBytes} disabled={busy} error={fileError} />
      </Card>
      <Card as="section" aria-labelledby="send-to">
        <CardHeader
          title={<span id="send-to">Recipients</span>}
          description="The key is sealed to every active Folio key of each account. Recipients need a Folio key to open it."
        />
        <RecipientsInput value={recipients} onChange={setRecipients} self={self} disabled={busy} error={recipientError} />
      </Card>
      <div className="send__foot">
        <Callout tone="info" title="Public on chain">
          The share records your account, the recipients' accounts and hashes of the envelope and the encrypted file. Not the contents.
        </Callout>
        <Button type="submit" size="lg" icon="send" loading={busy} disabled={!onSend}>
          Encrypt and send
        </Button>
        {progress && progress.length > 0 && <Stepper steps={progress} label="Sending progress" />}
        {error && (
          <Callout tone="error" live>
            {error}
          </Callout>
        )}
      </div>
    </form>
  );
}

export default function Send() {
  usePageTitle("Send privately");
  return (
    <div className="container container--narrow page">
      <PageHeader
        title="Send a file privately"
        description={`Seal a file to up to ${LIMITS.maxShareRecipients} QoreX accounts at once. No payment and no escrow: only their Folio keys can open it.`}
      />
      <ConnectGate reason="Shares are signed by your Folio key on behalf of your QoreX account.">
        {(owner) => (
          <MarketRequired what="the send form">
            <SendForm self={owner.evm} />
          </MarketRequired>
        )}
      </ConnectGate>
    </div>
  );
}
