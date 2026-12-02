import { describe, expect, it } from "vitest";
import {
  createFolioKey,
  decryptMnemonic,
  encryptMnemonic,
  folioKeyFromMnemonic,
  isFolioError,
  passphraseStrength,
  recoveryKitText,
  toQor,
} from "../src/index.ts";

async function code(p: Promise<unknown>): Promise<string> {
  try {
    await p;
    return "no error";
  } catch (e) {
    return isFolioError(e) ? e.code : `other: ${(e as Error).message}`;
  }
}

describe("Folio keys", () => {
  it("are 24-word keys with matching qor1 / 0x addresses and seal keys", async () => {
    const k = await createFolioKey();
    expect(k.mnemonic.split(" ").length).toBe(24);
    expect(toQor(k.evm)).toBe(k.address);
    expect(k.seal.mlkemPublicKey.length).toBe(1568);
    expect(k.seal.x25519PublicKey.length).toBe(32);
    expect(k.account.pqc.publicKey.length).toBe(2592);
  });
  it("derive deterministically, and normalise typed phrases", async () => {
    const m = "test test test test test test test test test test test junk";
    const a = await folioKeyFromMnemonic(m);
    const b = await folioKeyFromMnemonic(`  TEST test\ttest test test test test test test test test   junk `);
    expect(b.evm).toBe(a.evm);
    expect(b.seal.mlkemPublicKey).toEqual(a.seal.mlkemPublicKey);
  });
  it("refuse invalid phrases", async () => {
    expect(await code(folioKeyFromMnemonic("test test test test test test test test test test test test"))).toBe("INVALID_MNEMONIC");
  });
});

describe("mnemonic encryption", () => {
  it("round-trips with Argon2id (64 MiB, t=3, p=1) + AES-256-GCM, and refuses a wrong passphrase", async () => {
    const k = await createFolioKey();
    const blob = await encryptMnemonic(k.mnemonic, "correct horse battery staple");
    expect(blob.v).toBe(1);
    expect(blob.kdf).toMatchObject({ name: "argon2id", m: 65536, t: 3, p: 1 });
    expect(blob.cipher.name).toBe("AES-256-GCM");
    expect(JSON.stringify(blob)).not.toContain(k.mnemonic.split(" ")[0] + " ");
    expect(await decryptMnemonic(blob, "correct horse battery staple")).toBe(k.mnemonic);
    expect(await decryptMnemonic(JSON.stringify(blob), "correct horse battery staple")).toBe(k.mnemonic);
    expect(await code(decryptMnemonic(blob, "correct horse battery stapl"))).toBe("WRONG_PASSPHRASE");
  });
  it("uses a fresh salt and IV every time", async () => {
    const k = await createFolioKey();
    const a = await encryptMnemonic(k.mnemonic, "0123456789ab");
    const b = await encryptMnemonic(k.mnemonic, "0123456789ab");
    expect(a.kdf.salt).not.toBe(b.kdf.salt);
    expect(a.cipher.iv).not.toBe(b.cipher.iv);
    expect(a.ct).not.toBe(b.ct);
  });
  it("detects a damaged blob and refuses short passphrases", async () => {
    const k = await createFolioKey();
    const blob = await encryptMnemonic(k.mnemonic, "0123456789ab");
    const ct = blob.ct.slice(0, -2) + (blob.ct.slice(-2) === "AA" ? "AB" : "AA");
    expect(await code(decryptMnemonic({ ...blob, ct }, "0123456789ab"))).toBe("WRONG_PASSPHRASE");
    expect(await code(decryptMnemonic("{not json", "0123456789ab"))).toBe("MALFORMED_KEY_BLOB");
    expect(await code(decryptMnemonic({ ...blob, v: 2 } as never, "0123456789ab"))).toBe("MALFORMED_KEY_BLOB");
    expect(await code(encryptMnemonic(k.mnemonic, "short"))).toBe("WEAK_PASSPHRASE");
  });
});

describe("passphrase strength", () => {
  it("requires 10 characters", () => {
    const s = passphraseStrength("Ab3$xyz");
    expect(s).toMatchObject({ score: 0, ok: false, label: "too short" });
  });
  it("rates known weak patterns as weak", () => {
    expect(passphraseStrength("password1234").ok).toBe(false);
    expect(passphraseStrength("aaaaaaaaaaaa").ok).toBe(false);
    expect(passphraseStrength("abcdefghijkl").ok).toBe(false);
  });
  it("accepts long random or multi-word passphrases", () => {
    expect(passphraseStrength("vX9#qL2!mR7@").ok).toBe(true);
    const words = passphraseStrength("orbit candle walnut prism ferry");
    expect(words.ok).toBe(true);
    expect(words.bits).toBeLessThanOrEqual(5 * 12.9 + 1);
  });
});

describe("recovery kit", () => {
  it("contains the phrase, both addresses and the restore steps", async () => {
    const k = await createFolioKey();
    const text = recoveryKitText({ mnemonic: k.mnemonic, owner: "qor1owner", account: k.address, createdAt: new Date("2026-01-02T03:04:05Z") });
    for (const w of k.mnemonic.split(" ")) expect(text).toContain(w);
    expect(text).toContain(k.address);
    expect(text).toContain("qor1owner");
    expect(text).toContain("2026-01-02T03:04:05Z");
    expect(text).toContain("Restore a Folio key");
    expect(text).toMatch(/ 1\. \w+/);
    expect(text).toMatch(/24\. \w+/);
  });
});
