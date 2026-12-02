/* Temporary visual QA harness (deleted after review). Not part of the app. */
import "@fontsource-variable/inter/wght.css";
import "@fontsource/jetbrains-mono/latin-400.css";
import "@fontsource/jetbrains-mono/latin-500.css";
import "../styles/index.css";
import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { Badge, StatusBadge, type PurchaseStatusKey } from "../components/Badge";
import { Button, IconButton } from "../components/Button";
import { Callout } from "../components/Callout";
import { Card, CardHeader } from "../components/Card";
import { CodeBlock } from "../components/CodeBlock";
import { Dialog } from "../components/Dialog";
import { Dropzone } from "../components/Dropzone";
import { EmptyState, ErrorState } from "../components/EmptyState";
import { Field, Input, Select, TextArea, Toggle, Checkbox } from "../components/Form";
import { KeyValue } from "../components/KeyValue";
import { ListingCard } from "../components/ListingCard";
import { CheckoutPanel } from "../components/market/CheckoutPanel";
import { DelivererList } from "../components/market/Deliverers";
import { DisputeList } from "../components/market/Disputes";
import { FolioKeyList, PassphraseForm } from "../components/market/FolioKeys";
import { ListingGrid } from "../components/market/ListingGrid";
import { PurchaseList } from "../components/market/PurchaseList";
import { ShareList } from "../components/market/ShareList";
import { StorageObjectList } from "../components/market/StorageObjects";
import { AccountSetupSteps } from "../components/market/AccountSetup";
import { ProgressBar } from "../components/ProgressBar";
import { Stepper } from "../components/Stepper";
import { Tabs } from "../components/Tabs";
import { ToastProvider, useToast } from "../components/Toast";
import { Tooltip } from "../components/Tooltip";
import { VerificationList } from "../components/VerificationList";
import { StatsStrip } from "../components/StatsStrip";
import { Address, Hash, TxLink } from "../components/Address";
import { PriceTag } from "../components/PriceTag";
import { TextViewer } from "../components/viewer/TextViewer";
import { ListingView } from "../pages/Listing";
import { ViewerView } from "../pages/Viewer";
import { DashboardView } from "../pages/Dashboard";
import { InspectView } from "../pages/Inspect";
import { SellForm } from "../components/market/SellForm";
import { ready, loading, failed } from "../lib/remote";
import { WalletProvider } from "../state/wallet";
import type { DisputeSummary, FolioKeySummary, ListingDetail, PurchaseSummary, ShareSummary, StorageObject } from "../types";

const A = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const B = "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359";
const H = "0x9c22ff5f21f0b81b113e63f7db6da94fedef11b2119b4088b89664fb9a3cb658";
const now = Math.floor(Date.now() / 1000);
const listing: ListingDetail = {
  id: "12", title: "Field recordings: Lisbon trams at night", fileType: "audio/flac", fileName: "lisbon-trams.flac", fileSize: 48_200_000,
  priceWei: 2_500_000_000_000_000_000n, seller: A, sold: 3, supply: 50, category: "audio", description: "Twelve takes.\n\nRecorded in 24-bit.",
  tags: ["field", "ambient", "lisbon"], version: 2, deliveryWindow: 86400, disputeWindow: 3 * 86400, arbiter: B, contentRoot: H, keyCommitment: H, metaHash: H, createdAt: now - 86400 * 3,
};
const cards = [listing, { ...listing, id: "13", title: "Quarterly report", fileType: "application/pdf", fileName: "q3.pdf", priceWei: 0n, supply: 0, pages: 42 }, { ...listing, id: "14", title: "Sold out dataset with a much longer title that wraps onto two lines", fileType: "text/csv", fileName: "data.csv", sold: 5, supply: 5 }];
const statuses: PurchaseStatusKey[] = ["awaiting", "delivered", "released", "refunded", "disputed", "resolved"];
const purchases: PurchaseSummary[] = statuses.map((s, i) => ({
  id: String(i + 1), listingId: "12", title: i === 1 ? "A very long purchase title that should truncate nicely on a phone screen" : listing.title, fileType: "application/pdf", fileName: "file.pdf",
  fileSize: 1_200_000, priceWei: 2_500_000_000_000_000_000n, buyer: B, seller: A, status: s, version: 1, paidAt: now - 3600, deliveredAt: s === "awaiting" ? undefined : now - 1800,
  deliverBy: now + 7200, disputeUntil: now + 86400, buyerBps: 2500, txHash: "0x" + "ab".repeat(32),
}));
const shares: ShareSummary[] = [{ id: "1", from: A, senderAccount: B, contentRoot: H, envelopeHash: H, fileName: "contract-draft.pdf", fileType: "application/pdf", fileSize: 220_000, at: now - 600 }, { id: "2", from: B, senderAccount: A, contentRoot: H, envelopeHash: H }];
const keys: FolioKeySummary[] = [{ address: B, linkedAt: now - 86400, active: true, thisDevice: true, locked: false, balanceUqor: 2_734_100n, pqcRegistered: true, kemRegistered: true, cardPublished: true, windowOpen: false }, { address: A, active: false, linkedAt: now - 9 * 86400, pqcRegistered: true, kemRegistered: false }];
const disputes: DisputeSummary[] = [{ ...purchases[4], reasonHash: H, reason: "The file is a different recording from the description.", disputedAt: now - 400 }];
const objects: StorageObject[] = [
  { path: `${B.toLowerCase()}/files/9f3a1c2e/0`, size: 1_400, kind: "manifest", visibility: "encrypted" },
  { path: `${B.toLowerCase()}/files/9f3a1c2e/1`, size: 1_048_620, kind: "chunk", visibility: "encrypted" },
  { path: `${B.toLowerCase()}/meta/${H}.json`, size: 612, kind: "metadata", visibility: "public", verified: true },
  { path: `${B.toLowerCase()}/previews/${H}.jpg`, size: 88_000, kind: "preview", visibility: "public", verified: false },
];

function ToastButton() {
  const t = useToast();
  return <Button variant="secondary" onClick={() => t.show({ title: "Listing published", description: "Listing #12 is live.", tone: "success", duration: 0 })}>Toast</Button>;
}

function Gallery() {
  const [open, setOpen] = useState(false);
  const [on, setOn] = useState(true);
  const sample = new Blob(["name,size\nalpha,1\nbeta,2\n"], { type: "text/csv" });
  return (
    <div className="container page stack-lg">
      <h1>QA</h1>
      <StatsStrip stats={[{ label: "Listings", value: "41" }, { label: "Purchases", value: "1,204" }, { label: "Volume", value: "312.5 QOR" }, { label: "Delivered", value: "1,180" }]} />
      <div className="row">
        <Button>Primary</Button><Button variant="secondary" icon="plus">Secondary</Button><Button variant="ghost">Ghost</Button><Button loading>Loading</Button><Button disabled>Disabled</Button>
        <IconButton icon="copy" label="Copy" variant="secondary" /><Tooltip content="Explains"><button className="btn btn--secondary btn--sm">Tooltip</button></Tooltip>
        <ToastButton /><Button onClick={() => setOpen(true)}>Dialog</Button>
      </div>
      <div className="row">{statuses.concat(["paid", "shared"]).map((s) => <StatusBadge key={s} status={s} />)}<Badge variant="solid">Solid</Badge><Badge variant="muted">Muted</Badge></div>
      <div className="row"><Address address={A} label="Seller" /><Hash value={H} name="root" /><TxLink hash={"AB".repeat(32)} copy /><PriceTag wei={2_500_000_000_000_000_000n} /></div>
      <div className="grid-2">
        <Callout tone="info" title="Info">Text.</Callout><Callout tone="warning" title="Warning">Text.</Callout><Callout tone="error" title="Error">Text.</Callout><Callout tone="success" title="Done">Text.</Callout>
      </div>
      <Card>
        <CardHeader title="Form" description="Controls" />
        <div className="stack">
          <Field label="Title" hint="Hint" aside="3 / 120"><Input value="abc" onChange={() => undefined} /></Field>
          <Field label="Price" error="Enter an amount like 2 or 0.5."><Input suffix="QOR" value="x" onChange={() => undefined} /></Field>
          <Field label="Description" optional><TextArea /></Field>
          <Field label="Category"><Select options={[{ value: "a", label: "Alpha" }]} placeholder="Choose" /></Field>
          <Toggle checked={on} onChange={setOn} label="Publish a fingerprint" description="Lets anyone check a copy." />
          <Checkbox checked={on} onChange={setOn} label="I saved the recovery kit" />
          <Dropzone onFile={() => undefined} maxBytes={100_000_000} hint="Any file type" />
          <ProgressBar label="Encrypting" value={0.42} detail="5 of 12 chunks" /><ProgressBar label="Waiting" />
        </div>
      </Card>
      <Tabs label="t" items={[{ id: "a", label: "Sales", count: 3, content: <p>A</p> }, { id: "b", label: "Listings", content: <p>B</p> }]} />
      <Stepper label="s" steps={[{ id: "1", title: "Encrypt", status: "done", txHash: "AB".repeat(32) }, { id: "2", title: "Upload", status: "active", description: "Chunk 3 of 12", detail: <ProgressBar label="Upload" value={0.3} /> }, { id: "3", title: "Sign", status: "failed", detail: <Callout tone="error">Rejected.</Callout> }, { id: "4", title: "List", status: "pending" }]} />
      <AccountSetupSteps status={{ create: "done", kit: "done", topup: "active" }} />
      <VerificationList label="v" checks={[{ id: "1", label: "Envelope matches the Delivered event", status: "pass" }, { id: "2", label: "Key matches", status: "running" }, { id: "3", label: "Chunk 4", status: "fail", detail: "Expected 0x12… got 0x34…" }, { id: "4", label: "Fingerprint", status: "skipped" }]} />
      <ListingGrid state={ready(cards)} />
      <ListingGrid state={loading()} skeletons={4} />
      <ListingGrid state={ready([])} emptyText="Be the first." />
      <ErrorState error="The RPC did not answer." onRetry={() => undefined} />
      <PurchaseList state={ready(purchases)} viewer="buyer" label="p" emptyTitle="none" renderActions={(p) => p.status === "delivered" ? <><Button size="sm">Open</Button><Button size="sm" variant="secondary">Confirm</Button></> : null} />
      <PurchaseList state={loading()} viewer="buyer" label="p" emptyTitle="none" />
      <ShareList state={ready(shares)} renderActions={() => <Button size="sm">Open</Button>} />
      <FolioKeyList state={ready(keys)} renderActions={() => <><Button size="sm" variant="secondary" icon="lock">Lock</Button><Button size="sm" variant="secondary">Top up</Button></>} />
      <DelivererList state={ready([{ address: B, kind: "own-key", allowed: true, lastDeliveryAt: now - 300 }, { address: A, kind: "bot", label: "Folio demo bot", allowed: false }])} renderActions={() => <Button size="sm" variant="secondary">Revoke</Button>} />
      <DisputeList state={ready(disputes)} onResolve={() => undefined} />
      <StorageObjectList state={ready(objects)} />
      <div style={{ maxWidth: 380 }}><CheckoutPanel listing={listing} phase="ready" onBuy={() => undefined} needsTopUp steps={[{ id: "a", title: "Top up", status: "done" }, { id: "b", title: "Pay into escrow", status: "active" }]} /></div>
      <ListingView state={ready(listing)} checkout={{ phase: "waiting-delivery" }} />
      <ViewerView purchase={ready(purchases[1])} phase="ready" disputable file={{ blob: sample, name: "data.csv", type: "text/csv" }} checks={[{ id: "1", label: "Envelope", status: "pass" }]} actions={<><Button size="sm">Confirm</Button><Button size="sm" variant="secondary">Dispute</Button></>} />
      <ViewerView purchase={ready(purchases[0])} phase="decrypting" progress={{ done: 3, total: 12 }} />
      <DashboardView totals={ready({ creditWei: 7_500_000_000_000_000_000n, sales: 3, awaitingDelivery: 1 })} sales={ready(purchases.slice(0, 3))} listings={ready(cards)} deliverers={loading()} onWithdraw={() => undefined} onDeliverNow={() => undefined} />
      <InspectView listingId="12" listing={ready(listing)} objects={ready(objects)} metadata={ready({ text: JSON.stringify({ v: 1, title: listing.title, tags: listing.tags }, null, 2), hashMatches: true })} />
      <InspectView listingId="12" listing={failed(new Error("Listing #12 does not exist."), () => undefined)} objects={loading()} metadata={loading()} />
      <SellForm seller={A} onPublish={() => undefined} />
      <TextViewer blob={sample} type="text/csv" name="data.csv" />
      <PassphraseForm onSubmit={() => undefined} />
      <EmptyState title="Nothing yet" actions={<Button>Act</Button>}>Text</EmptyState>
      <CodeBlock code={'{ "v": 1 }'} label="metadata.json" />
      <KeyValue columns={2} items={[{ label: "A", value: "1" }, { label: "B", value: "2" }]} />
      <Dialog open={open} onClose={() => setOpen(false)} title="Confirm delivery" description="This releases the payment." footer={<><Button variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button>Confirm</Button></>}>
        <p>Body</p>
      </Dialog>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={new QueryClient()}>
      <WalletProvider>
        <ToastProvider>
          <MemoryRouter>
            <Gallery />
          </MemoryRouter>
        </ToastProvider>
      </WalletProvider>
    </QueryClientProvider>
  </StrictMode>,
);
