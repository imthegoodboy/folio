/**
 * The native lane for a Folio key (browser and Node): balances, hybrid
 * (secp256k1 + ML-DSA-87) broadcasts with a per-account sequence lock, the
 * one-time ML-DSA-87 registration (classical), the ML-KEM-1024 registration,
 * and transaction lookups.
 *
 * The account's native sequence is also its EVM nonce, so native broadcasts
 * and EVM sends of one account share one lock (see `withAccountLock`).
 */
import type { EncodeObject } from "@cosmjs/proto-signing";
import { StargateClient } from "@cosmjs/stargate";
import { describeKemRegistryError } from "@qorechain/qoreseal";
import { fetchKemKey } from "@qorechain/qoreseal/network";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  isRegisteredPqcKey,
  msg,
  pqcStatusPublicKey,
  signProofOfPossession,
} from "@qorechain/sdk";
import { toQor } from "./address.ts";
import { GAS_PRICE_UQOR, type FolioConfig } from "./config.ts";
import { FolioError, isFolioError } from "./errors.ts";
import type { FolioKey } from "./folioKey.ts";
import { equalBytes, fromBase64, lowerHex, type Hex } from "./hex.ts";
import { getJson } from "./rest.ts";

type NetCfg = Pick<FolioConfig, "rest" | "rpc" | "chainId">;
type KeyLike = Pick<FolioKey, "account">;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface BroadcastResult {
  /** Upper-case hex, as explorers print it. */
  txHash: string;
  code: number;
  height?: number;
  rawLog?: string;
  gasUsed?: bigint;
}

export interface BroadcastOptions {
  memo?: string;
  /** `hybrid` (default) for everything except the one-time ML-DSA-87 registration. */
  mode?: "hybrid" | "classical";
  /** Gas limit. Defaults: 500,000 hybrid, 900,000 classical. The fee is gas x 0.12 uqor. */
  gas?: number;
}

/** Gas limits that worked on the testnet (scripts/spike.ts and Purser). */
export const GAS = { hybrid: 500_000, classical: 900_000, registerKem: 600_000 } as const;

// ───────────────────────────── account lock ─────────────────────────────

const locks = new Map<string, Promise<unknown>>();

/**
 * Run `fn` while holding the account's lock: one signer at a time per
 * account inside this process, so native sequences and EVM nonces never
 * collide. Not re-entrant: do not call `broadcast` from inside `fn` (use the
 * `unlocked` variants).
 */
export async function withAccountLock<T>(address: string, fn: () => Promise<T>): Promise<T> {
  const id = toQor(address);
  const prev = locks.get(id) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((r) => (release = r));
  const chained = prev.then(() => next);
  locks.set(id, chained);
  try {
    await prev.catch(() => undefined);
    return await fn();
  } finally {
    release();
    if (locks.get(id) === chained) locks.delete(id);
  }
}

// ───────────────────────────── reads ─────────────────────────────

/** Account number and sequence. Throws `INSUFFICIENT_FUNDS` when the account does not exist on chain yet. */
export async function accountSequence(cfg: Pick<FolioConfig, "rest">, address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const qor = toQor(address);
  const body = await getJson<{ account?: Record<string, unknown> }>(`${cfg.rest}/cosmos/auth/v1beta1/accounts/${qor}`);
  if (!body?.account) throw new FolioError("INSUFFICIENT_FUNDS", `${qor} does not exist on QoreChain yet: send it some QOR first.`, { address: qor });
  const acc = ((body.account as { base_account?: Record<string, string> }).base_account ?? body.account) as Record<string, string>;
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}

/** Spendable balance in uqor. */
export async function balance(cfg: Pick<FolioConfig, "rest">, address: string): Promise<bigint> {
  const b = await getJson<{ balance?: { amount?: string } }>(`${cfg.rest}/cosmos/bank/v1beta1/balances/${toQor(address)}/by_denom?denom=uqor`);
  return BigInt(b?.balance?.amount ?? "0");
}

/**
 * Wait until an address holds at least `minUqor` (for example after the
 * owner's QoreX top-up, before the new Folio key registers its keys).
 * Returns the balance; throws `TX_PENDING` after `timeoutMs`.
 */
export async function waitForBalance(cfg: Pick<FolioConfig, "rest">, address: string, minUqor: bigint, timeoutMs = 60_000): Promise<bigint> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const have = await balance(cfg, address).catch((e) => {
      if (isFolioError(e, "NETWORK") && Date.now() < until) return -1n;
      throw e;
    });
    if (have >= minUqor) return have;
    if (Date.now() > until) throw new FolioError("TX_PENDING", `${toQor(address)} has not received the expected QOR yet; check again in a moment.`, { address: toQor(address), have });
    await sleep(1500);
  }
}

export interface PqcKeyState {
  registered: boolean;
  /** The registered ML-DSA-87 public key, when the chain returns it. */
  publicKey?: Uint8Array;
  algorithmId?: number;
  possessionProven?: boolean;
}

/** The ML-DSA-87 key registered for an address. */
export async function pqcStatus(cfg: Pick<FolioConfig, "rest">, address: string): Promise<PqcKeyState> {
  try {
    const s = await fetchPqcStatus({ rest: cfg.rest, address: toQor(address) });
    return { registered: s.registered, publicKey: pqcStatusPublicKey(s), algorithmId: s.algorithmId, possessionProven: s.possessionProven };
  } catch (e) {
    throw new FolioError("NETWORK", "QoreChain did not say whether this account has an ML-DSA-87 key; try again in a moment.", { address }, { cause: e });
  }
}

export interface KemKeyState {
  registered: boolean;
  publicKey?: Uint8Array;
  algorithmName?: string;
  registeredHeight?: bigint;
  /** When `expected` was given: whether the registered key is that key. */
  matches?: boolean;
}

/** The ML-KEM-1024 key an address published (`/qorechain/pqc/v1/kem/{address}`). */
export async function kemStatus(cfg: Pick<FolioConfig, "rest">, address: string, expected?: Uint8Array): Promise<KemKeyState> {
  let k;
  try {
    k = await fetchKemKey({ rest: cfg.rest, address: toQor(address) });
  } catch (e) {
    throw new FolioError("NETWORK", "QoreChain's key registry did not answer; try again in a moment.", { address }, { cause: e });
  }
  return {
    registered: k.registered,
    publicKey: k.publicKey,
    algorithmName: k.algorithmName,
    registeredHeight: k.registeredHeight,
    matches: expected && k.publicKey ? equalBytes(k.publicKey, expected) : expected ? false : undefined,
  };
}

// ───────────────────────────── broadcast ─────────────────────────────

/** A sentence for a refused native transaction. */
export function refusalSentence(code: number, codespace: string | undefined, rawLog: string | undefined): string {
  const log = rawLog ?? "";
  if (codespace === "pqc") {
    const kem = describeKemRegistryError(codespace, code);
    if (kem) return `QoreChain refused it: ${kem}`;
  }
  if (/insufficient funds|insufficient balance|spendable balance/i.test(log) || (codespace === "sdk" && code === 5)) return "The account does not have enough QOR for this transaction and its fee.";
  if (/out of gas/i.test(log) || (codespace === "sdk" && code === 11)) return "The transaction ran out of gas.";
  if (/insufficient fee/i.test(log) || (codespace === "sdk" && code === 13)) return "The fee was below the chain's minimum.";
  if (/sequence mismatch|incorrect account sequence/i.test(log) || (codespace === "sdk" && code === 32)) return "Another transaction from this account was recorded first; try again.";
  if (/pqc|hybrid|dilithium|ml-dsa/i.test(log)) return `QoreChain refused the post-quantum signature: ${log.split("\n")[0].slice(0, 200)}`;
  return `QoreChain refused the transaction (code ${code}${codespace ? `, ${codespace}` : ""})${log ? `: ${log.split("\n")[0].slice(0, 200)}` : "."}`;
}

/**
 * Sort a broadcast failure: "submitted but not found yet" is `TX_PENDING`
 * (it may still land: check before retrying), a CheckTx/DeliverTx refusal is
 * `TX_REFUSED`, anything else is `NETWORK`.
 */
function classify(e: unknown): FolioError {
  if (isFolioError(e)) return e;
  const m = String((e as Error)?.message ?? e);
  const txHash = ((e as { txId?: string })?.txId ?? m.match(/\b([0-9A-F]{64})\b/)?.[1]) as string | undefined;
  if (/was submitted but was not yet found|not yet found on the chain|timed? ?out waiting/i.test(m)) {
    return new FolioError("TX_PENDING", `The transaction was sent${txHash ? ` (${txHash})` : ""} but is not confirmed yet; check it before trying again.`, { txHash }, { cause: e });
  }
  if (/insufficient funds|insufficient balance/i.test(m)) return new FolioError("INSUFFICIENT_FUNDS", "The account does not have enough QOR for this transaction and its fee.", { txHash }, { cause: e });
  if (/code[:= ]+\d+|codespace|broadcasting transaction failed|failed to execute message|insufficient fee|unauthorized|out of gas|signature verification failed/i.test(m)) {
    const code = Number(m.match(/code[:= ]+(\d+)/i)?.[1] ?? NaN);
    const codespace = m.match(/codespace[:= ]+([a-z_]+)/i)?.[1];
    return new FolioError("TX_REFUSED", refusalSentence(Number.isNaN(code) ? 0 : code, codespace, m), { code: Number.isNaN(code) ? undefined : code, codespace, txHash, rawLog: m }, { cause: e });
  }
  return new FolioError("NETWORK", "Cannot reach QoreChain to send the transaction; check the connection and try again.", undefined, { cause: e });
}

/** Broadcast without taking the account lock. Only for callers that already hold it. */
export async function broadcastUnlocked(cfg: NetCfg, key: KeyLike, messages: readonly EncodeObject[], opts: BroadcastOptions = {}): Promise<BroadcastResult> {
  const mode = opts.mode ?? "hybrid";
  const signer = new EthNativeSigner(key.account, { signMode: mode, rest: cfg.rest });
  let transport: StargateClient;
  try {
    transport = await StargateClient.connect(cfg.rpc);
  } catch (e) {
    throw new FolioError("NETWORK", "Cannot reach QoreChain's RPC; check the connection and try again.", undefined, { cause: e });
  }
  try {
    for (let attempt = 0; ; attempt++) {
      const { accountNumber, sequence } = await accountSequence(cfg, key.account.cosmos);
      const gas = opts.gas ?? (mode === "classical" ? GAS.classical : GAS.hybrid);
      const fee = { amount: [{ denom: "uqor", amount: String(Math.ceil(gas * GAS_PRICE_UQOR)) }], gas: String(gas) };
      try {
        const res = await signer.signAndBroadcast(transport, { chainId: cfg.chainId, accountNumber, sequence, memo: opts.memo ?? "", messages, fee });
        const out: BroadcastResult = { txHash: res.transactionHash.toUpperCase(), code: res.code, height: res.height, rawLog: res.rawLog, gasUsed: res.gasUsed };
        if (res.code !== 0) {
          const codespace = (res as { codespace?: string }).codespace;
          throw new FolioError("TX_REFUSED", refusalSentence(res.code, codespace, res.rawLog), { ...out, codespace });
        }
        return out;
      } catch (e) {
        const m = String((e as Error)?.message ?? e);
        // Another signer used the sequence (or the REST view lags one block): read it again.
        if (attempt < 3 && /account sequence mismatch|incorrect account sequence/i.test(m)) {
          await sleep(1500 * (attempt + 1));
          continue;
        }
        throw classify(e);
      }
    }
  } finally {
    transport.disconnect();
  }
}

/** Sign (hybrid by default) and broadcast, waiting for inclusion. Throws `TX_REFUSED`, `TX_PENDING`, `INSUFFICIENT_FUNDS` or `NETWORK`. */
export async function broadcast(cfg: NetCfg, key: KeyLike, messages: readonly EncodeObject[], opts: BroadcastOptions = {}): Promise<BroadcastResult> {
  return withAccountLock(key.account.cosmos, () => broadcastUnlocked(cfg, key, messages, opts));
}

/** A bank `MsgSend` in uqor. */
export function sendMsg(from: string, to: string, uqor: bigint): EncodeObject {
  return {
    typeUrl: "/cosmos.bank.v1beta1.MsgSend",
    value: { fromAddress: toQor(from), toAddress: toQor(to), amount: [{ denom: "uqor", amount: uqor.toString() }] },
  };
}

/** Send QOR (hybrid-signed) from a Folio key, with an optional memo (at most 256 bytes). */
export async function sendQor(cfg: NetCfg, key: KeyLike, to: string, uqor: bigint, memo?: string): Promise<BroadcastResult> {
  if (uqor <= 0n) throw new FolioError("INVALID_ARGUMENT", "The amount must be more than 0.");
  if (memo && new TextEncoder().encode(memo).length > 256) throw new FolioError("INVALID_ARGUMENT", "The memo is longer than 256 bytes.");
  return broadcast(cfg, key, [sendMsg(key.account.cosmos, to, uqor)], { memo });
}

// ───────────────────────────── key registration ─────────────────────────────

export interface RegistrationResult {
  status: "registered" | "already";
  txHash?: string;
}

/** Register the Folio key's ML-DSA-87 key (once; the only classical transaction). Idempotent. */
export async function registerPqcKey(cfg: NetCfg, key: KeyLike): Promise<RegistrationResult> {
  const address = key.account.cosmos;
  const before = await fetchPqcStatus({ rest: cfg.rest, address }).catch((e) => {
    throw new FolioError("NETWORK", "QoreChain did not say whether this account has an ML-DSA-87 key; try again in a moment.", { address }, { cause: e });
  });
  if (before.registered) {
    if (isRegisteredPqcKey(before, key.account.pqc.publicKey) === false)
      throw new FolioError("PQC_KEY_MISMATCH", `${address} already has a different ML-DSA-87 key registered, so this Folio key cannot sign for it.`, { address });
    return { status: "already" };
  }
  const proofOfPossession = signProofOfPossession({ chainId: cfg.chainId, account: address, keypair: key.account.pqc });
  const res = await broadcast(cfg, key, [buildRegisterPqcKeyMsg(address, { pqcKeypair: key.account.pqc, proofOfPossession })], {
    mode: "classical",
    memo: "folio: register ML-DSA-87 key",
  });
  for (let i = 0; i < 30; i++) {
    const s = await fetchPqcStatus({ rest: cfg.rest, address }).catch(() => null);
    if (s?.registered) return { status: "registered", txHash: res.txHash };
    await sleep(1500);
  }
  throw new FolioError("TX_PENDING", `The ML-DSA-87 key registration (${res.txHash}) is included but QoreChain does not report the key yet; check again in a moment.`, { txHash: res.txHash });
}

/** Publish the Folio key's ML-KEM-1024 key (hybrid-signed). Idempotent: checks the registry first. */
export async function registerKemKey(cfg: NetCfg, key: KeyLike & Pick<FolioKey, "seal">): Promise<RegistrationResult> {
  const address = key.account.cosmos;
  const before = await kemStatus(cfg, address, key.seal.mlkemPublicKey);
  if (before.registered && before.matches) return { status: "already" };
  const pqc = await pqcStatus(cfg, address);
  if (!pqc.registered) throw new FolioError("PQC_KEY_MISSING", "Register the Folio key's ML-DSA-87 key first: QoreChain only accepts hybrid-signed KEM registrations.", { address });
  const res = await broadcast(cfg, key, [msg.pqc.registerKemKey({ sender: address, algorithmId: 2, publicKey: key.seal.mlkemPublicKey })], { gas: GAS.registerKem });
  for (let i = 0; i < 30; i++) {
    const s = await kemStatus(cfg, address, key.seal.mlkemPublicKey).catch(() => null);
    if (s?.registered && s.matches) return { status: "registered", txHash: res.txHash };
    await sleep(1500);
  }
  throw new FolioError("TX_PENDING", `The ML-KEM-1024 key registration (${res.txHash}) is included but the registry does not show the key yet; check again in a moment.`, { txHash: res.txHash });
}

/** Both registrations a new Folio key needs before it can link, in order. Idempotent. */
export async function ensureKeysRegistered(cfg: NetCfg, key: KeyLike & Pick<FolioKey, "seal">): Promise<{ pqc: RegistrationResult; kem: RegistrationResult }> {
  const pqc = await registerPqcKey(cfg, key);
  const kem = await registerKemKey(cfg, key);
  return { pqc, kem };
}

// ───────────────────────────── transactions ─────────────────────────────

export interface IndexedTx {
  txHash: string;
  height: number;
  code: number;
  rawLog: string;
  memo: string;
  timestamp: string;
  events: { type: string; attributes: { key: string; value: string }[] }[];
}

/** Wait until the REST API has indexed a transaction. Throws `TX_PENDING` after `timeoutMs`. */
export async function waitForTx(cfg: Pick<FolioConfig, "rest">, hash: string, timeoutMs = 45_000): Promise<IndexedTx> {
  const h = hash.replace(/^0x/i, "").toUpperCase();
  const until = Date.now() + timeoutMs;
  for (;;) {
    const t = await getJson<{ tx_response?: Record<string, any> }>(`${cfg.rest}/cosmos/tx/v1beta1/txs/${h}`, { retries: 0 }).catch(() => null);
    const r = t?.tx_response;
    if (r) {
      return {
        txHash: String(r.txhash).toUpperCase(),
        height: Number(r.height),
        code: Number(r.code ?? 0),
        rawLog: String(r.raw_log ?? ""),
        memo: String(r.tx?.body?.memo ?? ""),
        timestamp: String(r.timestamp ?? ""),
        events: (r.events ?? []) as IndexedTx["events"],
      };
    }
    if (Date.now() > until) throw new FolioError("TX_PENDING", `Transaction ${h.slice(0, 12)}… is not on QoreChain yet; check it again in a moment.`, { txHash: h });
    await sleep(1500);
  }
}

export interface NativeTx {
  txHash: string;
  height: number;
  code: number;
  log: string;
  txRaw: Uint8Array;
}

/** One CometBFT RPC lookup (`/tx?hash=0x…`); null while the node has not indexed it. */
export async function fetchNativeTx(cfg: Pick<FolioConfig, "rpc">, hash: string): Promise<NativeTx | null> {
  const h = hash.replace(/^0x/i, "").toUpperCase();
  if (!/^[0-9A-F]{64}$/.test(h)) throw new FolioError("INVALID_ARGUMENT", "A QoreChain transaction hash is 64 hex characters.");
  let r: Response;
  try {
    r = await fetch(`${cfg.rpc}/tx?hash=0x${h}`, { signal: AbortSignal.timeout(15_000) });
  } catch (e) {
    throw new FolioError("NETWORK", "Cannot reach QoreChain's RPC; check the connection and try again.", undefined, { cause: e });
  }
  const j = (await r.json().catch(() => null)) as { result?: { hash: string; height: string; tx: string; tx_result?: { code?: number; log?: string } }; error?: unknown } | null;
  if (!j?.result?.tx) return null;
  return {
    txHash: j.result.hash.toUpperCase(),
    height: Number(j.result.height),
    code: Number(j.result.tx_result?.code ?? 0),
    log: String(j.result.tx_result?.log ?? ""),
    txRaw: fromBase64(j.result.tx),
  };
}

/** Poll the RPC until a transaction is indexed (QoreX may answer before inclusion). Throws `TX_PENDING`. */
export async function waitForNativeTx(cfg: Pick<FolioConfig, "rpc">, hash: string, timeoutMs = 60_000): Promise<NativeTx> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const t = await fetchNativeTx(cfg, hash).catch((e) => {
      if (isFolioError(e, "INVALID_ARGUMENT")) throw e;
      return null;
    });
    if (t) return t;
    if (Date.now() > until) throw new FolioError("TX_PENDING", `Transaction ${hash.replace(/^0x/i, "").slice(0, 12)}… is not on QoreChain yet; check it again in a moment.`, { txHash: hash });
    await sleep(1500);
  }
}

/** The TxRaw bytes of a native transaction (RPC `/tx?hash=0x…`), or null when unknown. */
export async function rawTxByHash(cfg: Pick<FolioConfig, "rpc">, hash: string): Promise<Uint8Array | null> {
  return (await fetchNativeTx(cfg, hash))?.txRaw ?? null;
}

/** A native tx hash as lower-case bytes32 hex (what FolioMarket's events carry as `nativeTx`). */
export function nativeTxHashHex(hash: string): Hex {
  const h = hash.replace(/^0x/i, "");
  if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new FolioError("INVALID_ARGUMENT", "A QoreChain transaction hash is 64 hex characters.");
  return lowerHex(h);
}

/** A bytes32 `nativeTx` from an event as the upper-case hash explorers print. */
export const nativeTxHashFromHex = (hex: string): string => hex.replace(/^0x/i, "").toUpperCase();
