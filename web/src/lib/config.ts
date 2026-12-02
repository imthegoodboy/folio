import * as core from "virtual:folio-core";
import { getAddress, type Address } from "viem";

/** QoreChain testnet (qorechain-diana). Every endpoint sends CORS `*`. */
export const NETWORK = {
  name: "QoreChain testnet",
  nativeChainId: "qorechain-diana",
  evmChainId: 9800,
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  explorer: "https://explore.qore.network",
  denom: "uqor",
  bech32Prefix: "qor",
} as const;

export const REPO = "https://github.com/imthegoodboy/folio";

/** QoreChain PQC precompiles FolioMarket calls (active on the testnet). */
export const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
export const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02";

/** What `virtual:folio-core` provides: @folio/core's generated FolioMarket deployment, when present. */
interface CoreDeployment {
  FOLIO_MARKET?: { address?: string | null; deployBlock?: number | bigint | string | null };
}
const fromCore = core as unknown as CoreDeployment;

const ZERO = /^0x0{40}$/i;

/** A real contract address: well-formed and not the zero address core uses before deployment. */
const asAddress = (v: unknown): Address | null => {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return /^0x[0-9a-fA-F]{40}$/.test(s) && !ZERO.test(s) ? getAddress(s) : null;
};

/** A block number above 0 (0 is core's "not deployed" value). */
const asBlock = (v: unknown): bigint | null => {
  if (typeof v === "bigint") return v > 0n ? v : null;
  if (typeof v === "number") return Number.isSafeInteger(v) && v > 0 ? BigInt(v) : null;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const b = BigInt(v.trim());
    return b > 0n ? b : null;
  }
  return null;
};

/**
 * Same precedence as @folio/core's own config: an explicit VITE_FOLIO_MARKET
 * wins, then the deployment generated into core by the contracts package.
 * The deploy block always comes from the same source as the address.
 */
const deployment: { address: Address; deployBlock: bigint | null } | null = (() => {
  const envAddress = asAddress(import.meta.env.VITE_FOLIO_MARKET);
  if (envAddress) return { address: envAddress, deployBlock: asBlock(import.meta.env.VITE_FOLIO_DEPLOY_BLOCK) };
  const coreAddress = asAddress(fromCore.FOLIO_MARKET?.address);
  if (coreAddress) return { address: coreAddress, deployBlock: asBlock(fromCore.FOLIO_MARKET?.deployBlock) };
  return null;
})();

/** The FolioMarket contract, or null while this build has no deployment configured. */
export const MARKET_ADDRESS: Address | null = deployment?.address ?? null;
/** Block FolioMarket was deployed in (start of event scans), or null when unknown. */
export const MARKET_DEPLOY_BLOCK: bigint | null = deployment?.deployBlock ?? null;

/** Public read base of the Vercel Blob store (no trailing slash), or null. */
export const BLOB_BASE: string | null = (() => {
  const v = import.meta.env.VITE_BLOB_BASE?.trim();
  return v && /^https:\/\/[a-z0-9.-]+\.public\.blob\.vercel-storage\.com\/?$/i.test(v) ? v.replace(/\/$/, "") : null;
})();

/** Rules FolioMarket and the upload API enforce, mirrored for form validation. */
export const LIMITS = {
  maxMemoBytes: 256,
  titleChars: 120,
  descriptionChars: 4000,
  maxTags: 8,
  maxShareRecipients: 32,
  minDeliveryWindow: 60,
  maxDeliveryWindow: 7 * 86_400,
  maxDisputeWindow: 30 * 86_400,
  chunkBytes: 1024 * 1024,
  previewBytes: 2 * 1024 * 1024,
  /** Largest file the browser seals; the whole plaintext is in memory while it is encrypted. */
  maxFileBytes: 100 * 1000 * 1000,
  /** Default top-up sent by QoreX when linking a new Folio key. */
  linkTopUpQor: 3,
} as const;

export const explorerTx = (hash: string) => `${NETWORK.explorer}/tx/${hash.startsWith("0x") ? hash : hash.toUpperCase()}`;
export const explorerAddress = (address: string) => `${NETWORK.explorer}/address/${address}`;
