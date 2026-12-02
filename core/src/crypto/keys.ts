/**
 * Sealing file keys with QoreSeal (ML-KEM-1024 + X25519, SPEC section 3):
 *
 * - to the seller's own Folio keys and delivery bots: purpose `folio-filekey`,
 *   aad `folio:v1:filekey|<chainId>|<fileId>|<version>`;
 * - to a buyer's Folio key (a licence): purpose `folio-license`,
 *   aad `folio:v1:license|<chainId>|<market>|<purchaseId>|<listingId>|<version>|<recipient>`;
 * - to the Folio keys of share recipients: purpose `folio-share`,
 *   aad `folio:v1:share|<chainId>|<market>|<senderAccount>|<contentRoot>`.
 *
 * Opening with any other aad fails, so an envelope cannot be replayed for
 * another purchase, recipient, version or file.
 */
import { decodeEpochKey, encodeEpochKey, isQoreSealError, open, seal, type EpochKey, type SealKeyPair, type SealRecipient } from "@qorechain/qoreseal";
import { lower } from "../address.ts";
import { FolioError } from "../errors.ts";
import { fromHex, fromUtf8, isHex16, isHex32, sha3Hex, toHex, utf8, type Hex } from "../hex.ts";

export const PURPOSE = { fileKey: "folio-filekey", license: "folio-license", share: "folio-share" } as const;

type Uint = bigint | number;
const dec = (v: Uint, name: string) => {
  const b = BigInt(v);
  if (b < 0n) throw new FolioError("INVALID_ARGUMENT", `${name} must be a non-negative integer.`);
  return b.toString(10);
};
const id16 = (v: string) => {
  const s = v.toLowerCase();
  if (!isHex16(s)) throw new FolioError("INVALID_ARGUMENT", "A fileId is 16 bytes of 0x hex.");
  return s;
};
const id32 = (v: string, name: string) => {
  const s = v.toLowerCase();
  if (!isHex32(s)) throw new FolioError("INVALID_ARGUMENT", `${name} must be 32 bytes of 0x hex.`);
  return s;
};

/** SHA3-256 of the envelope bytes (what FolioMarket records as `envelopeHash`). */
export const envelopeHash = (envelope: Uint8Array): Hex => sha3Hex(envelope);

function openOrExplain(args: Parameters<typeof open>[0], what: string): Uint8Array {
  try {
    return open(args);
  } catch (e) {
    if (isQoreSealError(e, "NOT_A_RECIPIENT")) throw new FolioError("DECRYPTION_FAILED", `This ${what} was not sealed to this Folio key.`, undefined, { cause: e });
    if (isQoreSealError(e, "MALFORMED_ENVELOPE")) throw new FolioError("DECRYPTION_FAILED", `This ${what} is damaged.`, undefined, { cause: e });
    throw new FolioError("DECRYPTION_FAILED", `This ${what} does not open with this Folio key for this purpose: it was made for something else or changed.`, undefined, { cause: e });
  }
}

function epochKeyOf(payload: Uint8Array, version: Uint | undefined, what: string): EpochKey {
  let k: EpochKey;
  try {
    k = decodeEpochKey(payload);
  } catch (e) {
    throw new FolioError("DECRYPTION_FAILED", `The ${what} does not carry a file key.`, undefined, { cause: e });
  }
  if (version !== undefined && k.epoch !== BigInt(version)) throw new FolioError("KEY_COMMITMENT_MISMATCH", `The ${what} carries the key of version ${k.epoch}, not ${version}.`);
  return k;
}

// ───────────────────────────── seller keys and bots ─────────────────────────────

export interface FileKeyContext {
  chainId: string;
  fileId: string;
  version: Uint;
}

export const fileKeyAad = (c: FileKeyContext): string => `folio:v1:filekey|${c.chainId}|${id16(c.fileId)}|${dec(c.version, "version")}`;

/** Seal a file key to the seller's own Folio keys and delivery bots. */
export function sealFileKey(c: FileKeyContext & { fileKey: EpochKey; recipients: SealRecipient[] }): Uint8Array {
  if (!c.recipients.length) throw new FolioError("INVALID_ARGUMENT", "A file key needs at least one recipient.");
  return seal({ chainId: c.chainId, purpose: PURPOSE.fileKey, aad: utf8(fileKeyAad(c)), recipients: c.recipients, plaintext: encodeEpochKey(c.fileKey) });
}

/** Open a file key sealed with {@link sealFileKey}. */
export function openFileKey(c: FileKeyContext & { envelope: Uint8Array; keys: SealKeyPair }): EpochKey {
  return epochKeyOf(openOrExplain({ chainId: c.chainId, purpose: PURPOSE.fileKey, aad: utf8(fileKeyAad(c)), envelope: c.envelope, keys: c.keys }, "file key"), c.version, "file key");
}

// ───────────────────────────── licences ─────────────────────────────

export interface LicenseContext {
  chainId: string;
  market: string;
  purchaseId: Uint;
  listingId: Uint;
  version: Uint;
  /** The buyer's Folio key the licence is for. */
  recipient: string;
}

export const licenseAad = (c: LicenseContext): string =>
  `folio:v1:license|${c.chainId}|${lower(c.market)}|${dec(c.purchaseId, "purchaseId")}|${dec(c.listingId, "listingId")}|${dec(c.version, "version")}|${lower(c.recipient)}`;

/** Seal a file key to one buyer Folio key (a resolved, card-verified recipient). */
export function sealLicense(c: LicenseContext & { fileKey: EpochKey; recipientKeys: SealRecipient }): Uint8Array {
  return seal({ chainId: c.chainId, purpose: PURPOSE.license, aad: utf8(licenseAad(c)), recipients: [c.recipientKeys], plaintext: encodeEpochKey(c.fileKey) });
}

/** Open a licence. Fails with `DECRYPTION_FAILED` for any other purchase, listing, version or recipient. */
export function openLicense(c: LicenseContext & { envelope: Uint8Array; keys: SealKeyPair }): EpochKey {
  return epochKeyOf(openOrExplain({ chainId: c.chainId, purpose: PURPOSE.license, aad: utf8(licenseAad(c)), envelope: c.envelope, keys: c.keys }, "licence"), c.version, "licence");
}

// ───────────────────────────── shares ─────────────────────────────

export interface ShareContext {
  chainId: string;
  market: string;
  /** The sender's Folio key (the `share` caller). */
  senderAccount: string;
  contentRoot: string;
}

export const shareAad = (c: ShareContext): string => `folio:v1:share|${c.chainId}|${lower(c.market)}|${lower(c.senderAccount)}|${id32(c.contentRoot, "contentRoot")}`;

/** What a share envelope carries: the file key and where the encrypted file is. */
export interface SharePayload {
  fileKey: EpochKey;
  fileId: Hex;
  /** The Folio key whose storage namespace holds the encrypted file. */
  storageAccount: string;
  /** Optional file name shown to the recipients (the manifest has the real one). */
  name?: string;
}

function encodeSharePayload(p: SharePayload): Uint8Array {
  const o: Record<string, unknown> = { v: 1, epochKey: toHex(encodeEpochKey(p.fileKey)), fileId: id16(p.fileId), storage: lower(p.storageAccount) };
  if (p.name) o.name = p.name.slice(0, 255);
  return utf8(JSON.stringify(o));
}

function decodeSharePayload(b: Uint8Array): SharePayload {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(fromUtf8(b));
  } catch (e) {
    throw new FolioError("DECRYPTION_FAILED", "The share does not carry a readable payload.", undefined, { cause: e });
  }
  if (
    !o ||
    typeof o !== "object" ||
    o.v !== 1 ||
    typeof o.epochKey !== "string" ||
    !/^0x(?:[0-9a-f]{2})+$/.test(o.epochKey) ||
    !isHex16(o.fileId) ||
    typeof o.storage !== "string" ||
    !/^0x[0-9a-f]{40}$/.test(o.storage) ||
    (o.name !== undefined && typeof o.name !== "string")
  ) {
    throw new FolioError("DECRYPTION_FAILED", "The share's payload is malformed.");
  }
  return {
    fileKey: epochKeyOf(fromHex(o.epochKey), undefined, "share"),
    fileId: o.fileId as Hex,
    storageAccount: o.storage,
    ...(typeof o.name === "string" ? { name: o.name } : {}),
  };
}

/** Seal a share to every active Folio key of every recipient owner (card-verified recipients). */
export function sealShareKey(c: ShareContext & { payload: SharePayload; recipients: SealRecipient[] }): Uint8Array {
  if (!c.recipients.length) throw new FolioError("INVALID_ARGUMENT", "A share needs at least one recipient key.");
  return seal({ chainId: c.chainId, purpose: PURPOSE.share, aad: utf8(shareAad(c)), recipients: c.recipients, plaintext: encodeSharePayload(c.payload) });
}

/** Open a share envelope. */
export function openShareKey(c: ShareContext & { envelope: Uint8Array; keys: SealKeyPair }): SharePayload {
  return decodeSharePayload(openOrExplain({ chainId: c.chainId, purpose: PURPOSE.share, aad: utf8(shareAad(c)), envelope: c.envelope, keys: c.keys }, "share"));
}
