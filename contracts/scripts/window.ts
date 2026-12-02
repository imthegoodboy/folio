/**
 * window.ts - show or open the deployer's EVM authorisation window.
 *
 *   pnpm window status     the deployer, its ML-DSA-87 key and its window
 *   pnpm window open       open an unscoped window for a deployment
 *
 * On QoreChain every EVM transaction, a contract creation included, needs a
 * live window opened by a hybrid-signed (secp256k1 + ML-DSA-87) native
 * message from the same account. `pnpm deploy:testnet` opens one by itself;
 * this script is for checking and for manual runs. The deployer comes from
 * FOLIO_DEPLOYER_MNEMONIC in the repository's .env.
 */
import { fetchPqcStatus, isRegisteredPqcKey } from "@qorechain/sdk";

import { NETWORK, ensureDeployWindow, loadDeployer, publicClient, windowStatus } from "./qorechain.ts";

async function status(): Promise<void> {
  const acc = await loadDeployer();
  console.log(`account:  ${acc.evm}  (${acc.cosmos})`);
  const pqc = await fetchPqcStatus({ rest: NETWORK.rest, address: acc.cosmos });
  const mine = pqc.registered ? isRegisteredPqcKey(pqc, acc.pqc.publicKey) : false;
  console.log(`PQC key:  ${pqc.registered ? (mine === false ? "registered, but NOT this key" : "registered") : "not registered"}`);
  const w = await windowStatus(acc);
  if (!w.found) {
    console.log("window:   none");
    return;
  }
  const scope = w.nativeOnly ? "native transfers only" : w.allowedTargets.length ? `targets ${w.allowedTargets.join(", ")}` : "unscoped";
  console.log(
    `window:   ${w.live ? "live" : "not usable"}, ${scope}; ${w.remainingBlocks} blocks, ${w.remainingTxs} txs, ${w.remainingValue} uqor left`,
  );
}

async function open(): Promise<void> {
  const acc = await loadDeployer();
  const fees = await publicClient.estimateFeesPerGas();
  const blocks = BigInt(process.env.QORE_WINDOW_BLOCKS ?? "600");
  const maxTxs = BigInt(process.env.QORE_WINDOW_TXS ?? "3");
  const r = await ensureDeployWindow(acc, { gas: 6_000_000n, maxFeePerGas: fees.maxFeePerGas }, { blocks, maxTxs });
  console.log(r.opened ? `opened in native tx ${r.nativeTx}` : "an unscoped window is already open");
  console.log(`window: ${r.window.remainingBlocks} blocks, ${r.window.remainingTxs} txs, ${r.window.remainingValue} uqor left`);
}

const commands: Record<string, () => Promise<void>> = { status, open };
const cmd = process.argv[2] ?? "status";
const run = commands[cmd];
if (!run) {
  console.error(`Unknown command "${cmd}". Use: status | open`);
  process.exit(1);
}
run().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
