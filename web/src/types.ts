/**
 * View models: what the presentational components render. The data layer
 * builds these from FolioMarket views/events and storage objects. Amounts are
 * bigint wei, times are unix seconds, addresses are `0x…` or `qor1…` strings.
 */
import type { PurchaseStatusKey } from "./components/Badge";

/** One listing on a card; built from `getListing(id)` + its metadata JSON. */
export interface ListingSummary {
  /** Listing id as a decimal string. */
  id: string;
  title: string;
  /** MIME type of the file. */
  fileType: string;
  fileName?: string;
  fileSize: number;
  /** Price in wei. 0 = free. */
  priceWei: bigint;
  /** Seller's owner address. */
  seller: string;
  /** Purchases not refunded. */
  sold: number;
  /** 0 = unlimited. */
  supply: number;
  /** Public preview image URL. */
  previewUrl?: string;
  category?: string;
  pages?: number;
  active?: boolean;
}

/** Everything the listing page shows. */
export interface ListingDetail extends ListingSummary {
  description: string;
  tags: string[];
  version: number;
  /** Seconds after payment the seller has to deliver. */
  deliveryWindow: number;
  /** Seconds after delivery the buyer may dispute; 0 = released on delivery. */
  disputeWindow: number;
  /** Arbiter owner address, if disputes are possible. */
  arbiter?: string | null;
  contentRoot: string;
  keyCommitment: string;
  metaHash: string;
  createdAt: number;
  /** The seller published a SHA3-256 fingerprint of the plaintext. */
  hasFingerprint?: boolean;
  /** Delivery bot URL from the metadata, if any. */
  botUrl?: string;
}

/** A purchase, from `getPurchase(id)` joined with its listing's metadata. */
export interface PurchaseSummary {
  id: string;
  listingId: string;
  title: string;
  fileType: string;
  fileName?: string;
  fileSize: number;
  priceWei: bigint;
  buyer: string;
  seller: string;
  /** Buyer's Folio key the licence is sealed to. */
  recipient?: string;
  status: PurchaseStatusKey;
  version: number;
  paidAt: number;
  deliveredAt?: number;
  /** paidAt + deliveryWindow. */
  deliverBy?: number;
  /** deliveredAt + disputeWindow (only while a dispute is possible). */
  disputeUntil?: number;
  /** Basis points the arbiter gave the buyer (Resolved). */
  buyerBps?: number;
  /** Purchase transaction (EVM). */
  txHash?: string;
}

/** A dispute as the arbiter sees it. */
export interface DisputeSummary extends PurchaseSummary {
  reasonHash: string;
  /** Plain-text reason, when the buyer published it and its hash matches. */
  reason?: string;
  disputedAt?: number;
}

/** A file shared directly (no payment), from `Shared` events. */
export interface ShareSummary {
  id: string;
  /** Sender's owner address. */
  from: string;
  /** Sender's Folio key that signed the share. */
  senderAccount: string;
  contentRoot: string;
  envelopeHash: string;
  /** From the sealed manifest once opened; unknown before. */
  fileName?: string;
  fileType?: string;
  fileSize?: number;
  at?: number;
  txHash?: string;
}

/** A Folio key (account) linked to an owner. */
export interface FolioKeySummary {
  /** Folio key EVM address. */
  address: string;
  linkedAt?: number;
  active: boolean;
  /** The key stored in this browser. */
  thisDevice?: boolean;
  /** Native balance in uqor. */
  balanceUqor?: bigint;
  /** ML-DSA-87 key registered on chain. */
  pqcRegistered?: boolean;
  /** ML-KEM-1024 key registered on chain. */
  kemRegistered?: boolean;
  /** Recipient card published in storage. */
  cardPublished?: boolean;
  /** EVM window scoped to FolioMarket is open. */
  windowOpen?: boolean;
  /** Locked in this browser (passphrase needed). */
  locked?: boolean;
}

/** An account allowed to deliver for a seller. */
export interface DelivererSummary {
  address: string;
  /** Seller's own Folio key (always allowed) or an authorised bot. */
  kind: "own-key" | "bot";
  label?: string;
  allowed: boolean;
  /** Last delivery made by this deliverer. */
  lastDeliveryAt?: number;
}

/** One object in Folio storage under a listing's account prefix. */
export interface StorageObject {
  /** Full path, `<acct>/files/<fileId>/<i>` etc. */
  path: string;
  size: number;
  /** What it is, in words. */
  kind: "manifest" | "chunk" | "metadata" | "preview" | "seller-key" | "licence" | "share" | "card";
  /** Public (readable as-is) or encrypted. */
  visibility: "public" | "encrypted";
  url?: string;
  /** Hash checked against the chain, when applicable. */
  hash?: string;
  verified?: boolean;
}

export type { PurchaseStatusKey };
