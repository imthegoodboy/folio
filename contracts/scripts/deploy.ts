/**
 * deploy.ts - deploy FolioMarket to the QoreChain testnet (qorechain-diana).
 *
 *   pnpm deploy:testnet            (builds first)
 *
 * The deployer is FOLIO_DEPLOYER_MNEMONIC from the repository's .env (account
 * 0, ML-DSA-87 key already registered). The script opens an unscoped EVM
 * window with a hybrid-signed native message when the account has no usable
 * one, deploys with the constructor argument "qorechain-diana", checks that
 * the code on chain is the compiled runtime bytecode, then writes
 * deployments/qorechain-diana.json and core/src/generated/market.ts.
 *
 * It refuses to replace an existing deployment record unless
 * FOLIO_REDEPLOY=1 is set.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createWalletClient, encodeDeployData, formatEther, getAddress, http, keccak256 } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { DEPLOYMENT, readArtifact, writeGenerated, type Deployment } from "./generated.ts";
import {
  NETWORK,
  addressUrl,
  ensureDeployWindow,
  loadDeployer,
  privateKeyOf,
  publicClient,
  qorechainDiana,
  requireRegisteredKey,
} from "./qorechain.ts";

/** Used when the node cannot estimate the deployment (measured: about 4.3M). */
const FALLBACK_GAS = 6_000_000n;
/** The deployment window: unscoped (a scoped window refuses contract creation), so kept short. */
const DEPLOY_WINDOW = { maxTxs: 2n, blocks: 200n } as const;

if (existsSync(DEPLOYMENT) && process.env.FOLIO_REDEPLOY !== "1") {
  const prior = JSON.parse(readFileSync(DEPLOYMENT, "utf8")) as Deployment;
  throw new Error(`FolioMarket is already deployed at ${prior.address}; set FOLIO_REDEPLOY=1 to deploy a new one`);
}

const artifact = readArtifact();
const buildInfoPath = fileURLToPath(new URL(`../artifacts/build-info/${artifact.buildInfoId}.json`, import.meta.url));
const buildInfo = JSON.parse(readFileSync(buildInfoPath, "utf8")) as {
  solcVersion: string;
  solcLongVersion: string;
  input: { settings: { viaIR?: boolean; optimizer: { enabled: boolean; runs: number }; evmVersion: string } };
};

const acc = await loadDeployer();
const deployer = getAddress(acc.evm);
console.log(`deployer ${deployer} (${acc.cosmos})`);
await requireRegisteredKey(acc);

const chainId = await publicClient.getChainId();
if (chainId !== NETWORK.evmChainId) throw new Error(`EVM RPC answers chain id ${chainId}, expected ${NETWORK.evmChainId}`);
console.log(`balance  ${formatEther(await publicClient.getBalance({ address: deployer }))} QOR`);

const args = [NETWORK.nativeChainId] as const;
const data = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode, args });
let gas: bigint;
try {
  gas = ((await publicClient.estimateGas({ account: deployer, data })) * 12n) / 10n;
} catch (e) {
  console.log(`gas estimate failed (${(e as Error).message.split("\n")[0]}); using ${FALLBACK_GAS}`);
  gas = FALLBACK_GAS;
}
const fees = await publicClient.estimateFeesPerGas();
console.log(`gas limit ${gas}, max fee ${fees.maxFeePerGas} wei/gas`);

const win = await ensureDeployWindow(acc, { gas, maxFeePerGas: fees.maxFeePerGas }, DEPLOY_WINDOW);
console.log(
  win.opened
    ? `opened an unscoped EVM window in native tx ${win.nativeTx} (${win.window.remainingBlocks} blocks, ${win.window.remainingTxs} txs)`
    : `using the open EVM window (${win.window.remainingBlocks} blocks, ${win.window.remainingTxs} txs left)`,
);

const wallet = createWalletClient({
  account: privateKeyToAccount(privateKeyOf(acc)),
  chain: qorechainDiana,
  transport: http(NETWORK.evmRpc, { retryCount: 2, timeout: 30_000 }),
});
const txHash = await wallet.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode,
  args,
  gas,
  maxFeePerGas: fees.maxFeePerGas,
  maxPriorityFeePerGas: fees.maxPriorityFeePerGas,
});
console.log(`deploy tx ${txHash}`);
const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, timeout: 180_000 });
if (receipt.status !== "success" || !receipt.contractAddress) {
  throw new Error(`deployment ${txHash} failed in block ${receipt.blockNumber}`);
}
const address = getAddress(receipt.contractAddress);

const code = await publicClient.getCode({ address });
if (!code || code.toLowerCase() !== artifact.deployedBytecode.toLowerCase()) {
  throw new Error(`the code at ${address} is not the compiled FolioMarket runtime bytecode`);
}
const bound = await publicClient.readContract({ address, abi: artifact.abi, functionName: "nativeChainId" });
if (bound !== NETWORK.nativeChainId) throw new Error(`nativeChainId() is ${String(bound)}`);

const s = buildInfo.input.settings;
const deployment: Deployment = {
  contract: "FolioMarket",
  address,
  deployBlock: Number(receipt.blockNumber),
  txHash,
  deployer,
  chainId,
  nativeChainId: NETWORK.nativeChainId,
  deployedAt: new Date().toISOString(),
  gasUsed: Number(receipt.gasUsed),
  runtimeCodeHash: keccak256(code),
  compiler: {
    version: buildInfo.solcVersion,
    longVersion: buildInfo.solcLongVersion,
    settings: { viaIR: s.viaIR === true, optimizer: s.optimizer, evmVersion: s.evmVersion },
  },
};
mkdirSync(dirname(DEPLOYMENT), { recursive: true });
writeFileSync(DEPLOYMENT, JSON.stringify(deployment, null, 2) + "\n");
console.log(`wrote ${DEPLOYMENT}`);
console.log(`wrote ${writeGenerated(deployment, artifact)}`);
console.log(`FolioMarket ${address} (block ${receipt.blockNumber}, gas ${receipt.gasUsed}) ${addressUrl(address)}`);
