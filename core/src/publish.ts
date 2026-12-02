/**
 * Seller and sender flows built from the pieces: encrypt + upload a file,
 * seal its key to the seller's deliverers, publish a listing or a new
 * version, and share a file with other owners.
 */
import { recipientOf, type SealRecipient } from "@qorechain/qoreseal";
import type { Address, Hex } from "viem";
import { getAddress } from "viem";
import { isZeroAddress, lower, sameAddress, toQor } from "./address.ts";
import { requireMarket, type FolioConfig } from "./config.ts";
import { recipientFor } from "./cards.ts";
import { CHUNK_SIZE, encryptFile, newFileId, type EncryptFileOptions, type EncryptedFile, type EpochKey } from "./crypto/file.ts";
import { envelopeHash, openFileKey, sealFileKey, sealShareKey } from "./crypto/keys.ts";
import { FolioError, explain, isFolioError } from "./errors.ts";
import type { FolioKey } from "./folioKey.ts";
import { sha3Hex } from "./hex.ts";
import type { ListingTerms } from "./intents.ts";
import { accountInfo, activeAccountsOf, createListing, deliverersOf, getListing, publishVersion, share } from "./market.ts";
import { metaBytes, metaHash, newMeta, type ListingMeta } from "./meta.ts";
import { paths, read, upload, uploadOnce } from "./storage.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Upload with retries on network errors; an object that already exists counts as uploaded. */
async function put(cfg: FolioConfig, key: FolioKey, path: string, body: Uint8Array): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await uploadOnce(cfg, key, path, body);
      return;
    } catch (e) {
      const retry = isFolioError(e, "NETWORK") || (isFolioError(e, "UPLOAD_REJECTED") && Number(e.details?.status) >= 500);
      if (!retry || attempt >= 4) throw e;
      await sleep(800 * attempt);
    }
  }
}

export type UploadedFile = Omit<EncryptedFile, "chunks"> & {
  /** The Folio key whose namespace holds the file. */
  storageAccount: Address;
};

/**
 * Encrypt a file and upload its chunks and manifest to the Folio key's
 * namespace (`files/<fileId>/<i>`), a few chunks at a time. Only those few
 * sealed chunks are in memory at once.
 */
export async function encryptAndUpload(
  cfg: FolioConfig,
  key: FolioKey,
  input: Blob | Uint8Array,
  opts: Omit<EncryptFileOptions, "onChunk"> & { concurrency?: number; onUploaded?: (doneChunks: number, totalChunks: number) => void },
): Promise<UploadedFile> {
  const size = input instanceof Uint8Array ? input.length : input.size;
  const total = Math.ceil(size / CHUNK_SIZE) + 1;
  const limit = Math.max(1, Math.min(8, opts.concurrency ?? 3));
  const inflight = new Set<Promise<void>>();
  let done = 0;
  let failed: unknown;
  const track = (p: Promise<void>) => {
    const t = p.then(
      () => {
        done++;
        opts.onUploaded?.(done, total);
      },
      (e) => {
        failed ??= e;
      },
    );
    const entry = t.finally(() => inflight.delete(entry));
    inflight.add(entry);
  };
  const id: Hex = opts.fileId ?? newFileId();
  const enc = await encryptFile(input, {
    ...opts,
    fileId: id,
    onChunk: async (c) => {
      if (failed) throw failed;
      track(put(cfg, key, paths.fileChunk(id, c.index), c.blob));
      while (inflight.size >= limit) await Promise.race(inflight);
      if (failed) throw failed;
    },
  });
  await Promise.all(inflight);
  if (failed) throw failed;
  await put(cfg, key, paths.fileChunk(enc.fileId, 0), enc.manifestBlob);
  done++;
  opts.onUploaded?.(done, total);
  const { chunks: _unused, ...rest } = enc;
  void _unused;
  return { ...rest, storageAccount: getAddress(lower(key.evm)) };
}

// ───────────────────────────── file keys ─────────────────────────────

export interface GrantResult {
  granted: Address[];
  skipped: { deliverer: Address; reason: string }[];
}

/**
 * Seal a file version's key to each deliverer (one envelope per deliverer at
 * `keys/<fileId>/v<version>/<deliverer>`), after checking each deliverer's
 * recipient card against its keys on chain. The Folio key itself is sealed
 * to directly. Deliverers without usable keys are reported, not fatal.
 */
export async function grantFileKey(cfg: FolioConfig, key: FolioKey, f: { fileId: string; version: number; fileKey: EpochKey; deliverers: readonly string[] }): Promise<GrantResult> {
  const out: GrantResult = { granted: [], skipped: [] };
  const targets = [...new Map(f.deliverers.map((d) => [lower(d), getAddress(lower(d))])).values()];
  for (const d of targets) {
    let recipient: SealRecipient;
    try {
      recipient = sameAddress(d, key.evm) ? recipientOf(key.seal) : await recipientFor(cfg, d);
    } catch (e) {
      out.skipped.push({ deliverer: d, reason: explain(e) });
      continue;
    }
    const envelope = sealFileKey({ chainId: cfg.chainId, fileId: f.fileId, version: f.version, fileKey: f.fileKey, recipients: [recipient] });
    await put(cfg, key, paths.fileKey(f.fileId, f.version, d), envelope);
    out.granted.push(d);
  }
  return out;
}

/** Open the file key sealed to this Folio key in `storageAccount`'s namespace. Null when there is none. */
export async function openGrantedFileKey(cfg: FolioConfig, key: FolioKey, f: { storageAccount: string; fileId: string; version: number }): Promise<EpochKey | null> {
  const envelope = await read(cfg, f.storageAccount, paths.fileKey(f.fileId, f.version, key.evm));
  if (!envelope) return null;
  return openFileKey({ chainId: cfg.chainId, fileId: f.fileId, version: f.version, envelope, keys: key.seal });
}

/** Everyone who may deliver for a seller: the seller's active Folio keys and the deliverers they allowed. */
export async function sellerDeliverers(cfg: FolioConfig, seller: string): Promise<Address[]> {
  const [own, bots] = await Promise.all([activeAccountsOf(cfg, seller), deliverersOf(cfg, seller)]);
  return [...new Map([...own, ...bots].map((a) => [a.toLowerCase(), a])).values()];
}

// ───────────────────────────── listings ─────────────────────────────

/** Listing metadata the seller writes; file fields are filled from the encrypted file. */
export type ListingMetaInput = Omit<ListingMeta, "v" | "createdAt" | "fileId" | "fileSize" | "fileType" | "fingerprint"> & { fileType?: string };

export interface PublishResult {
  hash: Hex;
  listingId: bigint;
  version: number;
  fileId: Hex;
  contentRoot: Hex;
  keyCommitment: Hex;
  metaHash: Hex;
  meta: ListingMeta;
  grants: GrantResult;
}

/** Upload a preview image (public, named by its SHA3-256); returns the metadata `preview` field. */
export async function uploadPreview(cfg: FolioConfig, key: FolioKey, image: Uint8Array, type: "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "image/avif"): Promise<NonNullable<ListingMeta["preview"]>> {
  const sha3 = sha3Hex(image);
  const ext = type === "image/jpeg" ? "jpg" : type.slice(6);
  const path = paths.preview(sha3, ext);
  await put(cfg, key, path, image);
  return { path, sha3, type };
}

async function prepareVersion(
  cfg: FolioConfig,
  key: FolioKey,
  version: number,
  input: Blob | Uint8Array,
  meta: ListingMetaInput,
  o: { includeFingerprint: boolean; deliverers?: readonly string[]; onProgress?: (doneBytes: number, totalBytes: number) => void },
) {
  const info = await accountInfo(cfg, key.evm);
  if (!info.active) throw new FolioError("NOT_LINKED", "Link this Folio key to your QoreX account before selling.");
  const file = await encryptAndUpload(cfg, key, input, { version, includeFingerprint: o.includeFingerprint, name: meta.fileName, type: meta.fileType, onProgress: o.onProgress });
  const m = newMeta({ ...meta, fileId: file.fileId, fileSize: file.manifest.size, fileType: file.manifest.type, ...(file.fingerprint ? { fingerprint: file.fingerprint } : {}) });
  const hash = metaHash(m);
  await put(cfg, key, paths.meta(hash), metaBytes(m));
  const deliverers = o.deliverers ?? (await sellerDeliverers(cfg, info.owner));
  const grants = await grantFileKey(cfg, key, { fileId: file.fileId, version, fileKey: file.fileKey, deliverers: [key.evm, ...deliverers] });
  return { file, meta: m, metaHash: hash, grants };
}

/**
 * Sell a file: encrypt and upload it, publish its metadata, seal its key to
 * the seller's deliverers (default: every active Folio key of the seller and
 * every allowed bot) and create the listing.
 */
export async function publishListing(
  cfg: FolioConfig,
  key: FolioKey,
  args: {
    input: Blob | Uint8Array;
    meta: ListingMetaInput;
    terms: Omit<ListingTerms, "contentRoot" | "keyCommitment" | "metaHash">;
    includeFingerprint: boolean;
    deliverers?: readonly string[];
    onProgress?: (doneBytes: number, totalBytes: number) => void;
  },
): Promise<PublishResult> {
  requireMarket(cfg);
  const p = await prepareVersion(cfg, key, 1, args.input, args.meta, args);
  const r = await createListing(cfg, key, { ...args.terms, contentRoot: p.file.contentRoot, keyCommitment: p.file.keyCommitment, metaHash: p.metaHash });
  return { hash: r.hash, listingId: r.listingId, version: 1, fileId: p.file.fileId, contentRoot: p.file.contentRoot, keyCommitment: p.file.keyCommitment, metaHash: p.metaHash, meta: p.meta, grants: p.grants };
}

/** Publish a new version of a listing's file (buyers get it by redelivery). */
export async function publishNewVersion(
  cfg: FolioConfig,
  key: FolioKey,
  listingId: bigint | number,
  args: { input: Blob | Uint8Array; meta: ListingMetaInput; includeFingerprint: boolean; deliverers?: readonly string[]; onProgress?: (doneBytes: number, totalBytes: number) => void },
): Promise<PublishResult> {
  const listing = await getListing(cfg, listingId);
  if (!listing) throw new FolioError("NOT_FOUND", `There is no listing ${listingId}.`);
  const version = listing.version + 1;
  const p = await prepareVersion(cfg, key, version, args.input, args.meta, args);
  const r = await publishVersion(cfg, key, listingId, { contentRoot: p.file.contentRoot, keyCommitment: p.file.keyCommitment, metaHash: p.metaHash });
  return { hash: r.hash, listingId: BigInt(listingId), version: r.version, fileId: p.file.fileId, contentRoot: p.file.contentRoot, keyCommitment: p.file.keyCommitment, metaHash: p.metaHash, meta: p.meta, grants: p.grants };
}

// ───────────────────────────── shares ─────────────────────────────

export interface ShareResult {
  hash: Hex;
  shareId: bigint;
  fileId: Hex;
  contentRoot: Hex;
  envelopeHash: Hex;
  /** The Folio keys the file key was sealed to, per recipient owner. */
  reached: { owner: Address; accounts: Address[] }[];
}

/**
 * Share a file with 1..32 owners: encrypt and upload it, seal its key to
 * every active Folio key of every recipient (cards checked against the
 * chain) and to the sender, upload the envelope and record the share.
 * Throws `CARD_MISSING` naming the owners that cannot receive anything yet.
 */
export async function shareFile(
  cfg: FolioConfig,
  key: FolioKey,
  args: { input: Blob | Uint8Array; recipients: readonly string[]; name?: string; type?: string; includeFingerprint?: boolean; onProgress?: (doneBytes: number, totalBytes: number) => void },
): Promise<ShareResult> {
  const market = requireMarket(cfg);
  const owners = [...new Map(args.recipients.map((r) => [lower(r), getAddress(lower(r))])).values()];
  if (owners.length < 1 || owners.length > 32) throw new FolioError("INVALID_ARGUMENT", "A share goes to 1 to 32 owners.");
  const me = await accountInfo(cfg, key.evm);
  if (!me.active) throw new FolioError("NOT_LINKED", "Link this Folio key to your QoreX account before sharing.");
  const infos = await Promise.all(owners.map((o) => accountInfo(cfg, o)));
  const folioKeys = owners.filter((_, i) => !isZeroAddress(infos[i].owner));
  if (folioKeys.length) {
    throw new FolioError("INVALID_ARGUMENT", `Shares go to owner (QoreX) accounts, and these are Folio keys: ${folioKeys.map((a) => toQor(a)).join(", ")}.`, { recipients: folioKeys });
  }

  const reached: ShareResult["reached"] = [];
  const recipients: SealRecipient[] = [recipientOf(key.seal)];
  const unreachable: string[] = [];
  for (const owner of owners) {
    const accounts = await activeAccountsOf(cfg, owner);
    const ok: Address[] = [];
    for (const a of accounts) {
      try {
        recipients.push(await recipientFor(cfg, a));
        ok.push(a);
      } catch (e) {
        if (!isFolioError(e) || e.code === "NETWORK") throw e;
      }
    }
    if (!ok.length) unreachable.push(toQor(owner));
    reached.push({ owner, accounts: ok });
  }
  if (unreachable.length) throw new FolioError("CARD_MISSING", `These owners have no active Folio key that can receive files yet: ${unreachable.join(", ")}.`, { owners: unreachable });

  const file = await encryptAndUpload(cfg, key, args.input, { version: 1, includeFingerprint: args.includeFingerprint ?? false, name: args.name, type: args.type, onProgress: args.onProgress });
  const envelope = sealShareKey({
    chainId: cfg.chainId,
    market,
    senderAccount: key.evm,
    contentRoot: file.contentRoot,
    payload: { fileKey: file.fileKey, fileId: file.fileId, storageAccount: key.evm, name: file.manifest.name || undefined },
    recipients,
  });
  const eh = envelopeHash(envelope);
  await upload(cfg, key, paths.share(file.contentRoot), envelope);
  const r = await share(cfg, key, { recipients: owners, envelopeHash: eh, contentRoot: file.contentRoot });
  return { hash: r.hash, shareId: r.shareId, fileId: file.fileId, contentRoot: file.contentRoot, envelopeHash: eh, reached };
}
