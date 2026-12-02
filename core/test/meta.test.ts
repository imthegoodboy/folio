import { describe, expect, it } from "vitest";
import { META_LIMITS, isFolioError, metaBytes, metaHash, metaIssues, newMeta, parseMeta, sha3Hex, type ListingMeta } from "../src/index.ts";

const base: ListingMeta = {
  v: 1,
  title: "Field guide to lichens",
  description: "120 pages, with photographs.",
  category: "books",
  tags: ["nature", "pdf"],
  fileId: ("0x" + "ab".repeat(16)) as `0x${string}`,
  fileName: "lichens.pdf",
  fileType: "application/pdf",
  fileSize: 1234567,
  pages: 120,
  preview: { path: `previews/0x${"cd".repeat(32)}.png`, sha3: ("0x" + "cd".repeat(32)) as `0x${string}`, type: "image/png" },
  botUrl: "https://folio.example/api/bot/deliver",
  createdAt: "2026-12-02T18:00:00Z",
};

describe("listing metadata", () => {
  it("accepts a full, valid object", () => {
    expect(metaIssues(base)).toEqual([]);
  });
  it("produces canonical bytes in SPEC key order, and a SHA3-256 metaHash of those bytes", () => {
    const shuffled = Object.fromEntries(Object.entries(base).reverse()) as unknown as ListingMeta;
    const bytes = metaBytes(shuffled);
    const text = new TextDecoder().decode(bytes);
    expect(text.startsWith('{"v":1,"title":"Field guide to lichens","description":')).toBe(true);
    expect(text.indexOf('"createdAt"')).toBeGreaterThan(text.indexOf('"botUrl"'));
    expect(metaHash(shuffled)).toBe(sha3Hex(bytes));
    expect(metaHash(base)).toBe(metaHash(shuffled));
  });
  it("omits absent optional fields", () => {
    const { fileName: _a, pages: _b, preview: _c, botUrl: _d, ...min } = base;
    void _a, _b, _c, _d;
    const text = new TextDecoder().decode(metaBytes(min as ListingMeta));
    expect(text).not.toContain('"pages":');
    expect(text).not.toContain('"preview":');
  });
  it("enforces the SPEC limits", () => {
    expect(metaIssues({ ...base, title: "x".repeat(META_LIMITS.title + 1) }).length).toBe(1);
    expect(metaIssues({ ...base, title: "x".repeat(META_LIMITS.title) })).toEqual([]);
    expect(metaIssues({ ...base, title: "   " }).length).toBe(1);
    expect(metaIssues({ ...base, description: "d".repeat(4001) }).length).toBe(1);
    expect(metaIssues({ ...base, tags: ["1", "2", "3", "4", "5", "6", "7", "8", "9"] }).length).toBe(1);
    expect(metaIssues({ ...base, tags: ["a", "a"] }).length).toBe(1);
    expect(metaIssues({ ...base, fileId: "0x1234" }).length).toBe(1);
    expect(metaIssues({ ...base, botUrl: "http://example.com/bot" }).length).toBe(1);
    expect(metaIssues({ ...base, botUrl: "http://localhost:3000/api/bot" })).toEqual([]);
    expect(metaIssues({ ...base, preview: { ...base.preview!, path: `previews/0x${"ee".repeat(32)}.png` } }).length).toBe(1);
    expect(metaIssues({ ...base, createdAt: "yesterday" }).length).toBe(1);
    expect(metaIssues({ ...base, extra: 1 }).length).toBe(1);
    expect(metaIssues("nope")).toEqual(["The metadata is not an object."]);
  });
  it("counts characters, not bytes", () => {
    expect(metaIssues({ ...base, title: "é".repeat(120) })).toEqual([]);
  });
  it("parses stored bytes only when they match the on-chain hash", () => {
    const bytes = metaBytes(base);
    expect(parseMeta(bytes, metaHash(base))).toEqual(base);
    try {
      parseMeta(bytes, "0x" + "00".repeat(32));
      throw new Error("accepted");
    } catch (e) {
      expect(isFolioError(e, "META_HASH_MISMATCH")).toBe(true);
    }
  });
  it("newMeta fills v and createdAt", () => {
    const { v: _v, createdAt: _c, ...input } = base;
    void _v, _c;
    const m = newMeta(input);
    expect(m.v).toBe(1);
    expect(m.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
  });
});
