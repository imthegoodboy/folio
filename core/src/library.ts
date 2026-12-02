/**
 * Buyer and recipient side: open a purchase or a share, with every check of
 * SPEC section 3 (envelopeHash against the Delivered event, the opened key
 * against keyCommitment, the manifest and every chunk against contentRoot,
 * the plaintext against the fingerprint). Any mismatch throws; none is
 * ignored.
 */
import type { Address, Hex } from "viem";
import { sameAddress, toQor } from "./address.ts";
import { requireMarket, type FolioConfig } from "./config.ts";
import { decryptFile, collectBlob, keyMatchesCommitment, type DecryptedFile, type EpochKey, type FileManifest } from "./crypto/file.ts";
import { envelopeHash, openLicense, openShareKey } from "./crypto/keys.ts";
import { FolioError } from "./errors.ts";
import type { FolioKey } from "./folioKey.ts";
import {
  accountInfo,
  deliveries,
  getListing,
  getPurchase,
  getVersion,
  purchasesByBuyer,
  sharesTo,
  versionPublisher,
  type DeliveredEvent,
  type Listing,
  type ListingVersion,
  type Purchase,
  type SharedEvent,
} from "./market.ts";
import { readMeta, type ListingMeta } from "./meta.ts";
import { paths, read } from "./storage.ts";

/** A check that passed while opening (shown on the viewer and verify pages). */
export interface OpenCheck {
  key: "owner" | "delivered" | "envelopeHash" | "licence" | "meta" | "keyCommitment" | "share";
  detail: string;
}

export interface FileHandle {
  fileId: Hex;
  contentRoot: Hex;
  /** The Folio key whose storage namespace holds the encrypted file. */
  storageAccount: Address;
  /** The opened file key. Secret: keep it in memory only. */
  fileKey: EpochKey;
  checks: OpenCheck[];
  /** Fetch, verify and decrypt: the manifest first, then verified chunks. */
  decrypt(opts?: { onProgress?: (doneBytes: number, totalBytes: number) => void }): Promise<DecryptedFile>;
  /** `decrypt` collected into a Blob. */
  decryptToBlob(opts?: { onProgress?: (doneBytes: number, totalBytes: number) => void }): Promise<{ manifest: FileManifest; blob: Blob }>;
}

export interface PurchaseHandle extends FileHandle {
  purchase: Purchase;
  listing: Listing;
  version: ListingVersion;
  meta: ListingMeta;
  delivery: DeliveredEvent;
}

export interface ShareHandle extends FileHandle {
  share: SharedEvent;
  /** File name the sender put in the share (the manifest has the real one). */
  name?: string;
}

function fileHandle(cfg: FolioConfig, f: { fileId: Hex; contentRoot: Hex; storageAccount: Address; fileKey: EpochKey; checks: OpenCheck[]; fingerprint?: Hex }): FileHandle {
  const decrypt = async (opts: { onProgress?: (doneBytes: number, totalBytes: number) => void } = {}) => {
    const file = await decryptFile({
      fetchChunk: (i) => read(cfg, f.storageAccount, paths.fileChunk(f.fileId, i)),
      fileKey: f.fileKey,
      fileId: f.fileId,
      contentRoot: f.contentRoot,
      onProgress: opts.onProgress,
    });
    if (f.fingerprint && file.manifest.fingerprint !== f.fingerprint) {
      throw new FolioError("FINGERPRINT_MISMATCH", "The file's manifest does not carry the fingerprint published in the listing.", { expected: f.fingerprint, actual: file.manifest.fingerprint });
    }
    return file;
  };
  return {
    fileId: f.fileId,
    contentRoot: f.contentRoot,
    storageAccount: f.storageAccount,
    fileKey: f.fileKey,
    checks: f.checks,
    decrypt,
    async decryptToBlob(opts) {
      const file = await decrypt(opts);
      return { manifest: file.manifest, blob: await collectBlob(file) };
    },
  };
}

/**
 * Open a purchase on this Folio key: find the latest `Delivered` event to
 * it, fetch the licence, check its hash, open it, check the key against the
 * listing's keyCommitment and return a handle that decrypts and verifies the
 * file. Throws `NOT_YOURS`, `NOT_DELIVERED`, `ENVELOPE_MISMATCH`,
 * `DECRYPTION_FAILED` or `KEY_COMMITMENT_MISMATCH`.
 */
export async function openPurchase(cfg: FolioConfig, key: FolioKey, purchaseId: bigint | number): Promise<PurchaseHandle> {
  const market = requireMarket(cfg);
  const id = BigInt(purchaseId);
  const purchase = await getPurchase(cfg, id);
  if (!purchase) throw new FolioError("NOT_FOUND", `There is no purchase ${id}.`);
  const me = await accountInfo(cfg, key.evm);
  if (!sameAddress(me.owner, purchase.buyer)) throw new FolioError("NOT_YOURS", `Purchase ${id} was made by ${toQor(purchase.buyer)}, not by this Folio key's owner.`);
  const checks: OpenCheck[] = [{ key: "owner", detail: `This Folio key belongs to the buyer, ${toQor(purchase.buyer)}.` }];

  const mine = (await deliveries(cfg, { purchaseId: id, recipient: key.evm })).sort((a, b) => b.version - a.version || (b.blockNumber > a.blockNumber ? 1 : -1));
  const delivery = mine[0];
  if (!delivery) {
    const other = (await deliveries(cfg, { purchaseId: id })).length > 0;
    throw new FolioError(
      "NOT_DELIVERED",
      other ? "This purchase was delivered to another of your Folio keys; the seller redelivers it to this one soon." : "The seller has not delivered this purchase yet.",
      { purchaseId: id },
    );
  }
  checks.push({ key: "delivered", detail: `Delivered (version ${delivery.version}) by ${delivery.deliverer} in ${delivery.transactionHash}.` });

  const envelope = await read(cfg, delivery.deliverer, paths.license(id, key.evm, delivery.version));
  if (!envelope) throw new FolioError("NOT_FOUND", "The licence recorded on chain is not in storage.", { purchaseId: id });
  const eh = envelopeHash(envelope);
  if (eh !== delivery.envelopeHash) throw new FolioError("ENVELOPE_MISMATCH", "The licence in storage is not the one recorded on chain.", { expected: delivery.envelopeHash, actual: eh });
  checks.push({ key: "envelopeHash", detail: `The licence's SHA3-256 matches the Delivered event (${eh}).` });

  const fileKey = openLicense({ chainId: cfg.chainId, market, purchaseId: id, listingId: purchase.listingId, version: delivery.version, recipient: key.evm, envelope, keys: key.seal });
  checks.push({ key: "licence", detail: "The licence opened with this Folio key's ML-KEM-1024 + X25519 keys, bound to this purchase, version and recipient." });

  const [listing, version, publisher] = await Promise.all([getListing(cfg, purchase.listingId), getVersion(cfg, purchase.listingId, delivery.version), versionPublisher(cfg, purchase.listingId, delivery.version)]);
  if (!listing || !version) throw new FolioError("NOT_FOUND", `Version ${delivery.version} of listing ${purchase.listingId} is not on chain.`);
  const meta = await readMeta(cfg, publisher, version.metaHash);
  if (!meta) throw new FolioError("NOT_FOUND", "The listing's metadata is not in storage.");
  checks.push({ key: "meta", detail: `The listing's metadata matches its on-chain hash (${version.metaHash}).` });
  if (!keyMatchesCommitment(meta.fileId, delivery.version, fileKey, version.keyCommitment)) {
    throw new FolioError("KEY_COMMITMENT_MISMATCH", "The key in the licence is not the key the seller committed to on chain.", { keyCommitment: version.keyCommitment });
  }
  checks.push({ key: "keyCommitment", detail: `The opened key matches the listing's key commitment (${version.keyCommitment}).` });

  const h = fileHandle(cfg, { fileId: meta.fileId, contentRoot: version.contentRoot, storageAccount: publisher, fileKey, checks, fingerprint: meta.fingerprint });
  return { ...h, purchase, listing, version, meta, delivery };
}

/** Open a share sent to this Folio key's owner. Throws `NOT_YOURS`, `NOT_FOUND`, `ENVELOPE_MISMATCH` or `DECRYPTION_FAILED`. */
export async function openShare(cfg: FolioConfig, key: FolioKey, share: SharedEvent | { shareId: bigint | number }): Promise<ShareHandle> {
  const market = requireMarket(cfg);
  const me = await accountInfo(cfg, key.evm);
  if (!me.active) throw new FolioError("NOT_LINKED", "This Folio key is not linked to an owner.");
  let ev: SharedEvent | undefined = "senderAccount" in share ? share : undefined;
  if (!ev) {
    const id = BigInt(share.shareId);
    ev = (await sharesTo(cfg, me.owner)).find((s) => s.shareId === id);
    if (!ev) throw new FolioError("NOT_FOUND", `Share ${id} was not sent to ${toQor(me.owner)}.`);
  }
  if (!sameAddress(ev.to, me.owner) && !sameAddress(ev.senderAccount, key.evm)) throw new FolioError("NOT_YOURS", "This share was sent to someone else.");
  const envelope = await read(cfg, ev.senderAccount, paths.share(ev.contentRoot, ev.envelopeHash));
  if (!envelope) throw new FolioError("NOT_FOUND", "The share's sealed key is not in storage.");
  const eh = envelopeHash(envelope);
  if (eh !== ev.envelopeHash) throw new FolioError("ENVELOPE_MISMATCH", "The sealed key in storage is not the one recorded on chain.", { expected: ev.envelopeHash, actual: eh });
  const payload = openShareKey({ chainId: cfg.chainId, market, senderAccount: ev.senderAccount, contentRoot: ev.contentRoot, envelope, keys: key.seal });
  const checks: OpenCheck[] = [
    { key: "envelopeHash", detail: `The sealed key's SHA3-256 matches the Shared event (${eh}).` },
    { key: "share", detail: "The share opened with this Folio key, bound to the sender's Folio key and the file's content root." },
  ];
  const h = fileHandle(cfg, { fileId: payload.fileId, contentRoot: ev.contentRoot, storageAccount: payload.storageAccount as Address, fileKey: payload.fileKey, checks });
  return { ...h, share: ev, ...(payload.name ? { name: payload.name } : {}) };
}

export interface LibraryItem {
  purchase: Purchase;
  listing: Listing | null;
  /** Deliveries to this Folio key, newest version first. */
  deliveredHere: DeliveredEvent[];
}

/** The owner's purchases with their current state and what was delivered to `key`, newest first. */
export async function library(cfg: FolioConfig, key: FolioKey): Promise<LibraryItem[]> {
  const me = await accountInfo(cfg, key.evm);
  if (!me.active) throw new FolioError("NOT_LINKED", "This Folio key is not linked to an owner.");
  const events = await purchasesByBuyer(cfg, me.owner);
  const dels = await deliveries(cfg, { recipient: key.evm });
  const items = await Promise.all(
    events.map(async (e) => {
      const [purchase, listing] = await Promise.all([getPurchase(cfg, e.purchaseId), getListing(cfg, e.listingId)]);
      return purchase ? { purchase, listing, deliveredHere: dels.filter((d) => d.purchaseId === e.purchaseId).sort((a, b) => b.version - a.version) } : null;
    }),
  );
  return items.filter((i): i is LibraryItem => i !== null).reverse();
}

/** Shares sent to the Folio key's owner, newest first. */
export async function inbox(cfg: FolioConfig, key: FolioKey): Promise<SharedEvent[]> {
  const me = await accountInfo(cfg, key.evm);
  if (!me.active) throw new FolioError("NOT_LINKED", "This Folio key is not linked to an owner.");
  return (await sharesTo(cfg, me.owner)).reverse();
}
