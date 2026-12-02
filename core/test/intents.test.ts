import { mldsa87 } from "@qorechain/pqc";
import { describe, expect, it } from "vitest";
import { encodeAbiParameters, keccak256 } from "viem";
import {
  buyIntent,
  cancelIntent,
  confirmIntent,
  deadlineIn,
  deliverIntent,
  delivererIntent,
  disputeIntent,
  folioKeyFromMnemonic,
  fromHex,
  intentSignBytes,
  linkMemo,
  listIntent,
  parseOwnerMemo,
  recipientsHash,
  resolveIntent,
  shareIntent,
  signIntent,
  unlinkMemo,
  updateIntent,
  versionIntent,
  utf8,
} from "../src/index.ts";

// Mixed-case inputs on purpose: every address must come out lower case.
const MARKET = "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01";
const SENDER = "0x1111111111111111111111111111111111111111";
const m = "0xabcdef0123456789abcdef0123456789abcdef01";
const s = "0x1111111111111111111111111111111111111111";
const h = { market: MARKET, sender: SENDER, nonce: 7n, deadline: 1_700_000_000n };
const R = "0x" + "aa".repeat(32);
const K = "0x" + "bb".repeat(32);
const H = "0x" + "cc".repeat(32);
const E = "0x" + "dd".repeat(32);
const A = "0x2222222222222222222222222222222222222222";
const B = "0x3333333333333333333333333333333333333333";

describe("intent strings (SPEC section 2 table)", () => {
  it("deliverer: deliverer, allowed", () => {
    expect(delivererIntent(h, { deliverer: A, allowed: true })).toBe(`folio:v1:deliverer|${m}|${s}|7|1700000000|${A}|1`);
    expect(delivererIntent(h, { deliverer: A, allowed: false })).toBe(`folio:v1:deliverer|${m}|${s}|7|1700000000|${A}|0`);
  });
  it("list: price, supply, deliveryWindow, disputeWindow, arbiter, contentRoot, keyCommitment, metaHash", () => {
    expect(
      listIntent(h, { price: 2_500_000_000_000_000_000n, supply: 0, deliveryWindow: 3600, disputeWindow: 0, arbiter: "0x0000000000000000000000000000000000000000", contentRoot: R, keyCommitment: K, metaHash: H }),
    ).toBe(`folio:v1:list|${m}|${s}|7|1700000000|2500000000000000000|0|3600|0|0x0000000000000000000000000000000000000000|${R}|${K}|${H}`);
  });
  it("update: listingId, price, supply, active", () => {
    expect(updateIntent(h, { listingId: 3n, price: 10n, supply: 5, active: false })).toBe(`folio:v1:update|${m}|${s}|7|1700000000|3|10|5|0`);
  });
  it("version: listingId, contentRoot, keyCommitment, metaHash", () => {
    expect(versionIntent(h, { listingId: 3n, contentRoot: R.toUpperCase().replace("0X", "0x"), keyCommitment: K, metaHash: H })).toBe(`folio:v1:version|${m}|${s}|7|1700000000|3|${R}|${K}|${H}`);
  });
  it("buy: listingId, msg.value (price), version", () => {
    expect(buyIntent(h, { listingId: 12n, price: 1_000_000_000_000_000_000n, version: 2 })).toBe(`folio:v1:buy|${m}|${s}|7|1700000000|12|1000000000000000000|2`);
  });
  it("deliver: purchaseId, recipient, version, envelopeHash", () => {
    expect(deliverIntent(h, { purchaseId: 9n, recipient: B, version: 1, envelopeHash: E })).toBe(`folio:v1:deliver|${m}|${s}|7|1700000000|9|${B}|1|${E}`);
  });
  it("confirm: purchaseId", () => {
    expect(confirmIntent(h, { purchaseId: 9n })).toBe(`folio:v1:confirm|${m}|${s}|7|1700000000|9`);
  });
  it("dispute: purchaseId, reasonHash", () => {
    expect(disputeIntent(h, { purchaseId: 9n, reasonHash: H })).toBe(`folio:v1:dispute|${m}|${s}|7|1700000000|9|${H}`);
  });
  it("resolve: purchaseId, buyerBps", () => {
    expect(resolveIntent(h, { purchaseId: 9n, buyerBps: 2500 })).toBe(`folio:v1:resolve|${m}|${s}|7|1700000000|9|2500`);
    expect(() => resolveIntent(h, { purchaseId: 9n, buyerBps: 10001 })).toThrow();
  });
  it("cancel: purchaseId", () => {
    expect(cancelIntent(h, { purchaseId: 9n })).toBe(`folio:v1:cancel|${m}|${s}|7|1700000000|9`);
  });
  it("share: recipientsHash = keccak256(abi.encodePacked(address[])), envelopeHash, contentRoot", () => {
    // abi.encodePacked(address[]) pads each element to 32 bytes: the same bytes as abi.encode's array body.
    const padded = encodeAbiParameters([{ type: "address" }, { type: "address" }], [A, B]);
    const expected = keccak256(padded);
    expect(recipientsHash([A, B])).toBe(expected);
    expect(shareIntent(h, { recipients: [A, B], envelopeHash: E, contentRoot: R })).toBe(`folio:v1:share|${m}|${s}|7|1700000000|${expected}|${E}|${R}`);
    expect(() => recipientsHash([])).toThrow();
    expect(() => recipientsHash(Array.from({ length: 33 }, () => A))).toThrow();
  });
  it("refuses malformed fields", () => {
    expect(() => confirmIntent({ ...h, nonce: -1n }, { purchaseId: 1n })).toThrow();
    expect(() => disputeIntent(h, { purchaseId: 1n, reasonHash: "0x1234" })).toThrow();
    expect(() => deliverIntent(h, { purchaseId: 1n, recipient: "not an address", version: 1, envelopeHash: E })).toThrow();
  });
});

describe("owner memos", () => {
  it("link and unlink memos are lower-case 0x", () => {
    expect(linkMemo(A.toUpperCase().replace("0X", "0x"), MARKET)).toBe(`folio:v1:link:${A}:${m}`);
    expect(unlinkMemo(B, MARKET)).toBe(`folio:v1:unlink:${B}:${m}`);
  });
  it("accepts qor1 addresses", async () => {
    const key = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    expect(linkMemo(key.address, MARKET)).toBe(`folio:v1:link:${key.evm.toLowerCase()}:${m}`);
  });
  it("parses its own memos", () => {
    expect(parseOwnerMemo(linkMemo(A, MARKET))).toEqual({ kind: "link", account: A, market: m });
    expect(parseOwnerMemo("folio:v1:link:0xnope")).toBeUndefined();
  });
});

describe("signing intents", () => {
  it("signs the QoreSign message bytes with ML-DSA-87 (4627 bytes)", async () => {
    const key = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    const data = confirmIntent({ ...h, sender: key.evm }, { purchaseId: 1n });
    const sig = signIntent(key, data, "qorechain-diana");
    expect(fromHex(sig).length).toBe(4627);
    const bytes = intentSignBytes(data, "qorechain-diana");
    expect(bytes).toEqual(utf8(`qorechain-msg-v1|qorechain-diana|${data}`));
    expect(mldsa87.verify(key.account.pqc.publicKey, bytes, fromHex(sig))).toBe(true);
    expect(mldsa87.verify(key.account.pqc.publicKey, intentSignBytes(data, "qorechain-vladi"), fromHex(sig))).toBe(false);
  });
  it("refuses to sign anything that is not a FolioMarket intent", async () => {
    const key = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    expect(() => signIntent(key, "hello")).toThrow();
    expect(() => signIntent(key, `folio:v1:upload|${s}|card.json|${H}|10|1700000000`)).toThrow();
  });
  it("deadlines are 1 s to 1 h ahead", () => {
    expect(deadlineIn(600, 1000)).toBe(1600n);
    expect(() => deadlineIn(3601)).toThrow();
    expect(() => deadlineIn(0)).toThrow();
  });
});
