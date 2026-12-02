/**
 * spike.ts - prove the QoreSeal path on the live testnet before building on it:
 * a fresh account registers its ML-DSA-87 key and its ML-KEM-1024 key, signs a
 * recipient card, a sender resolves it from the chain and seals a file key with
 * aad, the recipient opens it, and a file goes through sealBatch in chunks.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { StargateClient } from "@cosmjs/stargate";
import { sha3_256 } from "@noble/hashes/sha3";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  deriveUnifiedAccount,
  fetchPqcStatus,
  generateMnemonic,
  msg,
  signProofOfPossession,
  type UnifiedAccount,
} from "@qorechain/sdk";
import {
  buildRegisterKemKeyMessage,
  decodeEpochKey,
  deriveSealKeys,
  encodeEpochKey,
  open,
  openBatch,
  seal,
  sealBatch,
  signRecipientCard,
  toHex,
} from "@qorechain/qoreseal";
import { fetchKemKey, resolveRecipient } from "@qorechain/qoreseal/network";
import { classicalKeyFromPrivate } from "@qorechain/qoresign";

const NET = { chainId: "qorechain-diana", rest: "https://api-testnet.qore.host", rpc: "https://rpc-testnet.qore.host" };
const env = Object.fromEntries(
  readFileSync(resolve(import.meta.dirname, "..", ".env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"(.*)"$/, "$1")]),
);

async function broadcast(acc: UnifiedAccount, messages: any[], mode: "hybrid" | "classical", memo = "") {
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: NET.rest });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const a = (await (await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json()) as any;
    const base = a.account?.base_account ?? a.account;
    const gas = mode === "classical" ? 900_000 : 600_000;
    const res: any = await signer.signAndBroadcast(transport as any, {
      chainId: NET.chainId,
      accountNumber: BigInt(base.account_number),
      sequence: BigInt(base.sequence),
      memo,
      messages,
      fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * 0.12)) }], gas: String(gas) },
    });
    if (res.code !== 0) throw new Error(`refused code ${res.code}: ${res.rawLog}`);
    return res.transactionHash as string;
  } finally {
    transport.disconnect();
  }
}

async function main() {
  const funder = await deriveUnifiedAccount(env.FOLIO_E2E_BUYER_MNEMONIC, 0);
  const mnemonic = generateMnemonic();
  const inbox = await deriveUnifiedAccount(mnemonic, 0);
  console.log(`inbox ${inbox.cosmos}`);

  // 1. fund the inbox (hybrid MsgSend with a memo, as QoreX would send it)
  const fundTx = await broadcast(funder, [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: funder.cosmos, toAddress: inbox.cosmos, amount: [{ denom: "uqor", amount: "2000000" }] } }], "hybrid", `folio:v1:link:${inbox.evm}`);
  console.log(`1 funded + memo: ${fundTx}`);
  await new Promise((r) => setTimeout(r, 6000));

  // 2. register the inbox's ML-DSA-87 key
  const pop = signProofOfPossession({ chainId: NET.chainId, account: inbox.cosmos, keypair: inbox.pqc });
  const regTx = await broadcast(inbox, [buildRegisterPqcKeyMsg(inbox.cosmos, { pqcKeypair: inbox.pqc, proofOfPossession: pop })], "classical", "register ML-DSA-87 key");
  console.log(`2 ML-DSA-87 registered: ${regTx}`);
  for (let i = 0; i < 20 && !(await fetchPqcStatus({ rest: NET.rest, address: inbox.cosmos })).registered; i++) await new Promise((r) => setTimeout(r, 1500));

  // 3. register the inbox's ML-KEM-1024 key (hybrid-signed)
  const keys = deriveSealKeys({ mnemonic, index: 0 });
  void buildRegisterKemKeyMessage; // pre-encoded Any; the SDK signer wants the typed object below
  const kemMsg = msg.pqc.registerKemKey({ sender: inbox.cosmos, algorithmId: 2, publicKey: keys.mlkemPublicKey });
  const kemTx = await broadcast(inbox, [kemMsg], "hybrid");
  console.log(`3 ML-KEM-1024 registered: ${kemTx}`);
  let kem = await fetchKemKey({ rest: NET.rest, address: inbox.cosmos });
  for (let i = 0; i < 20 && !kem.registered; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    kem = await fetchKemKey({ rest: NET.rest, address: inbox.cosmos });
  }
  console.log(`  registry: registered=${kem.registered} alg=${kem.algorithmName} height=${kem.registeredHeight} match=${kem.publicKey && toHex(kem.publicKey) === toHex(keys.mlkemPublicKey)}`);

  // 4. recipient card signed with the inbox's hybrid keys, resolved from chain by a sender
  const classicalKey = classicalKeyFromPrivate(Uint8Array.from(Buffer.from(inbox.privateKey.slice(2), "hex")), "eth_secp256k1");
  const card = signRecipientCard({ chainId: NET.chainId, address: inbox.cosmos, keys, classicalKey, pqKey: { secretKey: inbox.pqc.secretKey } });
  const recipient = await resolveRecipient({ rest: NET.rest, chainId: NET.chainId, address: inbox.cosmos, card });
  console.log(`4 card verified against chain keys: x25519=${toHex(recipient.x25519PublicKey!).slice(0, 16)}…`);

  // 5. seal a file key with aad, open it
  const fileKey = { epoch: 1n, key: new Uint8Array(randomBytes(32)) };
  const aad = new TextEncoder().encode("folio:v1:license:purchase-0x01:listing-0x02:v1");
  const env1 = seal({ chainId: NET.chainId, purpose: "folio-license", recipients: [recipient], plaintext: encodeEpochKey(fileKey), aad });
  const back = decodeEpochKey(open({ chainId: NET.chainId, purpose: "folio-license", envelope: env1, keys, aad }));
  console.log(`5 sealed key ${env1.length} bytes, opened ok=${toHex(back.key) === toHex(fileKey.key)}`);
  let wrongAad = "opened (BAD)";
  try {
    open({ chainId: NET.chainId, purpose: "folio-license", envelope: env1, keys, aad: new TextEncoder().encode("other") });
  } catch (e: any) {
    wrongAad = `refused (${e.code})`;
  }
  console.log(`  other aad: ${wrongAad}`);

  // 6. a 5 MiB file in 1 MiB chunks through sealBatch
  const file = new Uint8Array(randomBytes(5 * 1024 * 1024 + 12345));
  const CHUNK = 1024 * 1024;
  const t0 = Date.now();
  const blobs = [];
  for (let i = 0, n = 0; i < file.length; i += CHUNK, n++) blobs.push(sealBatch({ epochKey: fileKey, context: "folio:file:0x02:v1", batchIndex: n, data: file.subarray(i, i + CHUNK) }));
  const t1 = Date.now();
  const parts = blobs.map((b) => openBatch({ blob: b.blob, keys: [fileKey] }).data);
  const joined = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let o = 0;
  for (const p of parts) (joined.set(p, o), (o += p.length));
  console.log(`6 ${blobs.length} chunks sealed in ${t1 - t0} ms, opened in ${Date.now() - t1} ms, equal=${toHex(sha3_256(joined)) === toHex(sha3_256(file))}`);
  console.log(`  chunk 0 ciphertext commitment ${toHex(blobs[0].ciphertextCommitment).slice(0, 16)}…, batch index check on open: ${openBatch({ blob: blobs[2].blob, keys: [fileKey] }).batchIndex}`);
}

main().catch((e) => {
  console.error("spike failed:", e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
