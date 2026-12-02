import { generateSealKeys, recipientOf, seal } from "@qorechain/qoreseal";
import { describe, expect, it } from "vitest";
import {
  PURPOSE,
  envelopeHash,
  fileKeyAad,
  isFolioError,
  licenseAad,
  newFileKey,
  openFileKey,
  openLicense,
  openShareKey,
  sealFileKey,
  sealLicense,
  sealShareKey,
  sha3Hex,
  shareAad,
  utf8,
} from "../src/index.ts";

const chainId = "qorechain-diana";
const market = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const buyer = generateSealKeys();
const other = generateSealKeys();
const recipient = "0x2222222222222222222222222222222222222222";
const fileId = `0x${"0a".repeat(16)}` as const;
const contentRoot = "0x" + "cc".repeat(32);

function code(f: () => unknown): string {
  try {
    f();
    return "no error";
  } catch (e) {
    return isFolioError(e) ? e.code : `other: ${(e as Error).message}`;
  }
}

describe("licences", () => {
  const fileKey = newFileKey(2);
  const ctx = { chainId, market, purchaseId: 41n, listingId: 7n, version: 2, recipient };
  const envelope = sealLicense({ ...ctx, fileKey, recipientKeys: recipientOf(buyer) });

  it("uses the exact SPEC aad", () => {
    expect(licenseAad(ctx)).toBe(`folio:v1:license|qorechain-diana|0xabcdef0123456789abcdef0123456789abcdef01|41|7|2|${recipient}`);
  });
  it("opens for the right purchase, listing, version and recipient", () => {
    const k = openLicense({ ...ctx, envelope, keys: buyer });
    expect(k.epoch).toBe(2n);
    expect(k.key).toEqual(fileKey.key);
    expect(envelopeHash(envelope)).toBe(sha3Hex(envelope));
  });
  it("is bound to the purchase id, listing, version, recipient, market and chain", () => {
    expect(code(() => openLicense({ ...ctx, purchaseId: 42n, envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openLicense({ ...ctx, listingId: 8n, envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openLicense({ ...ctx, version: 3, envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openLicense({ ...ctx, recipient: "0x3333333333333333333333333333333333333333", envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openLicense({ ...ctx, market: "0x" + "44".repeat(20), envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openLicense({ ...ctx, chainId: "qorechain-vladi", envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
  });
  it("cannot be opened by another key", () => {
    expect(code(() => openLicense({ ...ctx, envelope, keys: other }))).toBe("DECRYPTION_FAILED");
  });
});

describe("file keys for the seller and bots", () => {
  it("seal to several recipients, bound to fileId and version", () => {
    const fileKey = newFileKey(1);
    const envelope = sealFileKey({ chainId, fileId, version: 1, fileKey, recipients: [recipientOf(buyer), recipientOf(other)] });
    expect(fileKeyAad({ chainId, fileId, version: 1 })).toBe(`folio:v1:filekey|qorechain-diana|${fileId}|1`);
    expect(openFileKey({ chainId, fileId, version: 1, envelope, keys: buyer }).key).toEqual(fileKey.key);
    expect(openFileKey({ chainId, fileId, version: 1, envelope, keys: other }).key).toEqual(fileKey.key);
    expect(code(() => openFileKey({ chainId, fileId, version: 2, envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openFileKey({ chainId, fileId: "0x" + "0b".repeat(16), version: 1, envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
  });
});

describe("shares", () => {
  it("carry the key and the file location, bound to sender and content root", () => {
    const fileKey = newFileKey(1);
    const sender = "0x5555555555555555555555555555555555555555";
    const ctx = { chainId, market, senderAccount: sender, contentRoot };
    expect(shareAad(ctx)).toBe(`folio:v1:share|qorechain-diana|0xabcdef0123456789abcdef0123456789abcdef01|${sender}|${contentRoot}`);
    const envelope = sealShareKey({ ...ctx, payload: { fileKey, fileId, storageAccount: sender, name: "notes.txt" }, recipients: [recipientOf(buyer)] });
    const p = openShareKey({ ...ctx, envelope, keys: buyer });
    expect(p.fileKey.key).toEqual(fileKey.key);
    expect(p.fileId).toBe(fileId);
    expect(p.storageAccount).toBe(sender);
    expect(p.name).toBe("notes.txt");
    expect(code(() => openShareKey({ ...ctx, contentRoot: "0x" + "dd".repeat(32), envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
    expect(code(() => openShareKey({ ...ctx, senderAccount: recipient, envelope, keys: buyer }))).toBe("DECRYPTION_FAILED");
  });
  it("refuse an envelope with the right aad whose payload is not a share", () => {
    const sender = "0x5555555555555555555555555555555555555555";
    const ctx = { chainId, market, senderAccount: sender, contentRoot };
    const aad = utf8(shareAad(ctx));
    for (const payload of ['{"v":1,"epochKey":"0xabc","fileId":"' + fileId + '","storage":"' + sender + '"}', '{"v":2}', "not json", '{"v":1,"epochKey":"0x00","fileId":"' + fileId + '","storage":"' + sender + '"}']) {
      const envelope = seal({ chainId, purpose: PURPOSE.share, aad, recipients: [recipientOf(buyer)], plaintext: utf8(payload) });
      expect(code(() => openShareKey({ ...ctx, envelope, keys: buyer })), payload).toBe("DECRYPTION_FAILED");
    }
  });
});
