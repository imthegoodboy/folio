import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "../components/Button";
import { Card } from "../components/Card";
import { Field, Input } from "../components/Form";
import { PageHeader, usePageTitle } from "../components/PageHeader";

export default function InspectIndex() {
  usePageTitle("Inspect storage");
  const navigate = useNavigate();
  const [id, setId] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const ok = /^[1-9]\d{0,19}$/.test(id);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (ok) navigate(`/inspect/${id}`);
  };

  return (
    <div className="container container--narrow page">
      <PageHeader
        title="Inspect storage"
        description="See exactly what Folio's storage and QoreChain hold for a listing: every object, whether it is encrypted, and the hashes the seller signed."
      />
      <Card>
        <form className="inline-form" onSubmit={submit} noValidate>
          <Field label="Listing number" hint="The number in the listing's link, /l/12." error={submitted && !ok ? "Enter a listing number, e.g. 12." : undefined}>
            <Input inputMode="numeric" placeholder="12" value={id} onChange={(e) => setId(e.target.value.replace(/[^\d]/g, ""))} />
          </Field>
          <Button type="submit" iconAfter="arrowRight">
            Inspect
          </Button>
        </form>
      </Card>
    </div>
  );
}
