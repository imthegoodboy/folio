/**
 * Shared setup for the live tests: the testnet config and the funding owner
 * account. Secrets are read from the repository's `.env` and never printed;
 * the tests print only addresses and transaction hashes.
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { configFrom, folioKeyFromMnemonic, type FolioConfig, type FolioKey } from "../../src/index.ts";

const ENV_FILE = resolve(import.meta.dirname, "..", "..", "..", ".env");

function readDotEnv(): Record<string, string> {
  if (!existsSync(ENV_FILE)) throw new Error(`the live tests need ${ENV_FILE} (with FOLIO_E2E_BUYER_MNEMONIC)`);
  const out: Record<string, string> = {};
  for (const line of readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  }
  return out;
}

const dotEnv = readDotEnv();

/** A secret from `.env`. The value is returned, never logged. */
export function secret(name: string): string {
  const v = dotEnv[name] ?? process.env[name];
  if (!v) throw new Error(`${name} is not set in ${ENV_FILE}`);
  return v;
}

/** Testnet config: SPEC section 0 endpoints, FolioMarket from core/src/generated/market.ts (or FOLIO_MARKET). */
export const cfg: FolioConfig = configFrom({ ...process.env });

/** The funding owner account (FOLIO_E2E_BUYER_MNEMONIC): a QoreX-style account with its ML-DSA-87 key registered. */
export const ownerAccount = (): Promise<FolioKey> => folioKeyFromMnemonic(secret("FOLIO_E2E_BUYER_MNEMONIC"));

/** Print one labelled address or transaction hash (the only things the live tests print). */
export function show(label: string, value: string): void {
  console.log(`${label.padEnd(28)} ${value}`);
}
