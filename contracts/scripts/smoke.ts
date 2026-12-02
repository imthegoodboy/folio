/**
 * smoke.ts - read-only checks of the deployed FolioMarket on qorechain-diana.
 *
 *   pnpm smoke
 *
 * Nothing is broadcast: every contract check is a view or an eth_call.
 *   1. the code at the address is the compiled runtime bytecode and references
 *      the precompile addresses 0x…0a01 (pqcVerify) and 0x…0a02 (pqcKeyStatus);
 *   2. the views answer (nativeChainId, listingCount, nonces, stats, ...) and
 *      refuse unknown ids (UnknownListing, UnknownPurchase);
 *   3. the live pqcKeyStatus precompile returns the deployer's ML-DSA-87 key,
 *      and the live pqcVerify precompile accepts a real signature over a
 *      FolioMarket intent and refuses a bit-flipped one;
 *   4. linkAccount, simulated, runs HybridTx and both precompiles on chain:
 *      the deployer (as an owner) signs a hybrid link transaction that is never
 *      broadcast; simulated from a registered account it passes, and with a
 *      flipped ML-DSA-87 signature it reverts InvalidPqcSignature.
 *
 * Step 4 needs the address (only the address) of an account with a
 * registered ML-DSA-87 key other than the deployer: FOLIO_SMOKE_KEY_ACCOUNT,
 * or by default the Purser deployer, which has one.
 */
import assert from "node:assert/strict";
import { pqSign } from "@qorechain/qoresign";
import {
  BaseError,
  ContractFunctionRevertedError,
  bytesToHex,
  getAddress,
  hexToBytes,
  parseAbi,
  type Abi,
  type Address,
  type Hex,
} from "viem";

import { signHybrid } from "../test/helpers/hybrid.ts";
import { intentSignBytes, intents, linkMemo } from "../test/helpers/intents.ts";
import { readArtifact, readDeployment } from "./generated.ts";
import { NETWORK, addressUrl, loadDeployer, publicClient } from "./qorechain.ts";

const PQC_VERIFY: Address = "0x0000000000000000000000000000000000000a01";
const PQC_KEY_STATUS: Address = "0x0000000000000000000000000000000000000a02";
const PQC_ABI = parseAbi([
  "function pqcVerify(bytes pubkey, bytes signature, bytes message) view returns (bool)",
  "function pqcKeyStatus(address account) view returns (bool registered, uint8 algorithmId, bytes pubkey)",
]);
const DEFAULT_KEY_ACCOUNT: Address = "0x0d0c9a4cb92705f4a5fc7ebaf840ec2df7c9fef2";

const dep = readDeployment();
const artifact = readArtifact();
const abi = artifact.abi as Abi;
const market = getAddress(dep.address);
const acc = await loadDeployer();
const deployer = getAddress(acc.evm);
const ok = (what: string) => console.log(`  ok  ${what}`);

const read = (functionName: string, args: readonly unknown[] = []) =>
  publicClient.readContract({ address: market, abi, functionName, args } as never) as Promise<unknown>;

/** Simulate a call; return the custom error name it reverts with, or null when it succeeds. */
async function simulate(from: Address, functionName: string, args: readonly unknown[]): Promise<string | null> {
  try {
    await publicClient.simulateContract({ address: market, abi, functionName, args, account: from } as never);
    return null;
  } catch (e) {
    return revertName(e);
  }
}

/** Read a view that must revert; return its custom error name (null if it answered). */
async function readError(functionName: string, args: readonly unknown[]): Promise<string | null> {
  try {
    await read(functionName, args);
    return null;
  } catch (e) {
    return revertName(e);
  }
}

function revertName(e: unknown): string {
  const revert = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return revert.data.errorName;
  throw e;
}

console.log(`FolioMarket ${market} on ${NETWORK.nativeChainId} (${addressUrl(market)})`);

// 1. code
const code = (await publicClient.getCode({ address: market }))?.toLowerCase();
assert.equal(code, artifact.deployedBytecode.toLowerCase(), "runtime code differs from the artifact");
ok(`runtime code = compiled FolioMarket (${(code!.length - 2) / 2} bytes)`);
// The precompile addresses are compile-time constants: the optimizer pushes them
// as PUSH2 0x0a01 / PUSH2 0x0a02, an unoptimized build as the full 20-byte value.
for (const [name, tail] of [
  ["pqcVerify", "0a01"],
  ["pqcKeyStatus", "0a02"],
] as const) {
  const full = `${"0".repeat(36)}${tail}`;
  const found = code!.includes(full) ? `the 20-byte address ${full}` : code!.includes(`61${tail}`) ? `PUSH2 0x${tail}` : null;
  assert.ok(found, `${name} (0x…${tail}) is not referenced by the code`);
  ok(`code references ${name} 0x…${tail} as ${found}`);
}
assert.equal(getAddress((await read("PQC_VERIFY")) as Address), getAddress(PQC_VERIFY));
assert.equal(getAddress((await read("PQC_KEY_STATUS")) as Address), getAddress(PQC_KEY_STATUS));

// 2. views
assert.equal(await read("nativeChainId"), NETWORK.nativeChainId);
assert.equal(await read("MESSAGE_DOMAIN"), "qorechain-msg-v1|");
ok(`nativeChainId() = ${NETWORK.nativeChainId}, MESSAGE_DOMAIN() = qorechain-msg-v1|`);
const [listings, purchases, volume, delivered] = (await read("stats")) as readonly bigint[];
console.log(`  ok  stats() = listings ${listings}, purchases ${purchases}, volumeWei ${volume}, delivered ${delivered}`);
console.log(
  `  ok  listingCount() = ${await read("listingCount")}, purchaseCount() = ${await read("purchaseCount")}, shareCount() = ${await read("shareCount")}`,
);
console.log(`  ok  nonces(deployer) = ${await read("nonces", [deployer])}`);
const info = (await read("accounts", [deployer])) as { owner: Address; linkedAt: bigint; active: boolean };
console.log(`  ok  accounts(deployer) = { owner ${info.owner}, linkedAt ${info.linkedAt}, active ${info.active} }`);
const nextListing = ((await read("listingCount")) as bigint) + 1n;
const nextPurchase = ((await read("purchaseCount")) as bigint) + 1n;
assert.equal(await readError("getListing", [nextListing]), "UnknownListing");
assert.equal(await readError("getVersion", [nextListing, 1]), "UnknownListing");
assert.equal(await readError("activePurchase", [nextListing, deployer]), "UnknownListing");
assert.equal(await readError("getPurchase", [nextPurchase]), "UnknownPurchase");
ok(`getListing/getVersion/activePurchase(${nextListing}) revert UnknownListing, getPurchase(${nextPurchase}) reverts UnknownPurchase`);

// 3. the live precompiles
const [registered, algorithmId, pubkey] = (await publicClient.readContract({
  address: PQC_KEY_STATUS,
  abi: PQC_ABI,
  functionName: "pqcKeyStatus",
  args: [deployer],
})) as readonly [boolean, number, Hex];
assert.equal(registered, true);
assert.equal(algorithmId, 1);
assert.equal(pubkey.toLowerCase(), bytesToHex(acc.pqc.publicKey));
ok("pqcKeyStatus(deployer) = registered ML-DSA-87 key, equal to the derived key");

const block = await publicClient.getBlock();
const data = intents.confirm({ market, sender: deployer, nonce: 0n, deadline: block.timestamp + 600n }, { purchaseId: 1n });
const message = intentSignBytes(NETWORK.nativeChainId, data);
const sig = pqSign(acc.pqc.secretKey, message);
const verify = (s: Uint8Array) =>
  publicClient.readContract({
    address: PQC_VERIFY,
    abi: PQC_ABI,
    functionName: "pqcVerify",
    args: [pubkey, bytesToHex(s), bytesToHex(message)],
  });
assert.equal(await verify(sig), true);
const flipped = Uint8Array.from(sig);
flipped[10] ^= 0x01;
assert.equal(await verify(flipped), false);
ok("pqcVerify accepts a real ML-DSA-87 signature over a FolioMarket intent and refuses a flipped one");

// 4. linkAccount, simulated
assert.equal(await simulate(deployer, "linkAccount", [deployer, "0x", "0x", "0x"]), "SelfLink");
const stranger = getAddress("0x00000000000000000000000000000000000f0110");
assert.equal(await simulate(deployer, "linkAccount", [stranger, "0xdeadbeef", "0x", "0x"]), "MalformedTx");
ok("linkAccount refuses a self link (SelfLink) and garbage bytes (MalformedTx) after reading the sender's key");

const keyAccount = getAddress(process.env.FOLIO_SMOKE_KEY_ACCOUNT ?? DEFAULT_KEY_ACCOUNT);
const [keyRegistered] = (await publicClient.readContract({
  address: PQC_KEY_STATUS,
  abi: PQC_ABI,
  functionName: "pqcKeyStatus",
  args: [keyAccount],
})) as readonly [boolean, number, Hex];
const linked = (await read("accounts", [keyAccount])) as { owner: Address };
if (!keyRegistered || keyAccount === deployer || linked.owner !== "0x0000000000000000000000000000000000000000") {
  console.log(`  --  skipped the full link simulation: ${keyAccount} has no registered key, is the deployer or is linked`);
} else {
  // Signed by the deployer as an owner, never broadcast.
  const s = signHybrid(acc, linkMemo(keyAccount, market), { to: acc.cosmos, amount: 1n });
  assert.equal(await simulate(keyAccount, "linkAccount", [deployer, s.proof.body, s.proof.authInfo, s.proof.classicalSig]), null);
  ok(`linkAccount(deployer, <hybrid tx>) simulated from ${keyAccount} passes: memo, sign bytes and ML-DSA-87 signature check out`);
  const body = hexToBytes(s.proof.body);
  const at = indexOf(body, s.pqcSignature);
  body[at + 20] ^= 0x01;
  assert.equal(
    await simulate(keyAccount, "linkAccount", [deployer, bytesToHex(body), s.proof.authInfo, s.proof.classicalSig]),
    "InvalidPqcSignature",
  );
  ok("the same transaction with one ML-DSA-87 signature bit flipped reverts InvalidPqcSignature");
}
console.log("smoke check passed");

function indexOf(haystack: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer;
    return i;
  }
  throw new Error("signature not found in the body");
}
