/**
 * What the deploy scripts share: the QoreChain testnet endpoints, the
 * deployer account (from the repository's .env, never printed), hybrid
 * native broadcasting and the EVM window a deployment needs.
 *
 * On QoreChain an account with a registered ML-DSA-87 key may send
 * secp256k1-signed EVM transactions only inside an EVM window it opened with a
 * hybrid-signed native message. A window narrowed with `allowedTargets`
 * refuses contract creation, so a deployment opens an unscoped one: few
 * transactions, a value cap sized to the deployment, about an hour of blocks.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { StargateClient } from "@cosmjs/stargate";
import { evmWindowCost, evmWindowStatus, type EvmWindow } from "@qorechain/evm";
import {
  EthNativeSigner,
  deriveUnifiedAccount,
  fetchPqcStatus,
  isRegisteredPqcKey,
  openEvmWindowMsg,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { createPublicClient, defineChain, http, type Hex } from "viem";

export const NETWORK = {
  nativeChainId: "qorechain-diana",
  evmChainId: 9800,
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evmRpc: "https://evm-testnet.qore.host",
  explorer: "https://explore.qore.network",
} as const;

export const qorechainDiana = defineChain({
  id: NETWORK.evmChainId,
  name: "QoreChain Diana Testnet",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [NETWORK.evmRpc] } },
  blockExplorers: { default: { name: "QoreChain Explorer", url: NETWORK.explorer } },
  testnet: true,
});

export const publicClient = createPublicClient({
  chain: qorechainDiana,
  transport: http(NETWORK.evmRpc, { retryCount: 3, timeout: 30_000 }),
});

export const addressUrl = (address: string) => `${NETWORK.explorer}/address/${address}`;

/** The repository's .env (two levels up from contracts/scripts). */
const ENV_FILE = fileURLToPath(new URL("../../.env", import.meta.url));

/**
 * The deployer from FOLIO_DEPLOYER_MNEMONIC (BIP-39, account 0). The mnemonic
 * and the private key never leave this process and are never logged.
 */
export async function loadDeployer(): Promise<UnifiedAccount> {
  if (!process.env.FOLIO_DEPLOYER_MNEMONIC) {
    if (!existsSync(ENV_FILE)) throw new Error("No .env at the repository root and FOLIO_DEPLOYER_MNEMONIC is not set");
    process.loadEnvFile(ENV_FILE);
  }
  const mnemonic = process.env.FOLIO_DEPLOYER_MNEMONIC?.trim();
  if (!mnemonic) throw new Error("FOLIO_DEPLOYER_MNEMONIC is not set in .env");
  try {
    return await deriveUnifiedAccount(mnemonic, 0);
  } catch {
    // Never echo the underlying message: it could quote the phrase.
    throw new Error("FOLIO_DEPLOYER_MNEMONIC is not a valid BIP-39 mnemonic");
  }
}

export function privateKeyOf(acc: UnifiedAccount): Hex {
  const k = acc.privateKey as string;
  return (k.startsWith("0x") ? k : `0x${k}`) as Hex;
}

/** Throws unless the account's registered PQC key is its own ML-DSA-87 key. */
export async function requireRegisteredKey(acc: UnifiedAccount): Promise<void> {
  const status = await fetchPqcStatus({ rest: NETWORK.rest, address: acc.cosmos });
  if (!status.registered) throw new Error(`${acc.cosmos} has no registered ML-DSA-87 key`);
  if (isRegisteredPqcKey(status, acc.pqc.publicKey) === false) {
    throw new Error(`${acc.cosmos} has a different PQC key registered than the one derived from the mnemonic`);
  }
}

async function accountSequence(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const res = await fetch(`${NETWORK.rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new Error(`${address} does not exist on chain yet: send it some QOR first`);
  if (!res.ok) throw new Error(`account query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { account?: Record<string, unknown> };
  const acc = (body.account?.base_account ?? body.account ?? {}) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

/** Native fee for a hybrid transaction: 500k gas at 0.2 uqor (the chain's minimum is 0.1). */
const NATIVE_FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "500000" };

/** Sign hybrid (secp256k1 + ML-DSA-87), broadcast, and fail on a non-zero code. */
export async function broadcastHybrid(
  acc: UnifiedAccount,
  messages: Parameters<EthNativeSigner["sign"]>[0]["messages"],
): Promise<{ txHash: string; height: number }> {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: "hybrid", rest: NETWORK.rest });
  const transport = await StargateClient.connect(NETWORK.rpc);
  try {
    const res = await signer.signAndBroadcast(transport, {
      chainId: NETWORK.nativeChainId,
      accountNumber,
      sequence,
      fee: NATIVE_FEE,
      messages,
    });
    const r = res as unknown as { transactionHash: string; code: number; height: number; rawLog?: string };
    if (r.code !== 0) throw new Error(`native transaction ${r.transactionHash} failed with code ${r.code}: ${r.rawLog ?? ""}`);
    return { txHash: r.transactionHash, height: r.height };
  } finally {
    transport.disconnect();
  }
}

export const windowStatus = (acc: UnifiedAccount): Promise<EvmWindow> =>
  evmWindowStatus({ rest: NETWORK.rest, address: acc.cosmos });

/** A window that admits contract creation and still covers `cost` uqor. */
function usableForDeploy(w: EvmWindow, cost: bigint): boolean {
  return (
    w.found &&
    w.live &&
    !w.nativeOnly &&
    w.allowedTargets.length === 0 &&
    w.remainingTxs >= 1n &&
    w.remainingBlocks >= 60n &&
    w.remainingValue >= cost
  );
}

/**
 * Make sure the account has an unscoped window covering one transaction of
 * `gas` at `maxFeePerGas`; open one (`maxTxs` transactions, `blocks` blocks)
 * otherwise and wait until the chain reports it.
 */
export async function ensureDeployWindow(
  acc: UnifiedAccount,
  tx: { gas: bigint; maxFeePerGas: bigint },
  opts: { maxTxs?: bigint; blocks?: bigint } = {},
): Promise<{ opened: boolean; nativeTx?: string; window: EvmWindow }> {
  const cost = evmWindowCost(tx);
  const before = await windowStatus(acc);
  if (usableForDeploy(before, cost)) return { opened: false, window: before };

  const maxTxs = opts.maxTxs ?? 2n;
  const blocks = opts.blocks ?? 600n;
  const msg = openEvmWindowMsg({ sender: acc.cosmos, blocks, maxTxs, maxValue: cost * maxTxs });
  const { txHash } = await broadcastHybrid(acc, [msg]);
  const until = Date.now() + 60_000;
  for (;;) {
    const w = await windowStatus(acc);
    if (usableForDeploy(w, cost) && (!before.found || w.openedHeight !== before.openedHeight)) {
      return { opened: true, nativeTx: txHash, window: w };
    }
    if (Date.now() > until) throw new Error(`the EVM window opened by ${txHash} is not live after 60 s`);
    await new Promise((r) => setTimeout(r, 1500));
  }
}
