import { useState, type FormEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { Button } from "../components/Button";
import { Callout } from "../components/Callout";
import { Card, CardHeader } from "../components/Card";
import { Dropzone } from "../components/Dropzone";
import { Field, Input } from "../components/Form";
import { Icon } from "../components/Icon";
import { NotConfigured } from "../components/market/NotConfigured";
import { PageHeader, usePageTitle } from "../components/PageHeader";
import { VerificationList, summarizeChecks, type Check } from "../components/VerificationList";
import { LIMITS, MARKET_ADDRESS } from "../lib/config";

export interface VerifyInput {
  file: File;
  listingId: string;
}

export interface VerifyViewProps {
  /** Hash the file in this browser and compare it with the listing's published fingerprint. */
  onCheck?: (input: VerifyInput) => void;
  checks?: Check[];
  busy?: boolean;
  error?: string | null;
  initialListingId?: string;
}

export function VerifyView({ onCheck, checks, busy, error, initialListingId = "" }: VerifyViewProps) {
  const [file, setFile] = useState<File | null>(null);
  const [listingId, setListingId] = useState(initialListingId);
  const [submitted, setSubmitted] = useState(false);
  const idOk = /^[1-9]\d{0,19}$/.test(listingId.trim());
  const result = checks && checks.length > 0 ? summarizeChecks(checks) : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!file || !idOk || !onCheck) return;
    onCheck({ file, listingId: listingId.trim() });
  };

  return (
    <div className="verify">
      <form className="verify__form" onSubmit={submit} noValidate>
        <Card>
          <CardHeader title="Check a copy" description="The file is hashed in this browser with SHA3-256. It is not uploaded." />
          <div className="stack">
            <Dropzone
              file={file}
              onFile={setFile}
              onClear={() => setFile(null)}
              maxBytes={LIMITS.maxFileBytes}
              disabled={busy}
              error={submitted && !file ? "Choose the file you want to check." : undefined}
            />
            <Field label="Listing number" hint="The number in the listing's link, /l/12." error={submitted && !idOk ? "Enter the listing number, e.g. 12." : undefined}>
              <Input inputMode="numeric" placeholder="12" value={listingId} onChange={(e) => setListingId(e.target.value.replace(/[^\d]/g, ""))} disabled={busy} />
            </Field>
            <div>
              <Button type="submit" size="lg" icon="shieldCheck" loading={busy} disabled={!onCheck}>
                Check the file
              </Button>
            </div>
          </div>
        </Card>
        {error && (
          <Callout tone="error" live>
            {error}
          </Callout>
        )}
        {checks && checks.length > 0 && (
          <Card>
            <CardHeader
              title={result === "pass" ? "This copy is authentic" : result === "fail" ? "This copy does not match" : "Checking"}
              description={
                result === "pass"
                  ? "It is byte for byte the file the seller listed."
                  : result === "fail"
                    ? "It differs from the file the seller listed, or the listing has no public fingerprint."
                    : undefined
              }
            />
            <VerificationList checks={checks} label="Verification" />
          </Card>
        )}
      </form>

      <aside className="verify__side" aria-label="What is checked">
        <Card raised>
          <h2 className="aside-title">What is checked</h2>
          <ul className="aside-list">
            <li>
              <Icon name="fingerprint" size={18} />
              <span>The SHA3-256 of your file against the fingerprint in the listing's public metadata.</span>
            </li>
            <li>
              <Icon name="hash" size={18} />
              <span>The metadata itself against the metadata hash the seller signed on chain.</span>
            </li>
            <li>
              <Icon name="info" size={18} />
              <span>This works only for listings whose seller chose to publish a fingerprint.</span>
            </li>
          </ul>
        </Card>
      </aside>
    </div>
  );
}

export default function Verify() {
  usePageTitle("Verify a file");
  const [params] = useSearchParams();
  return (
    <div className="container page">
      <PageHeader title="Verify a file" description="Check that a copy you hold is exactly the file a seller listed on Folio, without uploading it." />
      {MARKET_ADDRESS ? <VerifyView initialListingId={params.get("listing") ?? ""} /> : <NotConfigured what="listings to check against" />}
    </div>
  );
}
