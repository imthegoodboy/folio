/**
 * accounts.ts - create Folio's testnet accounts and fund them.
 *
 * Mnemonics are generated once and kept in ../.env (git-ignored). Nothing
 * secret is ever printed: only addresses and balances.
 *
 *   pnpm --filter @folio/scripts accounts            show the accounts
 *   pnpm --filter @folio/scripts accounts fund       top up from FUNDER_ENV (a .env with RELAYER_MNEMONIC)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, buildRegisterPqcKeyMsg, deriveUnifiedAccount, fetchPqcStatus, generateMnemonic, signProofOfPossession, type UnifiedAccount } from "@qorechain/sdk";

const NET = { chainId: "qorechain-diana", rest: "https://api-testnet.qore.host", rpc: "https://rpc-testnet.qore.host" };
const ENV_FILE = resolve(import.meta.dirname, "..", ".env");

/** Account name -> how many QOR it should hold after `fund`. */
const ACCOUNTS: Record<string, number> = {
  FOLIO_DEPLOYER_MNEMONIC: 200,
  FOLIO_BOT_MNEMONIC: 100,
  FOLIO_DEMO_SELLER_MNEMONIC: 100,
  FOLIO_E2E_SELLER_MNEMONIC: 200,
  FOLIO_E2E_BUYER_MNEMONIC: 300,
};

function readEnv(file: string): Record<string, string> {
  if (!existsSync(file)) return {};
  return Object.fromEntries(
    readFileSync(file, "utf8")
      .split(/\r?\n/)
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim().replace(/^"(.*)"$/, "$1")]),
  );
}

function ensureMnemonics(): Record<string, string> {
  const env = readEnv(ENV_FILE);
  let changed = false;
  for (const name of Object.keys(ACCOUNTS)) {
    if (!env[name]) {
      env[name] = generateMnemonic();
      changed = true;
    }
  }
  if (changed) {
    const lines = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8").split(/\r?\n/).filter((l) => l && !Object.keys(ACCOUNTS).some((k) => l.startsWith(`${k}=`))) : [];
    for (const name of Object.keys(ACCOUNTS)) lines.push(`${name}="${env[name]}"`);
    writeFileSync(ENV_FILE, `${lines.join("\n")}\n`, { mode: 0o600 });
  }
  return env;
}

async function balance(address: string): Promise<bigint> {
  const r = await fetch(`${NET.rest}/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=uqor`);
  if (!r.ok) return 0n;
  const j = (await r.json()) as { balance?: { amount?: string } };
  return BigInt(j.balance?.amount ?? "0");
}

const qor = (u: bigint) => `${(Number(u) / 1e6).toFixed(3)} QOR`;

/** Register the account's ML-DSA-87 key once (the chain refuses classical-only txs otherwise). */
async function ensurePqc(acc: UnifiedAccount): Promise<string> {
  const status = await fetchPqcStatus({ rest: NET.rest, address: acc.cosmos });
  if (status.registered) return "ML-DSA-87 registered";
  const signer = new EthNativeSigner(acc, { signMode: "classical", rest: NET.rest });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const accRes = (await (await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json()) as any;
    const a = accRes.account?.base_account ?? accRes.account;
    const pop = signProofOfPossession({ chainId: NET.chainId, account: acc.cosmos, keypair: acc.pqc });
    const gas = 900_000;
    const res: any = await signer.signAndBroadcast(transport as any, {
      chainId: NET.chainId,
      accountNumber: BigInt(a.account_number),
      sequence: BigInt(a.sequence),
      memo: "register ML-DSA-87 key",
      messages: [buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: pop })],
      fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * 0.12)) }], gas: String(gas) },
    });
    if (res.code !== 0) throw new Error(`ML-DSA-87 registration refused: code ${res.code} ${res.rawLog ?? ""}`);
    return `ML-DSA-87 registered now (${res.transactionHash})`;
  } finally {
    transport.disconnect();
  }
}

async function send(from: UnifiedAccount, to: string, uqor: bigint) {
  const signer = new EthNativeSigner(from, { signMode: "hybrid", rest: NET.rest });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const accRes = (await (await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${from.cosmos}`)).json()) as any;
    const acc = accRes.account?.base_account ?? accRes.account;
    const gas = 500_000;
    const res: any = await signer.signAndBroadcast(transport as any, {
      chainId: NET.chainId,
      accountNumber: BigInt(acc.account_number),
      sequence: BigInt(acc.sequence),
      memo: "folio: testnet account funding",
      messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: from.cosmos, toAddress: to, amount: [{ denom: "uqor", amount: uqor.toString() }] } }],
      fee: { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * 0.12)) }], gas: String(gas) },
    });
    if (res.code !== 0) throw new Error(`send refused: code ${res.code} ${res.rawLog ?? ""}`);
    return res.transactionHash as string;
  } finally {
    transport.disconnect();
  }
}

async function main() {
  const env = ensureMnemonics();
  const accounts: Record<string, UnifiedAccount> = {};
  for (const name of Object.keys(ACCOUNTS)) accounts[name] = await deriveUnifiedAccount(env[name], 0);

  if (process.argv[2] === "fund") {
    // FUNDER_ENV: another .env holding RELAYER_MNEMONIC; otherwise the deployer funds the rest.
    const funderFile = process.env.FUNDER_ENV;
    const funderMnemonic = funderFile ? readEnv(funderFile).RELAYER_MNEMONIC : env.FOLIO_DEPLOYER_MNEMONIC;
    if (!funderMnemonic) throw new Error(`RELAYER_MNEMONIC not found in ${funderFile}`);
    const funder = await deriveUnifiedAccount(funderMnemonic, 0);
    console.log(`funder ${funder.cosmos}: ${qor(await balance(funder.cosmos))}`);
    for (const [name, target] of Object.entries(ACCOUNTS)) {
      const have = await balance(accounts[name].cosmos);
      const want = BigInt(Math.round(target * 1_000_000));
      if (have >= want) continue;
      const hash = await send(funder, accounts[name].cosmos, want - have);
      console.log(`  funded ${name.replace(/_MNEMONIC$/, "")} with ${qor(want - have)}: ${hash}`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }

  if (process.argv[2] === "register") {
    for (const [name, acc] of Object.entries(accounts)) console.log(`${name.replace(/_MNEMONIC$/, "").padEnd(20)} ${await ensurePqc(acc)}`);
  }

  for (const [name, acc] of Object.entries(accounts)) {
    console.log(`${name.replace(/_MNEMONIC$/, "").padEnd(20)} ${acc.cosmos}  ${acc.evm}  ${qor(await balance(acc.cosmos))}`);
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exitCode = 1;
});
