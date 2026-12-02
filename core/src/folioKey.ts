/**
 * Folio keys: an account created in the browser (or on a bot server) from a
 * fresh BIP-39 mnemonic. One mnemonic gives the account's secp256k1 key, its
 * ML-DSA-87 key (both from `deriveUnifiedAccount`) and its ML-KEM-1024 +
 * X25519 seal keys (`deriveSealKeys`, index 0).
 *
 * The mnemonic is stored encrypted: Argon2id (hash-wasm, m = 64 MiB, t = 3,
 * p = 1, 16-byte salt, 32-byte key) and AES-256-GCM (WebCrypto).
 */
import { deriveSealKeys, type SealKeyPair } from "@qorechain/qoreseal";
import { classicalKeyFromPrivate, type ClassicalKey } from "@qorechain/qoresign";
import { deriveUnifiedAccount, generateMnemonic, validateMnemonic, type UnifiedAccount } from "@qorechain/sdk";
import { argon2id } from "hash-wasm";
import { getAddress, type Address } from "viem";
import { FolioError } from "./errors.ts";
import { fromBase64Url, fromHex, randomBytes, toBase64Url, utf8, fromUtf8 } from "./hex.ts";

export interface FolioKey {
  /** The BIP-39 recovery phrase. Secret: never log it, never send it anywhere. */
  mnemonic: string;
  /** secp256k1 + ML-DSA-87 account (index 0). Holds secret keys. */
  account: UnifiedAccount;
  /** ML-KEM-1024 + X25519 key pairs (index 0). Holds secret keys. */
  seal: SealKeyPair;
  /** `qor1…` address. */
  address: string;
  /** EIP-55 `0x…` address (the same 20 bytes). */
  evm: Address;
}

/** Trim, lower-case and single-space a typed recovery phrase. */
export function normalizeMnemonic(mnemonic: string): string {
  return mnemonic.normalize("NFKD").trim().toLowerCase().split(/\s+/).join(" ");
}

/** Derive a Folio key from its recovery phrase. Throws `INVALID_MNEMONIC`. */
export async function folioKeyFromMnemonic(mnemonic: string): Promise<FolioKey> {
  const m = normalizeMnemonic(mnemonic);
  if (!validateMnemonic(m)) throw new FolioError("INVALID_MNEMONIC", "The recovery phrase is not valid: check every word and their order.");
  const account = await deriveUnifiedAccount(m, 0);
  const seal = deriveSealKeys({ mnemonic: m, index: 0 });
  return { mnemonic: m, account, seal, address: account.cosmos, evm: getAddress(account.evm) };
}

/** A new Folio key from a fresh 24-word mnemonic (256 bits of entropy). */
export async function createFolioKey(): Promise<FolioKey> {
  return folioKeyFromMnemonic(generateMnemonic(256));
}

/** The account's eth_secp256k1 key in QoreSign form (for message signatures and cards). */
export function classicalKeyOf(key: Pick<FolioKey, "account">): ClassicalKey {
  return classicalKeyFromPrivate(fromHex(key.account.privateKey, 32), "eth_secp256k1");
}

// ───────────────────────────── mnemonic encryption ─────────────────────────────

/** Argon2id parameters (SPEC section 3): 64 MiB, 3 passes, 1 lane. */
export const ARGON2_PARAMS = { m: 65536, t: 3, p: 1, saltBytes: 16, keyBytes: 32 } as const;

/** Versioned JSON envelope of an encrypted recovery phrase. */
export interface EncryptedMnemonic {
  v: 1;
  kdf: { name: "argon2id"; m: number; t: number; p: number; salt: string };
  cipher: { name: "AES-256-GCM"; iv: string };
  /** base64url ciphertext with its 16-byte tag. */
  ct: string;
}

const MNEMONIC_AAD = utf8("folio:v1:mnemonic");

/** Copy into a fresh ArrayBuffer-backed array (WebCrypto's BufferSource). */
const buf = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

function subtle(): SubtleCrypto {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new FolioError("NOT_CONFIGURED", "This environment has no WebCrypto (crypto.subtle); use a current browser or Node 20+.");
  return s;
}

async function deriveAesKey(passphrase: string, salt: Uint8Array, m: number, t: number, p: number): Promise<CryptoKey> {
  const raw = await argon2id({
    password: utf8(passphrase.normalize("NFKC")),
    salt,
    iterations: t,
    parallelism: p,
    memorySize: m,
    hashLength: ARGON2_PARAMS.keyBytes,
    outputType: "binary",
  });
  try {
    return await subtle().importKey("raw", buf(raw), { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } finally {
    raw.fill(0);
  }
}

/** Encrypt a recovery phrase under a passphrase (at least 10 characters). */
export async function encryptMnemonic(mnemonic: string, passphrase: string): Promise<EncryptedMnemonic> {
  const m = normalizeMnemonic(mnemonic);
  if (!validateMnemonic(m)) throw new FolioError("INVALID_MNEMONIC", "The recovery phrase is not valid: check every word and their order.");
  if ([...passphrase].length < MIN_PASSPHRASE_LENGTH) throw new FolioError("WEAK_PASSPHRASE", `Use a passphrase of at least ${MIN_PASSPHRASE_LENGTH} characters.`);
  const salt = randomBytes(ARGON2_PARAMS.saltBytes);
  const iv = randomBytes(12);
  const key = await deriveAesKey(passphrase, salt, ARGON2_PARAMS.m, ARGON2_PARAMS.t, ARGON2_PARAMS.p);
  const ct = new Uint8Array(await subtle().encrypt({ name: "AES-GCM", iv: buf(iv), additionalData: buf(MNEMONIC_AAD), tagLength: 128 }, key, buf(utf8(m))));
  return {
    v: 1,
    kdf: { name: "argon2id", m: ARGON2_PARAMS.m, t: ARGON2_PARAMS.t, p: ARGON2_PARAMS.p, salt: toBase64Url(salt) },
    cipher: { name: "AES-256-GCM", iv: toBase64Url(iv) },
    ct: toBase64Url(ct),
  };
}

/** Parse and check an encrypted-phrase envelope (object or JSON text). Throws `MALFORMED_KEY_BLOB`. */
export function parseEncryptedMnemonic(blob: EncryptedMnemonic | string): EncryptedMnemonic {
  let v: unknown = blob;
  if (typeof blob === "string") {
    try {
      v = JSON.parse(blob);
    } catch {
      throw new FolioError("MALFORMED_KEY_BLOB", "The stored Folio key is damaged (not JSON).");
    }
  }
  const e = v as EncryptedMnemonic;
  const ok =
    !!e &&
    e.v === 1 &&
    e.kdf?.name === "argon2id" &&
    Number.isInteger(e.kdf.m) &&
    e.kdf.m >= 19456 &&
    e.kdf.m <= 4_194_304 &&
    Number.isInteger(e.kdf.t) &&
    e.kdf.t >= 1 &&
    e.kdf.t <= 16 &&
    Number.isInteger(e.kdf.p) &&
    e.kdf.p >= 1 &&
    e.kdf.p <= 8 &&
    typeof e.kdf.salt === "string" &&
    e.cipher?.name === "AES-256-GCM" &&
    typeof e.cipher.iv === "string" &&
    typeof e.ct === "string";
  if (!ok) throw new FolioError("MALFORMED_KEY_BLOB", "The stored Folio key is damaged or in an unknown format.");
  try {
    if (fromBase64Url(e.kdf.salt).length < 16 || fromBase64Url(e.cipher.iv).length !== 12 || fromBase64Url(e.ct).length < 17) throw new Error();
  } catch {
    throw new FolioError("MALFORMED_KEY_BLOB", "The stored Folio key is damaged or in an unknown format.");
  }
  return e;
}

/** Decrypt a recovery phrase. Throws `WRONG_PASSPHRASE` when the passphrase does not open it. */
export async function decryptMnemonic(blob: EncryptedMnemonic | string, passphrase: string): Promise<string> {
  const e = parseEncryptedMnemonic(blob);
  const key = await deriveAesKey(passphrase, fromBase64Url(e.kdf.salt), e.kdf.m, e.kdf.t, e.kdf.p);
  let pt: Uint8Array;
  try {
    pt = new Uint8Array(await subtle().decrypt({ name: "AES-GCM", iv: buf(fromBase64Url(e.cipher.iv)), additionalData: buf(MNEMONIC_AAD), tagLength: 128 }, key, buf(fromBase64Url(e.ct))));
  } catch {
    throw new FolioError("WRONG_PASSPHRASE", "That passphrase does not unlock this Folio key.");
  }
  const m = fromUtf8(pt);
  pt.fill(0);
  if (!validateMnemonic(m)) throw new FolioError("MALFORMED_KEY_BLOB", "The stored Folio key decrypted to something that is not a recovery phrase.");
  return m;
}

// ───────────────────────────── recovery kit ─────────────────────────────

export interface RecoveryKitInput {
  mnemonic: string;
  /** The owner's QoreX account (qor1… or 0x…). */
  owner: string;
  /** The Folio key's address (qor1… or 0x…). */
  account: string;
  /** Network name shown in the kit, default "QoreChain testnet (qorechain-diana)". */
  network?: string;
  /** Where to restore, e.g. https://folio.example. */
  appUrl?: string;
  createdAt?: Date;
}

/** The text of the downloadable recovery kit (shown once at creation). Contains the secret phrase. */
export function recoveryKitText(input: RecoveryKitInput): string {
  const words = normalizeMnemonic(input.mnemonic).split(" ");
  const created = (input.createdAt ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z");
  const columns: string[] = [];
  for (let i = 0; i < words.length; i += 3) {
    columns.push(
      words
        .slice(i, i + 3)
        .map((w, j) => `${String(i + j + 1).padStart(2, " ")}. ${w.padEnd(10, " ")}`)
        .join("  ")
        .trimEnd(),
    );
  }
  return [
    "FOLIO RECOVERY KIT",
    "==================",
    "",
    "Keep this file offline and private. Anyone who has these words can open",
    "everything bought or shared with this Folio key and can act as it.",
    "Folio never asks for these words; nobody from Folio will ever ask you for them.",
    "",
    `Network:        ${input.network ?? "QoreChain testnet (qorechain-diana)"}`,
    `Owner (QoreX):  ${input.owner}`,
    `Folio key:      ${input.account}`,
    `Created:        ${created}`,
    "",
    `Recovery phrase (${words.length} words, in this order):`,
    "",
    ...columns.map((c) => `  ${c}`),
    "",
    "To restore this Folio key on a new device:",
    `  1. Open Folio${input.appUrl ? ` (${input.appUrl})` : ""} and connect the owner's QoreX wallet.`,
    "  2. Go to Account, choose \"Restore a Folio key\" and type the words above in order.",
    "  3. Choose a new passphrase for this device.",
    "",
    "If you lost this phrase but still have your QoreX wallet: link a new Folio key",
    "from the Account page. Sellers deliver your purchases to the new key again.",
    "",
    "If this device was stolen: open Account on another device and unlink this",
    "Folio key. It then cannot buy, deliver or receive anything new.",
    "",
  ].join("\n");
}

// ───────────────────────────── passphrase strength ─────────────────────────────

export const MIN_PASSPHRASE_LENGTH = 10;

export interface PassphraseStrength {
  /** 0 too short, 1 weak, 2 fair, 3 good, 4 strong. */
  score: 0 | 1 | 2 | 3 | 4;
  label: "too short" | "weak" | "fair" | "good" | "strong";
  /** Conservative estimate of the guessing entropy, in bits. */
  bits: number;
  /** True when it may be used (at least 10 characters and at least "fair"). */
  ok: boolean;
  /** What to change, in plain sentences (empty when nothing). */
  feedback: string[];
}

const COMMON = [
  "password",
  "passwort",
  "qwerty",
  "azerty",
  "letmein",
  "welcome",
  "iloveyou",
  "admin",
  "monkey",
  "dragon",
  "football",
  "baseball",
  "sunshine",
  "princess",
  "master",
  "shadow",
  "folio",
  "qorechain",
  "qorex",
  "123456",
  "abcdef",
  "111111",
  "000000",
];

/**
 * A simple, conservative strength estimate: character-pool entropy with
 * repeats and runs discounted, word count for multi-word passphrases, and
 * known weak passwords capped. It is an estimate, not a guarantee.
 */
export function passphraseStrength(passphrase: string): PassphraseStrength {
  const p = passphrase.normalize("NFKC");
  const chars = [...p];
  const feedback: string[] = [];
  if (chars.length < MIN_PASSPHRASE_LENGTH) {
    return { score: 0, label: "too short", bits: 0, ok: false, feedback: [`Use at least ${MIN_PASSPHRASE_LENGTH} characters (${chars.length} now).`] };
  }
  let pool = 0;
  if (/[a-z]/.test(p)) pool += 26;
  if (/[A-Z]/.test(p)) pool += 26;
  if (/[0-9]/.test(p)) pool += 10;
  if (/[!-/:-@[-`{-~]/.test(p)) pool += 33;
  if (/\s/.test(p)) pool += 1;
  if (/[^\x00-\x7f]/.test(p)) pool += 100;

  // Repeated characters and runs (aaaa, abcd, 4321) add little.
  let effective = 0;
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i].codePointAt(0)!;
    const prev = i > 0 ? chars[i - 1].codePointAt(0)! : NaN;
    const prev2 = i > 1 ? chars[i - 2].codePointAt(0)! : NaN;
    const repeat = c === prev;
    const run = Math.abs(c - prev) === 1 && c - prev === prev - prev2;
    effective += repeat || run ? 0.25 : 1;
  }
  let bits = effective * Math.log2(Math.max(pool, 2));

  const words = p.trim().split(/[\s\-_.,]+/).filter(Boolean);
  if (words.length >= 3) bits = Math.min(bits, words.length * 12.9 + (/[0-9]/.test(p) ? 3.3 : 0) + (/[^A-Za-z0-9\s\-_.,]/.test(p) ? 5 : 0));

  const lowerP = p.toLowerCase();
  const common = COMMON.find((w) => lowerP.includes(w));
  if (common) {
    const rest = lowerP.split(common).join("");
    bits = Math.min(bits, 10 + [...rest].length * 3);
    feedback.push(`Avoid well-known words and patterns such as "${common}".`);
  }
  if (new Set(chars).size <= 3) {
    bits = Math.min(bits, 15);
    feedback.push("Use more different characters.");
  }
  bits = Math.round(bits);
  const score: 1 | 2 | 3 | 4 = bits < 45 ? 1 : bits < 60 ? 2 : bits < 80 ? 3 : 4;
  if (score <= 2 && !feedback.length) feedback.push("Make it longer: several unrelated words, or add more random characters.");
  const label = (["weak", "fair", "good", "strong"] as const)[score - 1];
  return { score, label, bits, ok: score >= 2, feedback };
}
