/**
 * Network constants (SPEC section 0) and the runtime configuration every
 * chain or storage call takes.
 */
import { getAddress, isAddress, type Address } from "viem";
import { FOLIO_MARKET } from "./generated/market.ts";
import { FolioError } from "./errors.ts";
import { isZeroAddress } from "./address.ts";

/** QoreChain testnet (qorechain-diana), verified by scripts/spike.ts. Every endpoint sends CORS `*`. */
export const NETWORK = {
  chainId: "qorechain-diana",
  evmChainId: 9800,
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  explorer: "https://explore.qore.network",
  faucet: "https://dashboard.qorechain.io/faucet",
  denom: "uqor",
} as const;

/** PQC precompiles active on the testnet (lower case, as in Solidity). */
export const PRECOMPILES = {
  pqcVerify: "0x0000000000000000000000000000000000000a01",
  pqcKeyStatus: "0x0000000000000000000000000000000000000a02",
} as const;

/** Native fee per gas in uqor: the chain minimum is 0.1 (feemarket min_gas_price), plus a margin. */
export const GAS_PRICE_UQOR = 0.12;

/** What Folio needs to talk to the chain and to storage. */
export interface FolioConfig {
  /** Cosmos REST (LCD). */
  rest: string;
  /** CometBFT RPC. */
  rpc: string;
  /** EVM JSON-RPC. */
  evmRpc: string;
  /** Native chain id (`qorechain-diana`). */
  chainId: string;
  /** EVM chain id (9800). */
  evmChainId: number;
  explorer: string;
  /** FolioMarket address (zero while it is not deployed). */
  market: Address;
  /** Block FolioMarket was deployed in: event scans start here. */
  deployBlock: bigint;
  /** Public Vercel Blob base URL, without a trailing slash (reads). */
  blobBase: string;
  /** Base URL of the Folio API (`""` = same origin in a browser). Uploads go to `${apiBase}/api/upload`. */
  apiBase: string;
}

const pick = (env: Record<string, string | undefined>, ...names: string[]) => {
  for (const n of names) {
    const v = env[n]?.trim();
    if (v) return v;
  }
  return undefined;
};

const noSlash = (s: string) => s.replace(/\/+$/, "");

/**
 * Build a config from environment variables (Vite `import.meta.env` or
 * `process.env`). Every value has a default from SPEC section 0 and the
 * generated FolioMarket file, except `blobBase` and `apiBase`.
 *
 * Read: `VITE_QORE_REST|QORE_REST`, `VITE_QORE_RPC|QORE_RPC`,
 * `VITE_QORE_EVM_RPC|QORE_EVM_RPC`, `VITE_FOLIO_MARKET|FOLIO_MARKET`,
 * `VITE_FOLIO_DEPLOY_BLOCK|FOLIO_DEPLOY_BLOCK`,
 * `VITE_BLOB_BASE|FOLIO_BLOB_BASE|BLOB_BASE`, `VITE_API_BASE|FOLIO_API_BASE`.
 */
export function configFrom(env: Record<string, string | undefined> = {}): FolioConfig {
  const marketRaw = pick(env, "VITE_FOLIO_MARKET", "FOLIO_MARKET") ?? FOLIO_MARKET.address;
  if (!isAddress(marketRaw, { strict: false })) throw new FolioError("INVALID_ARGUMENT", `FOLIO_MARKET is not a 0x address: ${marketRaw}`);
  const blockRaw = pick(env, "VITE_FOLIO_DEPLOY_BLOCK", "FOLIO_DEPLOY_BLOCK");
  if (blockRaw !== undefined && !/^\d+$/.test(blockRaw)) throw new FolioError("INVALID_ARGUMENT", `FOLIO_DEPLOY_BLOCK is not a block number: ${blockRaw}`);
  return {
    rest: noSlash(pick(env, "VITE_QORE_REST", "QORE_REST") ?? NETWORK.rest),
    rpc: noSlash(pick(env, "VITE_QORE_RPC", "QORE_RPC") ?? NETWORK.rpc),
    evmRpc: noSlash(pick(env, "VITE_QORE_EVM_RPC", "QORE_EVM_RPC") ?? NETWORK.evmRpc),
    chainId: FOLIO_MARKET.nativeChainId,
    evmChainId: FOLIO_MARKET.chainId,
    explorer: NETWORK.explorer,
    market: getAddress(marketRaw),
    deployBlock: blockRaw !== undefined ? BigInt(blockRaw) : BigInt(FOLIO_MARKET.deployBlock),
    blobBase: noSlash(pick(env, "VITE_BLOB_BASE", "FOLIO_BLOB_BASE", "BLOB_BASE") ?? ""),
    apiBase: noSlash(pick(env, "VITE_API_BASE", "FOLIO_API_BASE") ?? ""),
  };
}

/** True when the config points at a deployed FolioMarket. */
export const marketDeployed = (cfg: Pick<FolioConfig, "market">): boolean => !isZeroAddress(cfg.market);

/** Throw `NOT_DEPLOYED` unless FolioMarket is deployed; returns its address. */
export function requireMarket(cfg: Pick<FolioConfig, "market">): Address {
  if (!marketDeployed(cfg)) throw new FolioError("NOT_DEPLOYED", "FolioMarket is not deployed on this network yet, so this action is not available.");
  return cfg.market;
}

/** Explorer page of a native (upper-case hex) or EVM (`0x…`) transaction. */
export const txUrl = (cfg: Pick<FolioConfig, "explorer">, hash: string): string => `${cfg.explorer}/tx/${hash}`;
/** Explorer page of an address (`qor1…` or `0x…`). */
export const addressUrl = (cfg: Pick<FolioConfig, "explorer">, address: string): string => `${cfg.explorer}/address/${address}`;
/** Explorer page of a block. */
export const blockUrl = (cfg: Pick<FolioConfig, "explorer">, height: bigint | number): string => `${cfg.explorer}/block/${height}`;
