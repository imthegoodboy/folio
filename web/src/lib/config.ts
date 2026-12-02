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

/**
 * Shapes @folio/core may use to publish the FolioMarket deployment. Read with
 * static property access so the bundler keeps only what is used.
 */
interface CoreDeployment {
  FOLIO_MARKET?: string | { address?: string | null; deployBlock?: number | bigint | string };
  MARKET_ADDRESS?: string | null;
  DEPLOYMENT?: { market?: string | null; address?: string | null; deployBlock?: number | bigint | string };
}
const fromCore = core as unknown as CoreDeployment;

const asAddress = (v: unknown): Address | null => (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v.trim()) ? getAddress(v.trim()) : null);

function coreMarket(): Address | null {
  const fm = fromCore.FOLIO_MARKET;
  return (
    asAddress(typeof fm === "string" ? fm : fm?.address) ??
    asAddress(fromCore.MARKET_ADDRESS) ??
    asAddress(fromCore.DEPLOYMENT?.market ?? fromCore.DEPLOYMENT?.address)
  );
}

function coreDeployBlock(): bigint | null {
  const fm = fromCore.FOLIO_MARKET;
  const v = (typeof fm === "object" ? fm?.deployBlock : undefined) ?? fromCore.DEPLOYMENT?.deployBlock;
  try {
    return v === undefined || v === null ? null : BigInt(v);
  } catch {
    return null;
  }
}

function envDeployBlock(): bigint | null {
  const v = import.meta.env.VITE_FOLIO_DEPLOY_BLOCK?.trim();
  return v && /^\d+$/.test(v) ? BigInt(v) : null;
}

/** The FolioMarket contract, or null while this build has no deployment configured. */
export const MARKET_ADDRESS: Address | null = coreMarket() ?? asAddress(import.meta.env.VITE_FOLIO_MARKET);
export const MARKET_DEPLOY_BLOCK: bigint | null = coreDeployBlock() ?? envDeployBlock();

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
