import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Address as EvmAddress } from "viem";
import { parseParty, sameAccount } from "../../lib/address";
import { LIMITS } from "../../lib/config";
import { fileKind } from "../../lib/files";
import { byteLength, formatBytes, formatDuration, formatQor, parseQor } from "../../lib/format";
import { Button } from "../Button";
import { Callout } from "../Callout";
import { Card, CardHeader } from "../Card";
import { Dropzone } from "../Dropzone";
import { Field, Input, Select, TextArea, Toggle, type SelectOption } from "../Form";
import { KeyValue } from "../KeyValue";
import { Spinner } from "../Spinner";
import { Stepper, type Step } from "../Stepper";
import { renderPdfPreview } from "../viewer/PdfPreviewRenderer";
import { useObjectUrl } from "../viewer/useObjectUrl";
import { CATEGORIES } from "./ExploreFilters";

export type PreviewChoice = "none" | "pdf-page" | "pdf-blurred" | "image";

export interface PreviewImage {
  blob: Blob;
  type: string;
}

/** Everything needed to encrypt, upload and list the file. */
export interface SellInput {
  file: File;
  title: string;
  description: string;
  category: string;
  tags: string[];
  priceWei: bigint;
  /** 0 = unlimited. */
  supply: number;
  deliveryWindow: number;
  disputeWindow: number;
  arbiter: EvmAddress | null;
  /** Put the file name in the public metadata. */
  publishFileName: boolean;
  /** Publish the SHA3-256 of the plaintext so anyone can check a copy. */
  publicFingerprint: boolean;
  preview: PreviewImage | null;
  /** PDF page count, when known. */
  pages?: number;
}

export interface SellFormProps {
  /** Seller's owner address, refused as arbiter. */
  seller?: string;
  /** Start publishing. Without it the publish button stays disabled. */
  onPublish?: (input: SellInput) => void;
  /** Progress of encrypt → upload → sign → list. */
  progress?: Step[];
  busy?: boolean;
  error?: string | null;
  /** Largest file accepted. The file is held in memory while it is sealed. */
  maxFileBytes?: number;
}

const DELIVERY: SelectOption[] = [
  { value: String(3600), label: "1 hour" },
  { value: String(6 * 3600), label: "6 hours" },
  { value: String(86_400), label: "24 hours" },
  { value: String(3 * 86_400), label: "3 days" },
  { value: String(7 * 86_400), label: "7 days" },
];

const DISPUTE: SelectOption[] = [
  { value: "0", label: "No disputes: paid on delivery" },
  { value: String(86_400), label: "1 day" },
  { value: String(3 * 86_400), label: "3 days" },
  { value: String(7 * 86_400), label: "7 days" },
  { value: String(14 * 86_400), label: "14 days" },
  { value: String(30 * 86_400), label: "30 days" },
];

const PREVIEW_TYPES = "image/png,image/jpeg,image/webp";

function parseTags(s: string): string[] {
  return Array.from(new Set(s.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)));
}

export function SellForm({ seller, onPublish, progress, busy, error, maxFileBytes = LIMITS.maxFileBytes }: SellFormProps) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("");
  const [tags, setTags] = useState("");
  const [price, setPrice] = useState("");
  const [supply, setSupply] = useState("0");
  const [delivery, setDelivery] = useState(String(86_400));
  const [dispute, setDispute] = useState(String(3 * 86_400));
  const [arbiter, setArbiter] = useState("");
  const [publishFileName, setPublishFileName] = useState(true);
  const [fingerprint, setFingerprint] = useState(false);
  const [previewChoice, setPreviewChoice] = useState<PreviewChoice>("none");
  const [customPreview, setCustomPreview] = useState<File | null>(null);
  const [preview, setPreview] = useState<PreviewImage | null>(null);
  const [pages, setPages] = useState<number | undefined>();
  const [previewBusy, setPreviewBusy] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const previewUrl = useObjectUrl(preview?.blob);

  const isPdf = file ? fileKind(file.type, file.name) === "pdf" : false;

  const chooseFile = (f: File) => {
    setFile(f);
    setTitle((t) => t || f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim().slice(0, LIMITS.titleChars));
    setPreviewChoice(fileKind(f.type, f.name) === "pdf" ? "pdf-blurred" : "none");
    setPages(undefined);
  };

  useEffect(() => {
    let live = true;
    setPreviewError(null);
    if (previewChoice === "none" || !file) {
      setPreview(null);
      return;
    }
    if (previewChoice === "image") {
      setPreview(customPreview ? { blob: customPreview, type: customPreview.type } : null);
      return;
    }
    if (!isPdf) {
      setPreview(null);
      return;
    }
    setPreviewBusy(true);
    renderPdfPreview(file, { width: 960, blur: previewChoice === "pdf-blurred" ? 14 : 0, type: "image/jpeg", quality: 0.82 })
      .then((p) => {
        if (!live) return;
        if (p.blob.size > LIMITS.previewBytes) {
          setPreviewError(`The preview came out at ${formatBytes(p.blob.size)}, over the ${formatBytes(LIMITS.previewBytes)} limit. Choose another option.`);
          setPreview(null);
        } else setPreview({ blob: p.blob, type: "image/jpeg" });
        setPages(p.pages);
      })
      .catch((err: Error) => live && setPreviewError(err.message))
      .finally(() => live && setPreviewBusy(false));
    return () => {
      live = false;
    };
  }, [previewChoice, file, isPdf, customPreview]);

  const tagList = parseTags(tags);
  const priceWei = price.trim() === "" ? undefined : parseQor(price);
  const supplyN = Number(supply);
  const deliveryN = Number(delivery);
  const disputeN = Number(dispute);
  const arbiterParty = arbiter.trim() ? parseParty(arbiter) : undefined;

  const errors = useMemo(() => {
    const e: Partial<Record<"file" | "title" | "description" | "tags" | "price" | "supply" | "arbiter" | "preview", string>> = {};
    if (!file) e.file = "Choose the file you want to sell.";
    if (!title.trim()) e.title = "Give the listing a title.";
    else if (title.length > LIMITS.titleChars) e.title = `At most ${LIMITS.titleChars} characters.`;
    if (description.length > LIMITS.descriptionChars) e.description = `At most ${LIMITS.descriptionChars} characters.`;
    if (tagList.length > LIMITS.maxTags) e.tags = `At most ${LIMITS.maxTags} tags.`;
    else if (tagList.some((t) => byteLength(t) > 32)) e.tags = "Each tag can be at most 32 bytes.";
    if (price.trim() === "") e.price = "Set a price. Use 0 for a free file.";
    else if (priceWei === undefined) e.price = "Enter an amount like 2 or 0.5.";
    else if (priceWei >= 2n ** 128n) e.price = "That price is too large.";
    if (!Number.isInteger(supplyN) || supplyN < 0 || supplyN > 4_294_967_295) e.supply = "Enter a whole number. 0 means unlimited.";
    if (disputeN > 0) {
      if (!arbiter.trim()) e.arbiter = "A dispute window needs an arbiter who decides disputes.";
      else if (!arbiterParty) e.arbiter = "Not a QoreChain address.";
      else if (seller && sameAccount(arbiterParty.evm, seller)) e.arbiter = "You cannot be the arbiter of your own listing.";
    }
    if (previewChoice === "image" && !customPreview) e.preview = "Choose a preview image, or pick another option.";
    return e;
  }, [file, title, description, tagList, price, priceWei, supplyN, disputeN, arbiter, arbiterParty, seller, previewChoice, customPreview]);

  const valid = Object.keys(errors).length === 0 && !previewBusy && !previewError;
  const show = (k: keyof typeof errors) => (submitted ? errors[k] : undefined);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    if (!valid || !file || priceWei === undefined || !onPublish) return;
    onPublish({
      file,
      title: title.trim(),
      description: description.trim(),
      category: category || "other",
      tags: tagList,
      priceWei,
      supply: supplyN,
      deliveryWindow: deliveryN,
      disputeWindow: disputeN,
      arbiter: disputeN > 0 && arbiterParty ? arbiterParty.evm : null,
      publishFileName,
      publicFingerprint: fingerprint,
      preview,
      pages,
    });
  };

  const previewOptions: SelectOption[] = [
    { value: "none", label: "No preview: show the file type" },
    { value: "pdf-blurred", label: "First page, blurred", disabled: !isPdf },
    { value: "pdf-page", label: "First page, sharp", disabled: !isPdf },
    { value: "image", label: "An image I choose" },
  ];

  return (
    <form className="sell" onSubmit={submit} noValidate>
      <div className="sell__main">
        <Card as="section" aria-labelledby="sell-file">
          <CardHeader title={<span id="sell-file">File</span>} description="Encrypted in this browser before anything is uploaded." />
          <Dropzone
            file={file}
            onFile={chooseFile}
            onClear={() => {
              setFile(null);
              setPreview(null);
            }}
            maxBytes={maxFileBytes}
            hint="Any file type. PDFs, images, audio, video and text open in the buyer's browser."
            disabled={busy}
            error={show("file")}
          />
        </Card>

        <Card as="section" aria-labelledby="sell-details">
          <CardHeader title={<span id="sell-details">Details</span>} description="Public: anyone can read the title, description, category and tags." />
          <div className="stack">
            <Field label="Title" error={show("title")} aside={`${title.length} / ${LIMITS.titleChars}`}>
              <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={LIMITS.titleChars + 20} disabled={busy} />
            </Field>
            <Field label="Description" optional error={show("description")} aside={`${description.length} / ${LIMITS.descriptionChars}`}>
              <TextArea rows={6} value={description} onChange={(e) => setDescription(e.target.value)} disabled={busy} />
            </Field>
            <div className="grid-2">
              <Field label="Category">
                <Select value={category} onChange={(e) => setCategory(e.target.value)} options={CATEGORIES} placeholder="Choose a category" disabled={busy} />
              </Field>
              <Field label="Tags" optional hint={`Comma separated, up to ${LIMITS.maxTags}.`} error={show("tags")}>
                <Input value={tags} onChange={(e) => setTags(e.target.value)} disabled={busy} />
              </Field>
            </div>
            <Field label="Preview image" hint="Shown on the listing card. Uploaded unencrypted." error={show("preview") ?? previewError ?? undefined}>
              <Select value={previewChoice} onChange={(e) => setPreviewChoice(e.target.value as PreviewChoice)} options={previewOptions} disabled={busy || !file} />
            </Field>
            {previewChoice === "image" && (
              <Dropzone
                file={customPreview}
                onFile={setCustomPreview}
                onClear={() => setCustomPreview(null)}
                accept={PREVIEW_TYPES}
                maxBytes={LIMITS.previewBytes}
                label="Drop a preview image, or choose one"
                hint="PNG, JPEG or WebP"
                disabled={busy}
              />
            )}
            {(previewBusy || previewUrl) && (
              <div className="sell__preview">
                {previewBusy ? (
                  <span className="sell__preview-wait">
                    <Spinner size={16} /> Drawing the first page
                  </span>
                ) : (
                  previewUrl && <img src={previewUrl} alt="Listing preview" />
                )}
              </div>
            )}
            <Toggle
              checked={publishFileName}
              onChange={setPublishFileName}
              label="Show the file name"
              description="Off: buyers see the name only after they open the file."
              disabled={busy}
            />
            <Toggle
              checked={fingerprint}
              onChange={setFingerprint}
              label="Publish a fingerprint"
              description="Publishes the SHA3-256 of the file so anyone holding a copy can check it is authentic on the Verify page. It also lets anyone confirm a guess of the contents."
              disabled={busy}
            />
          </div>
        </Card>

        <Card as="section" aria-labelledby="sell-terms">
          <CardHeader title={<span id="sell-terms">Price and terms</span>} description="Signed with your Folio key's ML-DSA-87 key and enforced by the contract." />
          <div className="stack">
            <div className="grid-2">
              <Field label="Price" hint="In test QOR. 0 makes it free." error={show("price")}>
                <Input inputMode="decimal" placeholder="0.00" suffix="QOR" value={price} onChange={(e) => setPrice(e.target.value)} disabled={busy} />
              </Field>
              <Field label="Copies for sale" hint="0 means unlimited." error={show("supply")}>
                <Input inputMode="numeric" value={supply} onChange={(e) => setSupply(e.target.value.replace(/[^\d]/g, ""))} disabled={busy} />
              </Field>
            </div>
            <div className="grid-2">
              <Field label="Delivery window" hint="If the key is not delivered in time, the buyer can be refunded.">
                <Select value={delivery} onChange={(e) => setDelivery(e.target.value)} options={DELIVERY} disabled={busy} />
              </Field>
              <Field label="Dispute window" hint="Time after delivery during which the buyer may dispute.">
                <Select value={dispute} onChange={(e) => setDispute(e.target.value)} options={DISPUTE} disabled={busy} />
              </Field>
            </div>
            {disputeN > 0 && (
              <Field label="Arbiter" hint="A QoreX account you both trust. It splits the payment if there is a dispute." error={show("arbiter")}>
                <Input mono placeholder="qor1…" value={arbiter} onChange={(e) => setArbiter(e.target.value)} autoComplete="off" spellCheck={false} disabled={busy} />
              </Field>
            )}
          </div>
        </Card>
      </div>

      <aside className="sell__side" aria-label="Summary">
        <Card>
          <CardHeader title="Summary" level={2} />
          <KeyValue
            items={[
              { label: "File", value: file ? `${formatBytes(file.size)}${pages ? `, ${pages} pages` : ""}` : "Not chosen" },
              { label: "Price", value: priceWei === undefined ? "Not set" : priceWei === 0n ? "Free" : formatQor(priceWei), mono: priceWei !== undefined && priceWei > 0n },
              { label: "Copies", value: supplyN > 0 ? supplyN.toLocaleString() : "Unlimited" },
              { label: "Delivery", value: `Within ${formatDuration(deliveryN)}` },
              { label: "Disputes", value: disputeN > 0 ? `${formatDuration(disputeN)} after delivery` : "None" },
            ]}
          />
          <div className="sell__publish">
            <Button type="submit" size="lg" block loading={busy} disabled={!onPublish || (submitted && !valid)}>
              Encrypt and list
            </Button>
            <p className="sell__fine">
              Your browser encrypts the file, uploads only ciphertext, and your Folio key signs the listing. QoreX is not needed for this step.
            </p>
          </div>
          {submitted && !valid && Object.keys(errors).length > 0 && (
            <Callout tone="warning" title="Some fields need attention">
              {Object.keys(errors).length === 1 ? "One field above is not ready yet." : `${Object.keys(errors).length} fields above are not ready yet.`}
            </Callout>
          )}
          {progress && progress.length > 0 && (
            <div className="sell__progress">
              <Stepper steps={progress} label="Listing progress" />
            </div>
          )}
          {error && (
            <Callout tone="error" live>
              {error}
            </Callout>
          )}
        </Card>
      </aside>
    </form>
  );
}
