/**
 * The EVM lane for a Folio key (browser and Node). A QoreChain account with a
 * registered ML-DSA-87 key may send secp256k1-signed EVM transactions only
 * inside an EVM window it opened with a hybrid-signed native message. Folio
 * keys open windows scoped to FolioMarket alone.
 */
import { evmWindowCost } from "@qorechain/evm";
import { MAX_EVM_WINDOW_BLOCKS, MAX_EVM_WINDOW_TXS, classifyEvmWindowRejection, fetchEvmWindow, openEvmWindowMsg, type EvmWindow } from "@qorechain/sdk";
import { createPublicClient, createWalletClient, defineChain, http, type Abi, type Chain, type Hex, type Log, type PublicClient } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { lower } from "./address.ts";
import { requireMarket, type FolioConfig } from "./config.ts";
import { FolioError, decodeMarketError, explain, isFolioError } from "./errors.ts";
import type { FolioKey } from "./folioKey.ts";
import { FOLIO_MARKET } from "./generated/market.ts";
import { balance, broadcastUnlocked, pqcStatus, withAccountLock } from "./native.ts";
import { formatQor, WEI_PER_UQOR } from "./units.ts";

export type { EvmWindow };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** viem chain for the configured EVM endpoint (9800 on the testnet). */
export function folioChain(cfg: Pick<FolioConfig, "evmChainId" | "evmRpc" | "explorer">): Chain {
  return defineChain({
    id: cfg.evmChainId,
    name: "QoreChain Testnet",
    nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
    rpcUrls: { default: { http: [cfg.evmRpc] } },
    blockExplorers: { default: { name: "QoreChain Explorer", url: cfg.explorer } },
    testnet: true,
  });
}

const clients = new Map<string, PublicClient>();

/** A shared viem public client per EVM endpoint. */
export function publicClient(cfg: Pick<FolioConfig, "evmChainId" | "evmRpc" | "explorer">): PublicClient {
  const id = `${cfg.evmChainId}|${cfg.evmRpc}`;
  let c = clients.get(id);
  if (!c) {
    c = createPublicClient({ chain: folioChain(cfg), transport: http(cfg.evmRpc, { retryCount: 3, retryDelay: 400, timeout: 20_000 }) }) as PublicClient;
    clients.set(id, c);
  }
  return c;
}

// ───────────────────────────── chain clock ─────────────────────────────

let clock: { at: number; secondsPerBlock: number } | undefined;

/** The recent average block time in seconds (measured over 10,000 blocks, cached for 10 minutes). */
export async function secondsPerBlock(cfg: Pick<FolioConfig, "evmChainId" | "evmRpc" | "explorer">): Promise<number> {
  if (clock && Date.now() - clock.at < 600_000) return clock.secondsPerBlock;
  const pc = publicClient(cfg);
  const latest = await pc.getBlock({ blockTag: "latest" });
  const back = latest.number > 10_000n ? 10_000n : latest.number - 1n;
  if (back <= 0n) return 1.5;
  const earlier = await pc.getBlock({ blockNumber: latest.number - back });
  const spb = Number(latest.timestamp - earlier.timestamp) / Number(back);
  clock = { at: Date.now(), secondsPerBlock: spb > 0 ? spb : 1.5 };
  return clock.secondsPerBlock;
}

/** The latest block's timestamp (unix seconds): the clock FolioMarket checks windows and deadlines against. */
export async function chainTime(cfg: Pick<FolioConfig, "evmChainId" | "evmRpc" | "explorer">): Promise<number> {
  const b = await publicClient(cfg).getBlock({ blockTag: "latest" });
  return Number(b.timestamp);
}

// ───────────────────────────── window ─────────────────────────────

/** Window sizing: about one day (capped by the chain's MAX_EVM_WINDOW_BLOCKS), 200 transactions. */
export const WINDOW = {
  targetSeconds: 86_400,
  maxTxs: 200n < MAX_EVM_WINDOW_TXS ? 200n : MAX_EVM_WINDOW_TXS,
  /** Gas reserved per future transaction when sizing `maxValue`. */
  reserveGasPerTx: 800_000n,
  /** A window with fewer blocks left than this is refreshed before sending. */
  minRemainingBlocks: 60n,
} as const;

/** The Folio key's EVM window, as the chain reports it. */
export async function windowStatus(cfg: Pick<FolioConfig, "rest">, key: Pick<FolioKey, "address">): Promise<EvmWindow> {
  try {
    return await fetchEvmWindow({ rest: cfg.rest, address: key.address });
  } catch (e) {
    throw new FolioError("NETWORK", "QoreChain did not report this Folio key's EVM window; try again in a moment.", undefined, { cause: e });
  }
}

/** True when the window may carry one more market transaction costing `txCostUqor` (value + max fee). */
export function windowCovers(w: EvmWindow, market: string, txCostUqor: bigint): boolean {
  const targets = w.allowedTargets.map((t) => t.toLowerCase());
  return (
    w.found &&
    w.live &&
    !w.nativeOnly &&
    targets.length > 0 &&
    targets.includes(market.toLowerCase()) &&
    w.remainingTxs >= 1n &&
    w.remainingBlocks >= WINDOW.minRemainingBlocks &&
    w.remainingValue >= txCostUqor
  );
}

type WindowCfg = Pick<FolioConfig, "rest" | "rpc" | "chainId" | "evmChainId" | "evmRpc" | "explorer" | "market">;

async function ensureMarketWindowUnlocked(cfg: WindowCfg, key: FolioKey, txCostUqor: bigint, force: boolean): Promise<EvmWindow> {
  const market = requireMarket(cfg);
  const w = await windowStatus(cfg, key);
  if (!force && windowCovers(w, market, txCostUqor)) return w;

  const pq = await pqcStatus(cfg, key.address);
  if (!pq.registered) throw new FolioError("PQC_KEY_MISSING", "This Folio key has no ML-DSA-87 key registered yet, so it cannot open an EVM window; register it first.");
  const [spb, fees] = await Promise.all([secondsPerBlock(cfg), publicClient(cfg).estimateFeesPerGas()]);
  const wanted = BigInt(Math.ceil(WINDOW.targetSeconds / spb));
  const blocks = wanted < MAX_EVM_WINDOW_BLOCKS ? wanted : MAX_EVM_WINDOW_BLOCKS;
  const reserve = evmWindowCost({ gas: WINDOW.reserveGasPerTx, maxFeePerGas: fees.maxFeePerGas });
  const maxValue = txCostUqor + reserve * (WINDOW.maxTxs - 1n);
  await broadcastUnlocked(cfg, key, [openEvmWindowMsg({ sender: key.address, blocks, maxTxs: WINDOW.maxTxs, maxValue, allowedTargets: [lower(market)] })], {
    memo: "folio: EVM window for FolioMarket",
  });
  const until = Date.now() + 30_000;
  for (;;) {
    const now = await windowStatus(cfg, key).catch(() => null);
    if (now && now.live && (!w.found || now.openedHeight !== w.openedHeight)) return now;
    if (Date.now() > until) throw new FolioError("EVM_WINDOW", "The EVM window was opened but QoreChain does not report it yet; try again in a moment.");
    await sleep(1000);
  }
}

/**
 * Make sure the Folio key has a live EVM window scoped to FolioMarket that
 * covers one more transaction of `txCostUqor` (value + gas limit x max fee,
 * in uqor). Reuses a live window when it is enough; otherwise opens one for
 * about a day (at most MAX_EVM_WINDOW_BLOCKS), 200 transactions, valued for
 * this transaction plus a gas reserve for the others.
 */
export async function ensureMarketWindow(cfg: WindowCfg, key: FolioKey, txCostUqor: bigint, opts: { force?: boolean } = {}): Promise<EvmWindow> {
  return withAccountLock(key.address, () => ensureMarketWindowUnlocked(cfg, key, txCostUqor, opts.force ?? false));
}

// ───────────────────────────── contract calls ─────────────────────────────

export interface MarketTxResult {
  hash: Hex;
  blockNumber: bigint;
  gasUsed: bigint;
  logs: Log[];
}

function refusal(e: unknown, what: string): FolioError {
  if (isFolioError(e)) return e;
  const revert = decodeMarketError(e);
  if (revert) return new FolioError("CONTRACT_REFUSED", revert.sentence, { errorName: revert.errorName, args: revert.args, data: revert.data }, { cause: e });
  const m = `${(e as { shortMessage?: string })?.shortMessage ?? ""} ${(e as Error)?.message ?? ""}`;
  if (/insufficient funds|exceeds balance/i.test(m)) return new FolioError("INSUFFICIENT_FUNDS", "This Folio key does not have enough QOR for this transaction; top it up and try again.", undefined, { cause: e });
  if (classifyEvmWindowRejection(e)) return new FolioError("EVM_WINDOW", `QoreChain refused the ${what}: the Folio key's EVM window is missing or used up.`, { rejection: classifyEvmWindowRejection(e) }, { cause: e });
  if (/execution reverted/i.test(m)) return new FolioError("CONTRACT_REFUSED", "FolioMarket refused it without giving a reason.", undefined, { cause: e });
  return new FolioError("NETWORK", explain(e), undefined, { cause: e });
}

/** Read a FolioMarket view. */
export async function readMarket<T = unknown>(cfg: Pick<FolioConfig, "evmChainId" | "evmRpc" | "explorer" | "market">, functionName: string, args: readonly unknown[] = []): Promise<T> {
  const address = requireMarket(cfg);
  try {
    return (await publicClient(cfg).readContract({ address, abi: FOLIO_MARKET.abi as Abi, functionName, args } as never)) as T;
  } catch (e) {
    throw refusal(e, `read ${functionName}`);
  }
}

/**
 * Send a FolioMarket call from a Folio key: simulate (a refusal is decoded
 * and costs nothing) -> estimate gas (+30%) -> check the balance -> ensure the
 * scoped window -> send -> wait for the receipt. On a revert the contract's
 * custom error is decoded into a `CONTRACT_REFUSED` sentence.
 */
export async function sendMarketTx(cfg: WindowCfg, key: FolioKey, functionName: string, args: readonly unknown[], value = 0n): Promise<MarketTxResult> {
  const address = requireMarket(cfg);
  const pc = publicClient(cfg);
  const account = privateKeyToAccount(key.account.privateKey as Hex);
  const call = { address, abi: FOLIO_MARKET.abi as Abi, functionName, args, value };

  try {
    await pc.simulateContract({ account, ...call } as never);
  } catch (e) {
    throw refusal(e, functionName);
  }
  let gas: bigint;
  try {
    gas = ((await pc.estimateContractGas({ account, ...call } as never)) * 13n) / 10n;
  } catch (e) {
    throw refusal(e, functionName);
  }
  const fees = await pc.estimateFeesPerGas();
  const txCost = evmWindowCost({ value, gas, maxFeePerGas: fees.maxFeePerGas });
  const have = await balance(cfg, key.address);
  if (have < txCost) {
    throw new FolioError("INSUFFICIENT_FUNDS", `This Folio key has ${formatQor(have)} but the transaction may cost up to ${formatQor(txCost)}; top it up and try again.`, { have, need: txCost });
  }
  const wallet = createWalletClient({ account, chain: folioChain(cfg), transport: http(cfg.evmRpc, { retryCount: 2, timeout: 20_000 }) });

  return withAccountLock(key.address, async () => {
    let force = false;
    for (let attempt = 1; ; attempt++) {
      let hash: Hex | undefined;
      try {
        await ensureMarketWindowUnlocked(cfg, key, txCost, force);
        hash = await wallet.writeContract({ ...call, gas, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas } as never);
        let receipt;
        try {
          receipt = await pc.waitForTransactionReceipt({ hash, timeout: 90_000, pollingInterval: 1_000 });
        } catch (e) {
          throw new FolioError("TX_PENDING", `The ${functionName} transaction ${hash} was sent but is not confirmed yet; check it before trying again.`, { hash }, { cause: e });
        }
        if (receipt.status !== "success") {
          const why = await pc.simulateContract({ account, ...call, blockNumber: receipt.blockNumber - 1n } as never).then(
            () => undefined,
            (e: unknown) => refusal(e, functionName),
          );
          throw why ?? new FolioError("CONTRACT_REFUSED", `FolioMarket reverted the ${functionName} transaction ${hash}.`, { hash });
        }
        return { hash, blockNumber: receipt.blockNumber, gasUsed: receipt.gasUsed, logs: receipt.logs as Log[] };
      } catch (e) {
        if (isFolioError(e) && e.code !== "NETWORK") {
          if (e.code === "EVM_WINDOW" && attempt < 3 && !hash) {
            force = true;
            continue;
          }
          throw e;
        }
        const m = `${(e as { shortMessage?: string })?.shortMessage ?? ""} ${(e as Error)?.message ?? ""}`;
        if (attempt < 3 && !hash && classifyEvmWindowRejection(e)) {
          force = true;
          await sleep(1000 * attempt);
          continue;
        }
        if (attempt < 3 && !hash && /nonce too low|nonce has already been used|replacement transaction underpriced|invalid nonce/i.test(m)) {
          await sleep(1500 * attempt);
          continue;
        }
        throw refusal(e, functionName);
      }
    }
  });
}

/** Wei a transaction of `gas` may cost at `maxFeePerGas`, as uqor (rounded up), for display. */
export const maxFeeUqor = (gas: bigint, maxFeePerGas: bigint): bigint => (gas * maxFeePerGas + WEI_PER_UQOR - 1n) / WEI_PER_UQOR;
