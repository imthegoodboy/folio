import assert from "node:assert/strict";
import { before, describe, it } from "node:test";

import { messagePqSignBytes, pqSign, pqVerify } from "@qorechain/qoresign";
import type { UnifiedAccount } from "@qorechain/sdk";
import { network } from "hardhat";
import {
  bytesToHex,
  decodeErrorResult,
  encodeFunctionData,
  encodePacked,
  getAddress,
  hexToBytes,
  keccak256,
  parseEventLogs,
  toBytes,
  type Abi,
  type Address,
  type Hex,
} from "viem";

import { CHAIN_ID, newAccount, signHybrid, type HybridOptions, type SignedHybrid } from "./helpers/hybrid.js";
import {
  INTENT_FIELDS,
  INTENT_FUNCTION,
  intentData,
  intentSignBytes,
  intents,
  linkMemo,
  recipientsHash,
  unlinkMemo,
  type IntentEnvelope,
} from "./helpers/intents.js";

const PQC_VERIFY = "0x0000000000000000000000000000000000000a01";
const PQC_KEY_STATUS = "0x0000000000000000000000000000000000000a02";
const ZERO: Address = "0x0000000000000000000000000000000000000000";
const ZERO32: Hex = `0x${"00".repeat(32)}`;
const QOR = 10n ** 18n;
const HOUR = 3_600n;
const DAY = 86_400n;
const SIG_BYTES = 4627;

const Status = { None: 0, Paid: 1, Delivered: 2, Disputed: 3, Released: 4, Refunded: 5, Resolved: 6 } as const;

const h = (label: string): Hex => keccak256(toBytes(label));
const A = (acc: UnifiedAccount): Address => getAddress(acc.evm);
const pub = (acc: UnifiedAccount): Hex => bytesToHex(acc.pqc.publicKey);
const ENV1 = h("envelope-1");
const ENV2 = h("envelope-2");
const V2 = { contentRoot: h("content-v2"), keyCommitment: h("key-v2"), metaHash: h("meta-v2") };

interface ListingInput {
  price: bigint;
  supply: number;
  deliveryWindow: number;
  disputeWindow: number;
  arbiter: Address;
  contentRoot: Hex;
  keyCommitment: Hex;
  metaHash: Hex;
}

/** What a test may override in a signed intent. */
interface Opts {
  nonce?: bigint;
  deadline?: bigint;
  /** Use this signature instead of signing the call's own intent. */
  sig?: Hex;
  /** Sign with this account's key instead of the sender's. */
  signer?: UnifiedAccount;
}

interface Prepared {
  env: IntentEnvelope;
  data: string;
  sig: Hex;
  send: () => Promise<Hex>;
}

describe("FolioMarket", async () => {
  const { viem, networkHelpers } = await network.create();
  const publicClient = await viem.getPublicClient();
  const [relayerWallet] = await viem.getWalletClients();
  const RELAYER = getAddress(relayerWallet.account.address);

  // Owners (QoreX accounts): they only ever sign native transactions.
  let seller: UnifiedAccount;
  let buyer: UnifiedAccount;
  let buyer2: UnifiedAccount;
  let arbiter: UnifiedAccount;
  let other: UnifiedAccount;
  // Folio keys: they send every contract call.
  let sellerKey: UnifiedAccount;
  let sellerKey2: UnifiedAccount;
  let buyerKey: UnifiedAccount;
  let buyerKey2: UnifiedAccount;
  let buyer2Key: UnifiedAccount;
  let arbiterKey: UnifiedAccount;
  let bot: UnifiedAccount; // registered, never linked
  let spare: UnifiedAccount; // registered, not linked by the fixture
  let keyless: UnifiedAccount; // never registers a PQC key

  // ── precompile doubles at the real precompile addresses ─────────────
  let mockCode: Hex;
  async function installPrecompiles() {
    const mock = await viem.deployContract("MockQorePQC");
    mockCode = (await publicClient.getCode({ address: mock.address }))!;
    await networkHelpers.setCode(PQC_VERIFY, mockCode);
    await networkHelpers.setCode(PQC_KEY_STATUS, mockCode);
    return {
      verify: await viem.getContractAt("MockQorePQC", PQC_VERIFY),
      keys: await viem.getContractAt("MockQorePQC", PQC_KEY_STATUS),
    };
  }
  let pqc: Awaited<ReturnType<typeof installPrecompiles>>;

  /** Put the mock's code back (setCode keeps storage, so keys and allowed triples survive). */
  async function restorePrecompiles() {
    await networkHelpers.setCode(PQC_VERIFY, mockCode);
    await networkHelpers.setCode(PQC_KEY_STATUS, mockCode);
  }

  const now = async () => BigInt(await networkHelpers.time.latest());
  const from = (acc: UnifiedAccount) => ({ account: A(acc) });

  const deploy = () => viem.deployContract("FolioMarket", [CHAIN_ID]);
  type Market = Awaited<ReturnType<typeof deploy>>;

  // ── signed intents: real ML-DSA-87 over the QoreSign message bytes ───
  async function sign(acc: UnifiedAccount, data: string, chainId = CHAIN_ID): Promise<Hex> {
    const message = messagePqSignBytes(chainId, data);
    const sig = pqSign(acc.pqc.secretKey, message);
    assert.ok(pqVerify(acc.pqc.publicKey, message, sig), "ground truth: ML-DSA-87 must verify");
    // The verifier double accepts exactly this (key, signature, message).
    await pqc.verify.write.allow([pub(acc), bytesToHex(sig), bytesToHex(message)]);
    return bytesToHex(sig);
  }

  async function envelope(m: Market, key: UnifiedAccount, o: Opts = {}): Promise<IntentEnvelope> {
    return {
      market: m.address,
      sender: A(key),
      nonce: o.nonce ?? (await m.read.nonces([A(key)])),
      deadline: o.deadline ?? (await now()) + 1800n,
    };
  }

  async function prepare(
    m: Market,
    key: UnifiedAccount,
    o: Opts,
    build: (e: IntentEnvelope) => string,
    submit: (e: IntentEnvelope, sig: Hex) => Promise<Hex>,
  ): Promise<Prepared> {
    const env = await envelope(m, key, o);
    const data = build(env);
    const sig = o.sig ?? (await sign(o.signer ?? key, data));
    return { env, data, sig, send: () => submit(env, sig) };
  }

  /** A signature over other data, with the envelope the call will use. */
  async function signedFor(m: Market, key: UnifiedAccount, build: (e: IntentEnvelope) => string): Promise<Opts> {
    const e = await envelope(m, key);
    return { nonce: e.nonce, deadline: e.deadline, sig: await sign(key, build(e)) };
  }

  const P = {
    setDeliverer: (m: Market, key: UnifiedAccount, deliverer: Address, allowed: boolean, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.deliverer(e, { deliverer, allowed }),
        (e, sig) => m.write.setDeliverer([deliverer, allowed, e.nonce, e.deadline, sig], from(key)),
      ),
    createListing: (m: Market, key: UnifiedAccount, input: ListingInput, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.list(e, input),
        (e, sig) => m.write.createListing([input, e.nonce, e.deadline, sig], from(key)),
      ),
    updateListing: (
      m: Market,
      key: UnifiedAccount,
      f: { listingId: bigint; price: bigint; supply: number; active: boolean },
      o: Opts = {},
    ) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.update(e, f),
        (e, sig) => m.write.updateListing([f.listingId, f.price, f.supply, f.active, e.nonce, e.deadline, sig], from(key)),
      ),
    publishVersion: (
      m: Market,
      key: UnifiedAccount,
      f: { listingId: bigint; contentRoot: Hex; keyCommitment: Hex; metaHash: Hex },
      o: Opts = {},
    ) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.version(e, f),
        (e, sig) =>
          m.write.publishVersion(
            [f.listingId, f.contentRoot, f.keyCommitment, f.metaHash, e.nonce, e.deadline, sig],
            from(key),
          ),
      ),
    buy: (m: Market, key: UnifiedAccount, f: { listingId: bigint; version: number; value: bigint }, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.buy(e, { listingId: f.listingId, price: f.value, version: f.version }),
        (e, sig) =>
          m.write.buy([f.listingId, f.version, e.nonce, e.deadline, sig], { account: A(key), value: f.value }),
      ),
    deliver: (
      m: Market,
      key: UnifiedAccount,
      f: { purchaseId: bigint; recipient: Address; version: number; envelopeHash: Hex },
      o: Opts = {},
    ) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.deliver(e, f),
        (e, sig) =>
          m.write.deliver([f.purchaseId, f.recipient, f.version, f.envelopeHash, e.nonce, e.deadline, sig], from(key)),
      ),
    confirm: (m: Market, key: UnifiedAccount, purchaseId: bigint, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.confirm(e, { purchaseId }),
        (e, sig) => m.write.confirm([purchaseId, e.nonce, e.deadline, sig], from(key)),
      ),
    dispute: (m: Market, key: UnifiedAccount, f: { purchaseId: bigint; reasonHash: Hex }, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.dispute(e, f),
        (e, sig) => m.write.dispute([f.purchaseId, f.reasonHash, e.nonce, e.deadline, sig], from(key)),
      ),
    resolve: (m: Market, key: UnifiedAccount, f: { purchaseId: bigint; buyerBps: number }, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.resolve(e, f),
        (e, sig) => m.write.resolve([f.purchaseId, f.buyerBps, e.nonce, e.deadline, sig], from(key)),
      ),
    cancel: (m: Market, key: UnifiedAccount, purchaseId: bigint, o: Opts = {}) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.cancel(e, { purchaseId }),
        (e, sig) => m.write.cancelPurchase([purchaseId, e.nonce, e.deadline, sig], from(key)),
      ),
    share: (
      m: Market,
      key: UnifiedAccount,
      f: { recipients: Address[]; envelopeHash: Hex; contentRoot: Hex },
      o: Opts = {},
    ) =>
      prepare(
        m,
        key,
        o,
        (e) => intents.share(e, f),
        (e, sig) => m.write.share([f.recipients, f.envelopeHash, f.contentRoot, e.nonce, e.deadline, sig], from(key)),
      ),
  };
  const run = async (p: Promise<Prepared>) => (await p).send();

  // ── assertions ──────────────────────────────────────────────────────
  type ErrorName = Extract<Market["abi"][number], { type: "error" }>["name"];
  const reverts = (p: Promise<unknown>, m: Market, name: ErrorName) =>
    viem.assertions.revertWithCustomError(p as Promise<Hex>, m, name);
  const revertsWith = (p: Promise<unknown>, m: Market, name: ErrorName, args: unknown[]) =>
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- args are checked at run time against the ABI
    viem.assertions.revertWithCustomErrorWithArgs(p as Promise<Hex>, m, name, args as any);
  const badSig = (p: Promise<Prepared>, m: Market, key: UnifiedAccount) =>
    revertsWith(run(p), m, "InvalidPqcSignature", [A(key)]);

  async function eventsOf(m: Market, hash: Hex) {
    const receipt = await publicClient.waitForTransactionReceipt({ hash });
    assert.equal(receipt.status, "success");
    return parseEventLogs({ abi: m.abi, logs: receipt.logs });
  }

  async function gasOf(hash: Hex | Promise<Hex>) {
    return (await publicClient.waitForTransactionReceipt({ hash: await hash })).gasUsed;
  }

  // ── owner proofs: real hybrid-signed native transactions ────────────
  async function allowProof(s: SignedHybrid) {
    await pqc.verify.write.allow([bytesToHex(s.pqcPublicKey), bytesToHex(s.pqcSignature), bytesToHex(s.signBytes)]);
  }
  const proofArgs = (s: SignedHybrid) => [s.proof.body, s.proof.authInfo, s.proof.classicalSig] as const;
  const nativeTx = (s: SignedHybrid): Hex => `0x${s.txHash.toLowerCase()}`;

  /** The owner's link transaction: a 3 QOR top-up to the Folio key with the link memo. */
  async function linkProof(m: Market, owner: UnifiedAccount, key: UnifiedAccount, memo?: string, opts: HybridOptions = {}) {
    const s = signHybrid(owner, memo ?? linkMemo(A(key), m.address), { to: key.cosmos, amount: 3_000_000n, ...opts });
    await allowProof(s);
    return s;
  }

  async function link(m: Market, owner: UnifiedAccount, key: UnifiedAccount, ownerAddress: Address = A(owner)) {
    const s = await linkProof(m, owner, key);
    const hash = await m.write.linkAccount([ownerAddress, ...proofArgs(s)], from(key));
    return { s, hash };
  }

  /** The owner's unlink transaction (1 uqor to self), relayed by a stranger. */
  async function unlinkProof(m: Market, owner: UnifiedAccount, key: UnifiedAccount, memo?: string) {
    const s = signHybrid(owner, memo ?? unlinkMemo(A(key), m.address));
    await allowProof(s);
    return s;
  }

  async function unlink(m: Market, owner: UnifiedAccount, key: UnifiedAccount) {
    const s = await unlinkProof(m, owner, key);
    const hash = await m.write.unlinkAccount([A(key), A(owner), ...proofArgs(s)], { account: RELAYER });
    return { s, hash };
  }

  /** Make a contract an owner: its "registered key" is a fresh ML-DSA-87 key, which signs the link. */
  async function contractOwner(m: Market, owner: Address, key: UnifiedAccount) {
    const signer = await newAccount();
    await pqc.keys.write.setKey([owner, pub(signer)]);
    const s = signHybrid(signer, linkMemo(A(key), m.address));
    await allowProof(s);
    await m.write.linkAccount([owner, ...proofArgs(s)], from(key));
  }

  // ── scenarios ───────────────────────────────────────────────────────
  /** Seller (2 keys), buyer (2 keys), buyer2 (1 key) and arbiter (1 key) linked. */
  async function linkedMarket() {
    const m = await deploy();
    await link(m, seller, sellerKey);
    await link(m, seller, sellerKey2);
    await link(m, buyer, buyerKey);
    await link(m, buyer, buyerKey2);
    await link(m, buyer2, buyer2Key);
    await link(m, arbiter, arbiterKey);
    return m;
  }
  const fresh = () => networkHelpers.loadFixture(linkedMarket);

  const terms = (over: Partial<ListingInput> = {}): ListingInput => ({
    price: QOR,
    supply: 0,
    deliveryWindow: 3600,
    disputeWindow: 3 * 86_400,
    arbiter: A(arbiter),
    contentRoot: h("content-v1"),
    keyCommitment: h("key-v1"),
    metaHash: h("meta-v1"),
    ...over,
  });

  async function listed(over: Partial<ListingInput> = {}, m?: Market) {
    m ??= await fresh();
    const input = terms(over);
    await run(P.createListing(m, sellerKey, input));
    const listingId = await m.read.listingCount();
    return { m, input, listingId };
  }

  async function bought(over: Partial<ListingInput> = {}) {
    const ctx = await listed(over);
    await run(P.buy(ctx.m, buyerKey, { listingId: ctx.listingId, version: 1, value: ctx.input.price }));
    const purchaseId = await ctx.m.read.purchaseCount();
    return { ...ctx, purchaseId };
  }

  async function delivered(over: Partial<ListingInput> = {}) {
    const ctx = await bought(over);
    const deliver = await P.deliver(ctx.m, sellerKey, {
      purchaseId: ctx.purchaseId,
      recipient: A(buyerKey),
      version: 1,
      envelopeHash: ENV1,
    });
    const hash = await deliver.send();
    return { ...ctx, deliveredAt: await now(), hash };
  }

  async function disputed(over: Partial<ListingInput> = {}) {
    const ctx = await delivered(over);
    await run(P.dispute(ctx.m, buyerKey, { purchaseId: ctx.purchaseId, reasonHash: h("not the file described") }));
    return ctx;
  }

  before(async () => {
    pqc = await installPrecompiles();
    [seller, buyer, buyer2, arbiter, other, sellerKey, sellerKey2, buyerKey, buyerKey2, buyer2Key, arbiterKey, bot, spare, keyless] =
      await Promise.all(Array.from({ length: 14 }, () => newAccount()));
    for (const acc of [seller, buyer, buyer2, arbiter, other, sellerKey, sellerKey2, buyerKey, buyerKey2, buyer2Key, arbiterKey, bot, spare]) {
      await pqc.keys.write.setKey([A(acc), pub(acc)]);
    }
    for (const key of [sellerKey, sellerKey2, buyerKey, buyerKey2, buyer2Key, arbiterKey, bot, spare, keyless]) {
      await networkHelpers.impersonateAccount(A(key));
      await networkHelpers.setBalance(A(key), 1_000_000n * QOR);
    }
  });

  // ────────────────────────────────────────────────────────────────────
  describe("deployment", () => {
    it("binds the native chain id, exposes the constants and starts empty", async () => {
      const m = await deploy();
      assert.equal(await m.read.nativeChainId(), CHAIN_ID);
      assert.equal(await m.read.MESSAGE_DOMAIN(), "qorechain-msg-v1|");
      assert.equal(await m.read.PQC_VERIFY(), getAddress(PQC_VERIFY));
      assert.equal(await m.read.PQC_KEY_STATUS(), getAddress(PQC_KEY_STATUS));
      assert.equal(await m.read.ALG_ML_DSA_87(), 1);
      assert.equal(await m.read.ML_DSA_87_PUBLIC_KEY_BYTES(), 2592n);
      assert.equal(await m.read.ML_DSA_87_SIGNATURE_BYTES(), 4627n);
      assert.equal(await m.read.MIN_DELIVERY_WINDOW(), 60);
      assert.equal(await m.read.MAX_DELIVERY_WINDOW(), 7 * 86_400);
      assert.equal(await m.read.MAX_DISPUTE_WINDOW(), 30 * 86_400);
      assert.equal(await m.read.MAX_INTENT_AHEAD(), HOUR);
      assert.equal(await m.read.MAX_SHARE_RECIPIENTS(), 32n);
      assert.equal(await m.read.BPS(), 10_000);
      assert.deepEqual(await m.read.stats(), [0n, 0n, 0n, 0n]);
      assert.equal(await m.read.listingCount(), 0n);
      assert.equal(await m.read.purchaseCount(), 0n);
      assert.equal(await m.read.shareCount(), 0n);
      assert.deepEqual(await m.read.accounts([A(buyerKey)]), { owner: ZERO, linkedAt: 0n, active: false });
    });

    it("has no receive or fallback: plain value transfers are refused", async () => {
      const m = await deploy();
      await assert.rejects(relayerWallet.sendTransaction({ to: m.address, value: 1n }));
      await assert.rejects(relayerWallet.sendTransaction({ to: m.address, value: 1n, data: "0xdeadbeef" }));
      assert.equal(await publicClient.getBalance({ address: m.address }), 0n);
    });

    it("rejects a native chain id that could break the signed message format", async () => {
      const m = await deploy(); // for the ABI
      for (const bad of ["", "qorechain|diana", "qorechain diana", "x".repeat(49), "qorechain:diana"]) {
        await reverts(viem.deployContract("FolioMarket", [bad]), m, "InvalidNativeChainId");
      }
      await viem.deployContract("FolioMarket", ["qorechain-vladi_1.0"]);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("intent reference (test/helpers/intents.ts)", () => {
    const market = getAddress("0x00000000000000000000000000000000000F0110");
    const sender = getAddress("0xAbCdEf0000000000000000000000000000000001");
    const env: IntentEnvelope = { market, sender, nonce: 7n, deadline: 1_700_000_000n };
    const head = `${market.toLowerCase()}|${sender.toLowerCase()}|7|1700000000`;

    it("builds every action's data with the specification's field order and encodings", () => {
      const root = `0x${"AB".repeat(32)}` as Hex;
      const lower = root.toLowerCase();
      assert.equal(intents.deliverer(env, { deliverer: sender, allowed: true }), `folio:v1:deliverer|${head}|${sender.toLowerCase()}|1`);
      assert.equal(
        intents.list(env, terms({ price: 5n * 10n ** 17n, supply: 3, arbiter: sender, contentRoot: root, keyCommitment: root, metaHash: root })),
        `folio:v1:list|${head}|500000000000000000|3|3600|259200|${sender.toLowerCase()}|${lower}|${lower}|${lower}`,
      );
      assert.equal(intents.update(env, { listingId: 12n, price: 0n, supply: 0, active: false }), `folio:v1:update|${head}|12|0|0|0`);
      assert.equal(
        intents.version(env, { listingId: 1n, contentRoot: root, keyCommitment: root, metaHash: root }),
        `folio:v1:version|${head}|1|${lower}|${lower}|${lower}`,
      );
      assert.equal(intents.buy(env, { listingId: 2n, price: QOR, version: 4 }), `folio:v1:buy|${head}|2|1000000000000000000|4`);
      assert.equal(
        intents.deliver(env, { purchaseId: 9n, recipient: sender, version: 2, envelopeHash: root }),
        `folio:v1:deliver|${head}|9|${sender.toLowerCase()}|2|${lower}`,
      );
      assert.equal(intents.confirm(env, { purchaseId: 9n }), `folio:v1:confirm|${head}|9`);
      assert.equal(intents.dispute(env, { purchaseId: 9n, reasonHash: root }), `folio:v1:dispute|${head}|9|${lower}`);
      assert.equal(intents.resolve(env, { purchaseId: 9n, buyerBps: 10_000 }), `folio:v1:resolve|${head}|9|10000`);
      assert.equal(intents.cancel(env, { purchaseId: 9n }), `folio:v1:cancel|${head}|9`);
      assert.equal(
        intents.share(env, { recipients: [sender], envelopeHash: root, contentRoot: root }),
        `folio:v1:share|${head}|${recipientsHash([sender])}|${lower}|${lower}`,
      );
      assert.equal(linkMemo(sender, market), `folio:v1:link:${sender.toLowerCase()}:${market.toLowerCase()}`);
      assert.equal(unlinkMemo(sender, market), `folio:v1:unlink:${sender.toLowerCase()}:${market.toLowerCase()}`);
    });

    it("signs exactly QoreSign's message bytes", () => {
      const data = intents.confirm(env, { purchaseId: 1n });
      assert.deepEqual(intentSignBytes(CHAIN_ID, data), messagePqSignBytes(CHAIN_ID, data));
      assert.equal(new TextDecoder().decode(intentSignBytes(CHAIN_ID, data)), `qorechain-msg-v1|qorechain-diana|${data}`);
    });

    it("recipientsHash is keccak256(abi.encodePacked(address[])), each address padded to 32 bytes", () => {
      const list = [sender, market, getAddress(A(buyer))];
      assert.equal(recipientsHash(list), keccak256(encodePacked(["address[]"], [list])));
      assert.notEqual(recipientsHash(list), recipientsHash([...list].reverse()));
    });

    it("refuses malformed values instead of signing something the contract would not rebuild", () => {
      assert.throws(() => intents.confirm(env, { purchaseId: -1n }));
      assert.throws(() => intents.confirm({ ...env, market: "0x1234" as Address }, { purchaseId: 1n }));
      assert.throws(() => intents.dispute(env, { purchaseId: 1n, reasonHash: "0x12" }));
      assert.throws(() => intents.resolve(env, { purchaseId: 1n, buyerBps: 1.5 }));
      assert.throws(() => intentData("confirm", env, []));
    });

    it("every action of the table maps to a contract function taking nonce, deadline and sig", async () => {
      const abi = (await deploy()).abi;
      for (const [action, fn] of Object.entries(INTENT_FUNCTION)) {
        assert.ok(INTENT_FIELDS[action as keyof typeof INTENT_FIELDS].length > 0);
        const f = abi.find((x) => x.type === "function" && x.name === fn);
        assert.ok(f && f.type === "function", `${fn} is in the ABI`);
        // The deadline is unix seconds in a uint64 (core passes a bigint).
        assert.deepEqual(
          f.inputs.slice(-3).map((i) => [i.name, i.type]),
          [
            ["nonce", "uint256"],
            ["deadline", "uint64"],
            ["sig", "bytes"],
          ],
          fn,
        );
      }
    });

    it("exposes exactly the specification's state-changing functions: no admin, pause, fee or upgrade path", async () => {
      // Widened to viem's Abi: the point is to check what the compiler emitted, not what the types say.
      const abi: Abi = (await deploy()).abi;
      const writes = abi
        .filter((x) => x.type === "function" && x.stateMutability !== "view" && x.stateMutability !== "pure")
        .map((x) => (x as { name: string }).name)
        .sort();
      assert.deepEqual(
        writes,
        [
          "buy",
          "cancelPurchase",
          "confirm",
          "createListing",
          "deliver",
          "dispute",
          "linkAccount",
          "publishVersion",
          "refund",
          "release",
          "resolve",
          "setDeliverer",
          "share",
          "unlinkAccount",
          "updateListing",
          "withdraw",
        ].sort(),
      );
      const payable = abi.filter((x) => x.type === "function" && x.stateMutability === "payable").map((x) => (x as { name: string }).name);
      assert.deepEqual(payable, ["buy"]);
      assert.equal(abi.some((x) => x.type === "receive" || x.type === "fallback"), false);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("linkAccount", () => {
    it("links a Folio key with the owner's hybrid-signed top-up transaction", async () => {
      const m = await fresh();
      const s = await linkProof(m, buyer, spare);
      await viem.assertions.emitWithArgs(
        m.write.linkAccount([A(buyer), ...proofArgs(s)], from(spare)),
        m,
        "AccountLinked",
        [A(buyer), A(spare), nativeTx(s)],
      );
      assert.deepEqual(await m.read.accounts([A(spare)]), { owner: A(buyer), linkedAt: await now(), active: true });
      assert.equal(await m.read.latestAccount([A(buyer)]), A(spare));
      assert.equal(await m.read.proofUsed([keccak256(s.signBytes)]), true);
      // The owner's other keys stay active.
      assert.equal((await m.read.accounts([A(buyerKey)])).active, true);
      assert.equal((await m.read.accounts([A(buyerKey2)])).active, true);
      // Linking uses no intent nonce.
      assert.equal(await m.read.nonces([A(spare)]), 0n);
    });

    it("refuses any memo but folio:v1:link:<sender>:<this market> in lower case (WrongMemo)", async () => {
      const m = await fresh();
      const elsewhere = getAddress("0x00000000000000000000000000000000000F0110");
      const memos = [
        linkMemo(A(bot), m.address), // another Folio key
        linkMemo(A(spare), elsewhere), // another market
        unlinkMemo(A(spare), m.address), // an unlink
        `folio:v1:link:${A(spare)}:${m.address}`, // checksummed, not lower case
        `folio:v1:link:${A(spare).toLowerCase()}:${m.address.toLowerCase()} `, // trailing space
        "",
      ];
      for (const memo of memos) {
        const s = await linkProof(m, buyer, spare, memo);
        await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(s)], from(spare)), m, "WrongMemo", [
          bytesToHex(toBytes(memo)),
          bytesToHex(toBytes(linkMemo(A(spare), m.address))),
        ]);
      }
    });

    it("refuses a proof the owner's registered key did not sign (InvalidPqcSignature)", async () => {
      const m = await fresh();
      // Another account signs the right memo and claims to be buyer.
      const s = await linkProof(m, other, spare);
      await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(s)], from(spare)), m, "InvalidPqcSignature", [A(buyer)]);
      // A transaction signed for another native chain: the sign bytes differ.
      const vladi = await linkProof(m, buyer, spare, undefined, { chainId: "qorechain-vladi" });
      await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(vladi)], from(spare)), m, "InvalidPqcSignature", [
        A(buyer),
      ]);
      // The auth info is part of the signed bytes.
      const ok = await linkProof(m, buyer, spare);
      const authInfo = hexToBytes(ok.proof.authInfo);
      authInfo[authInfo.length - 1] ^= 0x01;
      await revertsWith(
        m.write.linkAccount([A(buyer), ok.proof.body, bytesToHex(authInfo), ok.proof.classicalSig], from(spare)),
        m,
        "InvalidPqcSignature",
        [A(buyer)],
      );
      await m.write.linkAccount([A(buyer), ...proofArgs(ok)], from(spare));
    });

    it("a proof links once: reusing it, even with another classical signature, reverts ProofAlreadyUsed", async () => {
      const m = await fresh();
      const { s } = await link(m, buyer, spare);
      const id = keccak256(s.signBytes);
      await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(s)], from(spare)), m, "ProofAlreadyUsed", [id]);
      const sig = hexToBytes(s.proof.classicalSig);
      sig[0] ^= 0xff;
      await revertsWith(
        m.write.linkAccount([A(buyer), s.proof.body, s.proof.authInfo, bytesToHex(sig)], from(spare)),
        m,
        "ProofAlreadyUsed",
        [id],
      );
    });

    it("needs the owner's and the Folio key's ML-DSA-87 keys registered (PqcKeyNotRegistered)", async () => {
      const m = await fresh();
      const unregisteredOwner = await newAccount();
      const s = await linkProof(m, unregisteredOwner, spare);
      await revertsWith(m.write.linkAccount([A(unregisteredOwner), ...proofArgs(s)], from(spare)), m, "PqcKeyNotRegistered", [
        A(unregisteredOwner),
      ]);
      const k = await linkProof(m, buyer, keyless);
      await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(k)], from(keyless)), m, "PqcKeyNotRegistered", [A(keyless)]);
    });

    it("a Folio key is bound to its first owner forever (AccountLinkedToOtherOwner)", async () => {
      const m = await fresh();
      const s = await linkProof(m, buyer2, buyerKey);
      await revertsWith(m.write.linkAccount([A(buyer2), ...proofArgs(s)], from(buyerKey)), m, "AccountLinkedToOtherOwner", [
        A(buyerKey),
        A(buyer),
      ]);
      await unlink(m, buyer, buyerKey);
      await revertsWith(m.write.linkAccount([A(buyer2), ...proofArgs(s)], from(buyerKey)), m, "AccountLinkedToOtherOwner", [
        A(buyerKey),
        A(buyer),
      ]);
    });

    it("unlinking is final: the key cannot come back, not even with a link proof signed before the unlink", async () => {
      const m = await fresh();
      // A retried top-up leaves an unused link proof on chain (link transactions are public).
      const unused = await linkProof(m, buyer, buyerKey2);
      await unlink(m, buyer, buyerKey2);
      assert.equal((await m.read.accounts([A(buyerKey2)])).active, false);
      // Whoever holds the stolen key cannot use it to get back in...
      await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(unused)], from(buyerKey2)), m, "AccountRevoked", [A(buyerKey2)]);
      // ...nor with a fresh proof: the owner links a new Folio key instead.
      const fresher = await linkProof(m, buyer, buyerKey2);
      await revertsWith(m.write.linkAccount([A(buyer), ...proofArgs(fresher)], from(buyerKey2)), m, "AccountRevoked", [A(buyerKey2)]);
      assert.equal(await m.read.proofUsed([keccak256(unused.signBytes)]), false);
      await link(m, buyer, spare);
      assert.equal(await m.read.latestAccount([A(buyer)]), A(spare));
    });

    it("linking an active key again, with a new proof, makes it the latest account", async () => {
      const m = await fresh();
      assert.equal(await m.read.latestAccount([A(buyer)]), A(buyerKey2));
      const { hash } = await link(m, buyer, buyerKey);
      assert.deepEqual(
        (await eventsOf(m, hash)).map((e) => e.eventName),
        ["AccountLinked"],
      );
      assert.equal(await m.read.latestAccount([A(buyer)]), A(buyerKey));
      assert.equal((await m.read.accounts([A(buyerKey2)])).active, true);
    });

    it("refuses self links, the zero owner and owners that are Folio keys", async () => {
      const m = await fresh();
      const self = await linkProof(m, spare, spare);
      await revertsWith(m.write.linkAccount([A(spare), ...proofArgs(self)], from(spare)), m, "SelfLink", [A(spare)]);
      await reverts(m.write.linkAccount([ZERO, ...proofArgs(self)], from(spare)), m, "ZeroOwner");
      const nested = await linkProof(m, buyerKey, spare);
      await revertsWith(m.write.linkAccount([A(buyerKey), ...proofArgs(nested)], from(spare)), m, "OwnerIsLinkedAccount", [
        A(buyerKey),
      ]);
    });

    describe("malformed transactions revert with HybridTx errors, never a panic", () => {
      it("garbage, truncated and overlong bodies", async () => {
        const m = await fresh();
        const s = await linkProof(m, buyer, spare);
        const body = hexToBytes(s.proof.body);
        const call = (b: Hex) => m.write.linkAccount([A(buyer), b, s.proof.authInfo, s.proof.classicalSig], from(spare));
        await reverts(call("0xdeadbeef"), m, "MalformedTx");
        await reverts(call(bytesToHex(new Uint8Array(64).fill(0xff))), m, "MalformedTx");
        await reverts(call(bytesToHex(body.subarray(0, body.length - 1))), m, "MalformedTx");
        await reverts(call(bytesToHex(Uint8Array.from([...body, 0x12]))), m, "MalformedTx");
        await reverts(call(bytesToHex(Uint8Array.from([...body, 0x12, 0x05, 0x41]))), m, "MalformedTx");
        await reverts(call(bytesToHex(Uint8Array.from([...body, 0x1b]))), m, "MalformedTx"); // wire type 3
      });

      it("a body without the ML-DSA-87 extension (MissingPqcSignature)", async () => {
        const m = await fresh();
        const s = await linkProof(m, buyer, spare);
        const stripped = removeField(hexToBytes(s.proof.body), 1023);
        await reverts(
          m.write.linkAccount([A(buyer), bytesToHex(stripped), s.proof.authInfo, s.proof.classicalSig], from(spare)),
          m,
          "MissingPqcSignature",
        );
        await reverts(m.write.linkAccount([A(buyer), "0x", "0x", "0x"], from(spare)), m, "MissingPqcSignature");
      });

      it("a duplicated extension (DuplicatePqcSignature)", async () => {
        const m = await fresh();
        const s = await linkProof(m, buyer, spare);
        const body = hexToBytes(s.proof.body);
        const ext = extractField(body, 1023);
        await reverts(
          m.write.linkAccount(
            [A(buyer), bytesToHex(Uint8Array.from([...body, ...ext])), s.proof.authInfo, s.proof.classicalSig],
            from(spare),
          ),
          m,
          "DuplicatePqcSignature",
        );
      });
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("unlinkAccount", () => {
    it("anyone relays the owner's unlink: the key is cut off and latestAccount cleared", async () => {
      const m = await fresh();
      assert.equal(await m.read.latestAccount([A(buyer)]), A(buyerKey2));
      const s = await unlinkProof(m, buyer, buyerKey2);
      await viem.assertions.emitWithArgs(
        m.write.unlinkAccount([A(buyerKey2), A(buyer), ...proofArgs(s)], { account: RELAYER }),
        m,
        "AccountUnlinked",
        [A(buyer), A(buyerKey2), nativeTx(s)],
      );
      const info = await m.read.accounts([A(buyerKey2)]);
      assert.equal(info.owner, A(buyer));
      assert.equal(info.active, false);
      assert.equal(await m.read.latestAccount([A(buyer)]), ZERO);
      assert.equal((await m.read.accounts([A(buyerKey)])).active, true);
      assert.equal(await m.read.proofUsed([keccak256(s.signBytes)]), true);
      // The unlinked key can no longer act.
      const { listingId } = await listed({}, m);
      await revertsWith(run(P.buy(m, buyerKey2, { listingId, version: 1, value: QOR })), m, "AccountNotActive", [A(buyerKey2)]);
    });

    it("keeps latestAccount when another key is unlinked", async () => {
      const m = await fresh();
      await unlink(m, buyer, buyerKey);
      assert.equal(await m.read.latestAccount([A(buyer)]), A(buyerKey2));
    });

    it("refuses the wrong owner, a never-linked or inactive account, a wrong memo and a reused proof", async () => {
      const m = await fresh();
      const s = await unlinkProof(m, buyer2, buyerKey);
      await revertsWith(
        m.write.unlinkAccount([A(buyerKey), A(buyer2), ...proofArgs(s)], { account: RELAYER }),
        m,
        "NotAccountOwner",
        [A(buyerKey), A(buyer2)],
      );
      const never = await unlinkProof(m, buyer, spare);
      await revertsWith(m.write.unlinkAccount([A(spare), A(buyer), ...proofArgs(never)], { account: RELAYER }), m, "NotAccountOwner", [
        A(spare),
        A(buyer),
      ]);
      await revertsWith(m.write.unlinkAccount([ZERO, ZERO, ...proofArgs(never)], { account: RELAYER }), m, "NotAccountOwner", [
        ZERO,
        ZERO,
      ]);
      const linkInstead = await unlinkProof(m, buyer, buyerKey, linkMemo(A(buyerKey), m.address));
      await revertsWith(
        m.write.unlinkAccount([A(buyerKey), A(buyer), ...proofArgs(linkInstead)], { account: RELAYER }),
        m,
        "WrongMemo",
        [bytesToHex(toBytes(linkMemo(A(buyerKey), m.address))), bytesToHex(toBytes(unlinkMemo(A(buyerKey), m.address)))],
      );
      const forged = await unlinkProof(m, other, buyerKey);
      await revertsWith(
        m.write.unlinkAccount([A(buyerKey), A(buyer), ...proofArgs(forged)], { account: RELAYER }),
        m,
        "InvalidPqcSignature",
        [A(buyer)],
      );
      const { s: used } = await unlink(m, buyer, buyerKey);
      await revertsWith(m.write.unlinkAccount([A(buyerKey), A(buyer), ...proofArgs(used)], { account: RELAYER }), m, "AccountNotActive", [
        A(buyerKey),
      ]);
      // A burnt proof is refused before its memo is even read, whatever account it is relayed for.
      assert.equal(await m.read.proofUsed([keccak256(used.signBytes)]), true);
      await revertsWith(
        m.write.unlinkAccount([A(buyerKey2), A(buyer), ...proofArgs(used)], { account: RELAYER }),
        m,
        "ProofAlreadyUsed",
        [keccak256(used.signBytes)],
      );
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("signed intents", () => {
    it("consume the sender's nonce in order (WrongNonce)", async () => {
      const m = await fresh();
      assert.equal(await m.read.nonces([A(sellerKey)]), 0n);
      await revertsWith(run(P.setDeliverer(m, sellerKey, A(bot), true, { nonce: 1n })), m, "WrongNonce", [1n, 0n]);
      const p = await P.setDeliverer(m, sellerKey, A(bot), true);
      await p.send();
      assert.equal(await m.read.nonces([A(sellerKey)]), 1n);
      // The same signed intent cannot be replayed.
      await revertsWith(p.send(), m, "WrongNonce", [0n, 1n]);
      // Nonces are per Folio key.
      assert.equal(await m.read.nonces([A(sellerKey2)]), 0n);
      await run(P.setDeliverer(m, sellerKey2, A(bot), false));
      assert.equal(await m.read.nonces([A(sellerKey2)]), 1n);
    });

    it("a deadline must lie in (now, now + 1 hour]", async () => {
      const m = await fresh();
      let t = (await now()) + 100n;
      const expired = await P.setDeliverer(m, sellerKey, A(bot), true, { deadline: t });
      await networkHelpers.time.setNextBlockTimestamp(t);
      await revertsWith(expired.send(), m, "IntentExpired", [t, t]);

      t = (await now()) + 100n;
      const far = await P.setDeliverer(m, sellerKey, A(bot), true, { deadline: t + HOUR + 1n });
      await networkHelpers.time.setNextBlockTimestamp(t);
      await revertsWith(far.send(), m, "DeadlineTooFar", [t + HOUR + 1n, t + HOUR]);

      t = (await now()) + 100n;
      const edge = await P.setDeliverer(m, sellerKey, A(bot), true, { deadline: t + HOUR });
      await networkHelpers.time.setNextBlockTimestamp(t);
      await edge.send();
      assert.equal(await m.read.deliverers([A(seller), A(bot)]), true);
    });

    it("a signature must be exactly 4,627 bytes (InvalidSignatureLength)", async () => {
      const m = await fresh();
      for (const len of [0, 1, SIG_BYTES - 1, SIG_BYTES + 1, 2 * SIG_BYTES]) {
        const sig = bytesToHex(new Uint8Array(len).fill(7));
        await revertsWith(run(P.setDeliverer(m, sellerKey, A(bot), true, { sig })), m, "InvalidSignatureLength", [BigInt(len)]);
      }
    });

    it("refuses a random signature and a signature by another key (InvalidPqcSignature)", async () => {
      const m = await fresh();
      const random = bytesToHex(Uint8Array.from({ length: SIG_BYTES }, (_, i) => (i * 31 + 7) & 0xff));
      await badSig(P.setDeliverer(m, sellerKey, A(bot), true, { sig: random }), m, sellerKey);
      // The seller's other key signs sellerKey's intent: not sellerKey's registered key.
      await badSig(P.setDeliverer(m, sellerKey, A(bot), true, { signer: sellerKey2 }), m, sellerKey);
      // A real signature from the sender, bit-flipped.
      const good = await P.setDeliverer(m, sellerKey, A(bot), true);
      const flipped = hexToBytes(good.sig);
      flipped[100] ^= 0x01;
      await badSig(P.setDeliverer(m, sellerKey, A(bot), true, { sig: bytesToHex(flipped) }), m, sellerKey);
      await good.send();
    });

    it("binds the market, the sender, the action and the chain", async () => {
      const m = await fresh();
      const elsewhere = getAddress("0x00000000000000000000000000000000000F0110");
      const data = (e: IntentEnvelope) => intents.deliverer(e, { deliverer: A(bot), allowed: true });
      // Signed for another FolioMarket.
      await badSig(
        P.setDeliverer(m, sellerKey, A(bot), true, await signedFor(m, sellerKey, (e) => data({ ...e, market: elsewhere }))),
        m,
        sellerKey,
      );
      // Signed with another sender in the intent.
      await badSig(
        P.setDeliverer(m, sellerKey, A(bot), true, await signedFor(m, sellerKey, (e) => data({ ...e, sender: A(sellerKey2) }))),
        m,
        sellerKey,
      );
      // Another action with the same fields.
      await badSig(
        P.setDeliverer(m, sellerKey, A(bot), true, await signedFor(m, sellerKey, (e) => data(e).replace("deliverer|", "delivery|"))),
        m,
        sellerKey,
      );
      // Signed for another native chain.
      const e = await envelope(m, sellerKey);
      const vladi = await sign(sellerKey, data(e), "qorechain-vladi");
      await badSig(P.setDeliverer(m, sellerKey, A(bot), true, { nonce: e.nonce, deadline: e.deadline, sig: vladi }), m, sellerKey);
    });

    it("reads the sender's key from pqcKeyStatus and requires ML-DSA-87 of the right length", async () => {
      const m = await fresh();
      await pqc.keys.write.setAlgorithm([A(sellerKey), 2]);
      await revertsWith(run(P.setDeliverer(m, sellerKey, A(bot), true)), m, "UnsupportedKeyAlgorithm", [A(sellerKey), 2]);
      await pqc.keys.write.setKey([A(sellerKey), bytesToHex(sellerKey.pqc.publicKey.subarray(0, 1312))]);
      await revertsWith(run(P.setDeliverer(m, sellerKey, A(bot), true)), m, "UnexpectedPqcKey", [A(sellerKey), 1312n]);
      await pqc.keys.write.setKey([A(sellerKey), pub(sellerKey)]);
      await run(P.setDeliverer(m, sellerKey, A(bot), true));
    });

    describe("precompiles fail closed", () => {
      const scenarios: Array<[string, string, () => Promise<Hex>]> = [
        ["pqcKeyStatus is absent", PQC_KEY_STATUS, async () => "0x"],
        ["pqcVerify is absent", PQC_VERIFY, async () => "0x"],
        [
          "pqcKeyStatus answers with less than its ABI layout",
          PQC_KEY_STATUS,
          async () => (await publicClient.getCode({ address: (await viem.deployContract("BadPrecompile")).address }))!,
        ],
        [
          "pqcVerify answers with anything but one 32-byte bool",
          PQC_VERIFY,
          async () => (await publicClient.getCode({ address: (await viem.deployContract("BadPrecompile")).address }))!,
        ],
      ];
      for (const [name, address, code] of scenarios) {
        it(`when ${name} (PqcPrecompileUnavailable)`, async () => {
          const m = await fresh();
          const intent = await P.setDeliverer(m, sellerKey, A(bot), true);
          const s = await linkProof(m, buyer, spare);
          const replacement = await code();
          await networkHelpers.setCode(address, replacement);
          try {
            await reverts(intent.send(), m, "PqcPrecompileUnavailable");
            await reverts(m.write.linkAccount([A(buyer), ...proofArgs(s)], from(spare)), m, "PqcPrecompileUnavailable");
          } finally {
            await restorePrecompiles();
          }
          await intent.send();
          await m.write.linkAccount([A(buyer), ...proofArgs(s)], from(spare));
        });
      }
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("setDeliverer", () => {
    it("a seller's key allows and revokes a bot deliverer", async () => {
      const m = await fresh();
      assert.equal(await m.read.isDeliverer([A(seller), A(bot)]), false);
      await viem.assertions.emitWithArgs(run(P.setDeliverer(m, sellerKey, A(bot), true)), m, "DelivererSet", [
        A(seller),
        A(bot),
        true,
      ]);
      assert.equal(await m.read.deliverers([A(seller), A(bot)]), true);
      assert.equal(await m.read.isDeliverer([A(seller), A(bot)]), true);
      // For this seller only.
      assert.equal(await m.read.isDeliverer([A(buyer), A(bot)]), false);
      await viem.assertions.emitWithArgs(run(P.setDeliverer(m, sellerKey2, A(bot), false)), m, "DelivererSet", [
        A(seller),
        A(bot),
        false,
      ]);
      assert.equal(await m.read.isDeliverer([A(seller), A(bot)]), false);
    });

    it("isDeliverer is true for the seller's active keys, not for others' or unlinked ones", async () => {
      const m = await fresh();
      assert.equal(await m.read.isDeliverer([A(seller), A(sellerKey)]), true);
      assert.equal(await m.read.isDeliverer([A(seller), A(sellerKey2)]), true);
      assert.equal(await m.read.isDeliverer([A(seller), A(buyerKey)]), false);
      assert.equal(await m.read.isDeliverer([A(buyer), A(sellerKey)]), false);
      await unlink(m, seller, sellerKey2);
      assert.equal(await m.read.isDeliverer([A(seller), A(sellerKey2)]), false);
    });

    it("refuses a key-less or zero deliverer; revoking needs no key", async () => {
      const m = await fresh();
      await revertsWith(run(P.setDeliverer(m, sellerKey, A(keyless), true)), m, "PqcKeyNotRegistered", [A(keyless)]);
      await reverts(run(P.setDeliverer(m, sellerKey, ZERO, true)), m, "ZeroDeliverer");
      await run(P.setDeliverer(m, sellerKey, A(keyless), false));
    });

    it("only an active Folio key can set deliverers (AccountNotActive)", async () => {
      const m = await fresh();
      await revertsWith(run(P.setDeliverer(m, spare, A(bot), true)), m, "AccountNotActive", [A(spare)]);
    });

    it("an unlinked Folio key delivers for no one, even when a seller allowed it (AccountRevoked, NotDeliverer)", async () => {
      const { m, purchaseId } = await bought();
      // The bot runs on a Folio key of its operator (buyer2), and the seller allows it.
      await link(m, buyer2, bot);
      await run(P.setDeliverer(m, sellerKey, A(bot), true));
      assert.equal(await m.read.isDeliverer([A(seller), A(bot)]), true);
      // An active key of another owner, explicitly allowed, delivers.
      const f = { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 };
      const p = await P.deliver(m, bot, f);
      // The operator cuts the bot key off: it is no deliverer anywhere, though the flag stays.
      await unlink(m, buyer2, bot);
      assert.equal(await m.read.deliverers([A(seller), A(bot)]), true);
      assert.equal(await m.read.isDeliverer([A(seller), A(bot)]), false);
      await revertsWith(p.send(), m, "NotDeliverer", [A(bot), A(seller)]);
      // And it cannot be allowed again; revoking still works.
      await revertsWith(run(P.setDeliverer(m, sellerKey, A(bot), true)), m, "AccountRevoked", [A(bot)]);
      await run(P.setDeliverer(m, sellerKey, A(bot), false));
      assert.equal(await m.read.deliverers([A(seller), A(bot)]), false);
      // A seller key unlinked by the seller is cut off the same way.
      await run(P.setDeliverer(m, sellerKey, A(sellerKey2), true));
      await unlink(m, seller, sellerKey2);
      assert.equal(await m.read.isDeliverer([A(seller), A(sellerKey2)]), false);
      await revertsWith(run(P.deliver(m, sellerKey2, f)), m, "NotDeliverer", [A(sellerKey2), A(seller)]);
    });

    it("the signature binds the deliverer and the flag", async () => {
      const m = await fresh();
      await badSig(
        P.setDeliverer(m, sellerKey, A(bot), true, await signedFor(m, sellerKey, (e) => intents.deliverer(e, { deliverer: A(bot), allowed: false }))),
        m,
        sellerKey,
      );
      await badSig(
        P.setDeliverer(m, sellerKey, A(bot), true, await signedFor(m, sellerKey, (e) => intents.deliverer(e, { deliverer: A(spare), allowed: true }))),
        m,
        sellerKey,
      );
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("createListing", () => {
    it("creates a listing sold by the key's owner, with version 1", async () => {
      const m = await fresh();
      const input = terms({ supply: 5 });
      const p = await P.createListing(m, sellerKey, input);
      const { result } = await m.simulate.createListing([input, p.env.nonce, p.env.deadline, p.sig], from(sellerKey));
      assert.equal(result, 1n);
      const events = await eventsOf(m, await p.send());
      const t = await now();
      assert.deepEqual(
        events.map((e) => [e.eventName, e.args]),
        [
          ["ListingCreated", { listingId: 1n, seller: A(seller), price: QOR, metaHash: input.metaHash }],
          [
            "VersionPublished",
            { listingId: 1n, version: 1, contentRoot: input.contentRoot, keyCommitment: input.keyCommitment, metaHash: input.metaHash },
          ],
        ],
      );
      assert.deepEqual(await m.read.getListing([1n]), {
        seller: A(seller),
        price: QOR,
        version: 1,
        supply: 5,
        sold: 0,
        deliveryWindow: 3600,
        disputeWindow: 3 * 86_400,
        arbiter: A(arbiter),
        active: true,
        createdAt: t,
      });
      assert.deepEqual(await m.read.getVersion([1n, 1]), {
        contentRoot: input.contentRoot,
        keyCommitment: input.keyCommitment,
        metaHash: input.metaHash,
        publishedAt: t,
      });
      assert.equal(await m.read.listingCount(), 1n);
      assert.equal(await m.read.nonces([A(sellerKey)]), 1n);
      // Another key of the same owner lists for the same seller.
      await run(P.createListing(m, sellerKey2, terms({ price: 0n, disputeWindow: 0, arbiter: ZERO })));
      assert.equal((await m.read.getListing([2n])).seller, A(seller));
      assert.equal((await m.read.stats())[0], 2n);
    });

    it("accepts the window bounds and refuses windows outside them", async () => {
      const m = await fresh();
      const W = 7 * 86_400;
      await revertsWith(run(P.createListing(m, sellerKey, terms({ deliveryWindow: 59 }))), m, "DeliveryWindowOutOfRange", [59n, 60n, BigInt(W)]);
      await revertsWith(run(P.createListing(m, sellerKey, terms({ deliveryWindow: W + 1 }))), m, "DeliveryWindowOutOfRange", [
        BigInt(W + 1),
        60n,
        BigInt(W),
      ]);
      await revertsWith(run(P.createListing(m, sellerKey, terms({ disputeWindow: 30 * 86_400 + 1 }))), m, "DisputeWindowTooLong", [
        BigInt(30 * 86_400 + 1),
        BigInt(30 * 86_400),
      ]);
      await run(P.createListing(m, sellerKey, terms({ deliveryWindow: 60 })));
      await run(P.createListing(m, sellerKey, terms({ deliveryWindow: W, disputeWindow: 30 * 86_400 })));
      assert.equal(await m.read.listingCount(), 2n);
    });

    it("a dispute window needs an arbiter who is not the seller; hashes must be nonzero", async () => {
      const m = await fresh();
      await reverts(run(P.createListing(m, sellerKey, terms({ arbiter: ZERO }))), m, "DisputeWindowWithoutArbiter");
      await revertsWith(run(P.createListing(m, sellerKey, terms({ arbiter: A(seller) }))), m, "ArbiterIsSeller", [A(seller)]);
      await revertsWith(run(P.createListing(m, sellerKey, terms({ arbiter: A(seller), disputeWindow: 0 }))), m, "ArbiterIsSeller", [
        A(seller),
      ]);
      // The arbiter must be an owner address: a Folio key could never resolve.
      await revertsWith(run(P.createListing(m, sellerKey, terms({ arbiter: A(arbiterKey) }))), m, "ArbiterIsLinkedAccount", [
        A(arbiterKey),
      ]);
      for (const k of ["contentRoot", "keyCommitment", "metaHash"] as const) {
        await reverts(run(P.createListing(m, sellerKey, terms({ [k]: ZERO32 }))), m, "ZeroHash");
      }
      // No dispute window, no arbiter: released at delivery.
      await run(P.createListing(m, sellerKey, terms({ arbiter: ZERO, disputeWindow: 0 })));
    });

    it("only an active Folio key can list (AccountNotActive)", async () => {
      const m = await fresh();
      await revertsWith(run(P.createListing(m, keyless, terms())), m, "AccountNotActive", [A(keyless)]);
    });

    it("the signature binds every term", async () => {
      const m = await fresh();
      const base = terms();
      const changes: Partial<ListingInput>[] = [
        { price: QOR + 1n },
        { supply: 1 },
        { deliveryWindow: 3601 },
        { disputeWindow: 86_400 },
        { arbiter: A(buyer2) },
        { contentRoot: h("other") },
        { keyCommitment: h("other") },
        { metaHash: h("other") },
      ];
      for (const change of changes) {
        const o = await signedFor(m, sellerKey, (e) => intents.list(e, base));
        await badSig(P.createListing(m, sellerKey, { ...base, ...change }, o), m, sellerKey);
      }
      await run(P.createListing(m, sellerKey, base));
    });

    it("views refuse unknown listings and versions", async () => {
      const m = await fresh();
      await revertsWith(m.read.getListing([1n]), m, "UnknownListing", [1n]);
      await revertsWith(m.read.getListing([0n]), m, "UnknownListing", [0n]);
      await revertsWith(m.read.activePurchase([1n, A(buyer)]), m, "UnknownListing", [1n]);
      const { listingId } = await listed({}, m);
      await revertsWith(m.read.getListing([listingId + 1n]), m, "UnknownListing", [listingId + 1n]);
      await revertsWith(m.read.getVersion([listingId, 0]), m, "UnknownVersion", [listingId, 0]);
      await revertsWith(m.read.getVersion([listingId, 2]), m, "UnknownVersion", [listingId, 2]);
      await revertsWith(m.read.getVersion([99n, 1]), m, "UnknownListing", [99n]);
      await revertsWith(m.read.activePurchase([99n, A(buyer)]), m, "UnknownListing", [99n]);
      // A known listing nobody bought: no live purchase.
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), 0n);
      // Version 2 exists once it is published.
      await run(P.publishVersion(m, sellerKey, { listingId, ...V2 }));
      assert.equal((await m.read.getVersion([listingId, 2])).contentRoot, V2.contentRoot);
      await revertsWith(m.read.getVersion([listingId, 3]), m, "UnknownVersion", [listingId, 3]);
    });

    it("getPurchase refuses unknown purchases (UnknownPurchase)", async () => {
      const { m, purchaseId } = await bought();
      for (const id of [0n, purchaseId + 1n, 2n ** 64n]) {
        await revertsWith(m.read.getPurchase([id]), m, "UnknownPurchase", [id]);
      }
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Paid);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("updateListing", () => {
    it("a seller's key changes price, supply and whether the listing sells", async () => {
      const { m, listingId } = await listed();
      await viem.assertions.emitWithArgs(
        run(P.updateListing(m, sellerKey2, { listingId, price: 2n * QOR, supply: 10, active: false })),
        m,
        "ListingUpdated",
        [listingId, 2n * QOR, 10, false],
      );
      const l = await m.read.getListing([listingId]);
      assert.equal(l.price, 2n * QOR);
      assert.equal(l.supply, 10);
      assert.equal(l.active, false);
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 1, value: 2n * QOR })), m, "ListingInactive", [listingId]);
      await run(P.updateListing(m, sellerKey, { listingId, price: 2n * QOR, supply: 10, active: true }));
      await run(P.buy(m, buyerKey, { listingId, version: 1, value: 2n * QOR }));
    });

    it("only the seller's keys may update; the listing must exist", async () => {
      const { m, listingId } = await listed();
      await revertsWith(run(P.updateListing(m, buyerKey, { listingId, price: 1n, supply: 0, active: true })), m, "NotSeller", [
        A(buyerKey),
        A(seller),
      ]);
      await revertsWith(run(P.updateListing(m, sellerKey, { listingId: 99n, price: 1n, supply: 0, active: true })), m, "UnknownListing", [
        99n,
      ]);
      await revertsWith(run(P.updateListing(m, spare, { listingId, price: 1n, supply: 0, active: true })), m, "AccountNotActive", [
        A(spare),
      ]);
    });

    it("supply can never drop below the live purchases (SupplyBelowSold)", async () => {
      const { m, listingId } = await listed({ supply: 3 });
      await run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR }));
      await run(P.buy(m, buyer2Key, { listingId, version: 1, value: QOR }));
      await revertsWith(run(P.updateListing(m, sellerKey, { listingId, price: QOR, supply: 1, active: true })), m, "SupplyBelowSold", [
        1,
        2,
      ]);
      await run(P.updateListing(m, sellerKey, { listingId, price: QOR, supply: 2, active: true }));
      await run(P.updateListing(m, sellerKey, { listingId, price: QOR, supply: 0, active: true }));
    });

    it("live purchases keep the price they paid", async () => {
      const { m, listingId, purchaseId } = await bought();
      await run(P.updateListing(m, sellerKey, { listingId, price: 5n * QOR, supply: 0, active: true }));
      assert.equal((await m.read.getPurchase([purchaseId])).price, QOR);
      await run(P.cancel(m, sellerKey, purchaseId));
      assert.equal(await m.read.credit([A(buyer)]), QOR);
    });

    it("the signature binds listingId, price, supply and active", async () => {
      const { m, listingId } = await listed();
      await listed({}, m);
      const base = { listingId, price: QOR, supply: 4, active: true };
      for (const change of [{ listingId: listingId + 1n }, { price: QOR - 1n }, { supply: 5 }, { active: false }]) {
        const o = await signedFor(m, sellerKey, (e) => intents.update(e, base));
        await badSig(P.updateListing(m, sellerKey, { ...base, ...change }, o), m, sellerKey);
      }
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("publishVersion", () => {
    it("publishes version 2; buyers must then sign for it", async () => {
      const { m, listingId } = await listed();
      const p = await P.publishVersion(m, sellerKey2, { listingId, ...V2 });
      const { result } = await m.simulate.publishVersion(
        [listingId, V2.contentRoot, V2.keyCommitment, V2.metaHash, p.env.nonce, p.env.deadline, p.sig],
        from(sellerKey2),
      );
      assert.equal(result, 2);
      await viem.assertions.emitWithArgs(p.send(), m, "VersionPublished", [listingId, 2, V2.contentRoot, V2.keyCommitment, V2.metaHash]);
      assert.equal((await m.read.getListing([listingId])).version, 2);
      assert.deepEqual(await m.read.getVersion([listingId, 2]), { ...V2, publishedAt: await now() });
      assert.equal((await m.read.getVersion([listingId, 1])).contentRoot, h("content-v1"));
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR })), m, "VersionMismatch", [1, 2]);
      await run(P.buy(m, buyerKey, { listingId, version: 2, value: QOR }));
      assert.equal((await m.read.getPurchase([1n])).version, 2);
    });

    it("only the seller's keys; nonzero hashes; an existing listing", async () => {
      const { m, listingId } = await listed();
      await revertsWith(run(P.publishVersion(m, buyerKey, { listingId, ...V2 })), m, "NotSeller", [A(buyerKey), A(seller)]);
      for (const k of ["contentRoot", "keyCommitment", "metaHash"] as const) {
        await reverts(run(P.publishVersion(m, sellerKey, { listingId, ...V2, [k]: ZERO32 })), m, "ZeroHash");
      }
      await revertsWith(run(P.publishVersion(m, sellerKey, { listingId: 7n, ...V2 })), m, "UnknownListing", [7n]);
    });

    it("the signature binds every field", async () => {
      const { m, listingId } = await listed();
      await listed({}, m);
      const base = { listingId, ...V2 };
      for (const change of [{ listingId: listingId + 1n }, { contentRoot: h("x") }, { keyCommitment: h("x") }, { metaHash: h("x") }]) {
        const o = await signedFor(m, sellerKey, (e) => intents.version(e, base));
        await badSig(P.publishVersion(m, sellerKey, { ...base, ...change }, o), m, sellerKey);
      }
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("buy", () => {
    it("escrows the exact price and records the purchase for the key that bought", async () => {
      const { m, listingId, input } = await listed({ supply: 2 });
      const p = await P.buy(m, buyerKey, { listingId, version: 1, value: QOR });
      const { result } = await m.simulate.buy([listingId, 1, p.env.nonce, p.env.deadline, p.sig], { account: A(buyerKey), value: QOR });
      assert.equal(result, 1n);
      await viem.assertions.emitWithArgs(p.send(), m, "Purchased", [1n, listingId, A(buyer), A(buyerKey), A(seller), QOR, 1]);
      const t = await now();
      assert.deepEqual(await m.read.getPurchase([1n]), {
        listingId,
        buyer: A(buyer),
        recipient: A(buyerKey),
        seller: A(seller),
        price: input.price,
        version: 1,
        status: Status.Paid,
        paidAt: t,
        deliveredAt: 0n,
        deliverer: ZERO,
        envelopeHash: ZERO32,
        buyerBps: 0,
      });
      assert.equal(await publicClient.getBalance({ address: m.address }), QOR);
      assert.equal((await m.read.getListing([listingId])).sold, 1);
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), 1n);
      assert.deepEqual(await m.read.stats(), [1n, 1n, QOR, 0n]);
    });

    it("a free listing is bought with no value", async () => {
      const { m, listingId } = await listed({ price: 0n, disputeWindow: 0, arbiter: ZERO });
      await run(P.buy(m, buyerKey, { listingId, version: 1, value: 0n }));
      assert.equal((await m.read.getPurchase([1n])).price, 0n);
      await revertsWith(run(P.buy(m, buyer2Key, { listingId, version: 1, value: 1n })), m, "PriceMismatch", [0n, 1n]);
    });

    it("msg.value must equal the price (PriceMismatch)", async () => {
      const { m, listingId } = await listed();
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR - 1n })), m, "PriceMismatch", [QOR, QOR - 1n]);
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR + 1n })), m, "PriceMismatch", [QOR, QOR + 1n]);
    });

    it("the signature binds the price: it does not survive a price change, nor another listing or version", async () => {
      const { m, listingId } = await listed();
      const o = await signedFor(m, buyerKey, (e) => intents.buy(e, { listingId, price: QOR, version: 1 }));
      await run(P.updateListing(m, sellerKey, { listingId, price: 2n * QOR, supply: 0, active: true }));
      await badSig(P.buy(m, buyerKey, { listingId, version: 1, value: 2n * QOR }, o), m, buyerKey);

      const { listingId: second } = await listed({ price: 2n * QOR }, m);
      const o2 = await signedFor(m, buyerKey, (e) => intents.buy(e, { listingId, price: 2n * QOR, version: 1 }));
      await badSig(P.buy(m, buyerKey, { listingId: second, version: 1, value: 2n * QOR }, o2), m, buyerKey);

      await run(P.publishVersion(m, sellerKey, { listingId: second, ...V2 }));
      const o3 = await signedFor(m, buyerKey, (e) => intents.buy(e, { listingId: second, price: 2n * QOR, version: 1 }));
      await badSig(P.buy(m, buyerKey, { listingId: second, version: 2, value: 2n * QOR }, o3), m, buyerKey);
    });

    it("refuses a version other than the current one (VersionMismatch)", async () => {
      const { m, listingId } = await listed();
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 2, value: QOR })), m, "VersionMismatch", [2, 1]);
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 0, value: QOR })), m, "VersionMismatch", [0, 1]);
    });

    it("refuses a sold-out listing (SoldOut)", async () => {
      const { m, listingId } = await listed({ supply: 1 });
      await run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR }));
      await revertsWith(run(P.buy(m, buyer2Key, { listingId, version: 1, value: QOR })), m, "SoldOut", [listingId, 1]);
    });

    it("one live purchase per buyer and listing, from any of the buyer's keys (AlreadyPurchased)", async () => {
      const { m, listingId, purchaseId } = await bought();
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR })), m, "AlreadyPurchased", [listingId, purchaseId]);
      await revertsWith(run(P.buy(m, buyerKey2, { listingId, version: 1, value: QOR })), m, "AlreadyPurchased", [listingId, purchaseId]);
      // Another buyer is fine.
      await run(P.buy(m, buyer2Key, { listingId, version: 1, value: QOR }));
    });

    it("the seller and the arbiter cannot buy (SelfPurchase, BuyerIsArbiter)", async () => {
      const { m, listingId } = await listed();
      await revertsWith(run(P.buy(m, sellerKey2, { listingId, version: 1, value: QOR })), m, "SelfPurchase", [A(seller)]);
      await revertsWith(run(P.buy(m, arbiterKey, { listingId, version: 1, value: QOR })), m, "BuyerIsArbiter", [A(arbiter)]);
    });

    it("refuses unknown listings and unlinked keys", async () => {
      const { m } = await listed();
      await revertsWith(run(P.buy(m, buyerKey, { listingId: 5n, version: 1, value: QOR })), m, "UnknownListing", [5n]);
      await revertsWith(run(P.buy(m, spare, { listingId: 1n, version: 1, value: QOR })), m, "AccountNotActive", [A(spare)]);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("deliver", () => {
    it("the seller's key delivers the first licence: Delivered, the dispute window starts", async () => {
      const { m, purchaseId, hash, deliveredAt } = await delivered();
      const events = await eventsOf(m, hash);
      assert.deepEqual(
        events.map((e) => [e.eventName, e.args]),
        [
          [
            "Delivered",
            { purchaseId, recipient: A(buyerKey), deliverer: A(sellerKey), version: 1, envelopeHash: ENV1, first: true },
          ],
        ],
      );
      const p = await m.read.getPurchase([purchaseId]);
      assert.equal(p.status, Status.Delivered);
      assert.equal(p.deliveredAt, deliveredAt);
      assert.equal(p.deliverer, A(sellerKey));
      assert.equal(p.envelopeHash, ENV1);
      assert.equal(p.version, 1);
      assert.equal(p.recipient, A(buyerKey));
      assert.equal(await m.read.credit([A(seller)]), 0n);
      assert.equal((await m.read.stats())[3], 1n);
    });

    it("the first delivery may go to any active key of the buyer", async () => {
      const { m, purchaseId } = await bought();
      await run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey2), version: 1, envelopeHash: ENV1 }));
      const p = await m.read.getPurchase([purchaseId]);
      assert.equal(p.status, Status.Delivered);
      assert.equal(p.recipient, A(buyerKey)); // the key that bought
    });

    it("an allowed bot delivers; a revoked bot, the buyer and an unlinked seller key cannot (NotDeliverer)", async () => {
      const { m, purchaseId } = await bought();
      const f = { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 };
      await revertsWith(run(P.deliver(m, bot, f)), m, "NotDeliverer", [A(bot), A(seller)]);
      await revertsWith(run(P.deliver(m, buyerKey, f)), m, "NotDeliverer", [A(buyerKey), A(seller)]);
      await run(P.setDeliverer(m, sellerKey, A(bot), true));
      await viem.assertions.emitWithArgs(run(P.deliver(m, bot, f)), m, "Delivered", [purchaseId, A(buyerKey), A(bot), 1, ENV1, true]);
      assert.equal((await m.read.getPurchase([purchaseId])).deliverer, A(bot));
      await run(P.setDeliverer(m, sellerKey, A(bot), false));
      await revertsWith(run(P.deliver(m, bot, f)), m, "NotDeliverer", [A(bot), A(seller)]);
      await unlink(m, seller, sellerKey2);
      await revertsWith(run(P.deliver(m, sellerKey2, f)), m, "NotDeliverer", [A(sellerKey2), A(seller)]);
    });

    it("the recipient must be an active key of the buyer (RecipientNotBuyerAccount)", async () => {
      const { m, purchaseId } = await bought();
      await unlink(m, buyer, buyerKey2);
      for (const r of [sellerKey, buyer2Key, spare, buyerKey2]) {
        await revertsWith(
          run(P.deliver(m, sellerKey, { purchaseId, recipient: A(r), version: 1, envelopeHash: ENV1 })),
          m,
          "RecipientNotBuyerAccount",
          [A(r), A(buyer)],
        );
      }
      await revertsWith(
        run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyer), version: 1, envelopeHash: ENV1 })),
        m,
        "RecipientNotBuyerAccount",
        [A(buyer), A(buyer)],
      );
    });

    it("releases at once when the listing has no dispute window", async () => {
      const { m, purchaseId, hash } = await delivered({ disputeWindow: 0, arbiter: ZERO });
      const events = await eventsOf(m, hash);
      assert.deepEqual(
        events.map((e) => e.eventName),
        ["Delivered", "Released"],
      );
      assert.deepEqual(events[1].args, { purchaseId, amount: QOR });
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Released);
      assert.equal(await m.read.credit([A(seller)]), QOR);
    });

    it("accepts the first delivery up to the last second of the delivery window", async () => {
      const { m, purchaseId } = await bought();
      const paidAt = (await m.read.getPurchase([purchaseId])).paidAt;
      const closes = paidAt + 3600n;
      const p = await P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }, { deadline: closes + 600n });
      await networkHelpers.time.setNextBlockTimestamp(closes);
      await p.send();
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Delivered);
    });

    it("refuses the first delivery after the delivery window (DeliveryWindowClosed)", async () => {
      const { m, purchaseId } = await bought();
      const paidAt = (await m.read.getPurchase([purchaseId])).paidAt;
      const closes = paidAt + 3600n;
      const p = await P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }, { deadline: closes + 600n });
      await networkHelpers.time.setNextBlockTimestamp(closes + 1n);
      await revertsWith(p.send(), m, "DeliveryWindowClosed", [purchaseId, closes]);
    });

    it("checks the version range: never newer than published, never older than delivered", async () => {
      const { m, listingId, purchaseId } = await bought();
      const f = { purchaseId, recipient: A(buyerKey), envelopeHash: ENV1 };
      await revertsWith(run(P.deliver(m, sellerKey, { ...f, version: 2 })), m, "VersionNotPublished", [2, 1]);
      await revertsWith(run(P.deliver(m, sellerKey, { ...f, version: 0 })), m, "VersionTooOld", [0, 1]);
      await run(P.publishVersion(m, sellerKey, { listingId, ...V2 }));
      // The first delivery may already carry the newer version.
      await run(P.deliver(m, sellerKey, { ...f, version: 2 }));
      assert.equal((await m.read.getPurchase([purchaseId])).version, 2);
      await revertsWith(run(P.deliver(m, sellerKey, { ...f, version: 1 })), m, "VersionTooOld", [1, 2]);
    });

    it("redelivers to the buyer's other keys and after a new version (first = false)", async () => {
      const { m, listingId, purchaseId, deliveredAt } = await delivered();
      await viem.assertions.emitWithArgs(
        run(P.deliver(m, sellerKey2, { purchaseId, recipient: A(buyerKey2), version: 1, envelopeHash: ENV2 })),
        m,
        "Delivered",
        [purchaseId, A(buyerKey2), A(sellerKey2), 1, ENV2, false],
      );
      // A key linked after the purchase (a new device, or a recovery) gets the licence too.
      await link(m, buyer, spare);
      await run(P.deliver(m, sellerKey, { purchaseId, recipient: A(spare), version: 1, envelopeHash: h("env-spare") }));
      await run(P.publishVersion(m, sellerKey, { listingId, ...V2 }));
      await viem.assertions.emitWithArgs(
        run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 2, envelopeHash: h("env-v2") })),
        m,
        "Delivered",
        [purchaseId, A(buyerKey), A(sellerKey), 2, h("env-v2"), false],
      );
      const p = await m.read.getPurchase([purchaseId]);
      assert.equal(p.version, 2);
      assert.equal(p.status, Status.Delivered);
      // The first delivery's record stays.
      assert.equal(p.deliverer, A(sellerKey));
      assert.equal(p.envelopeHash, ENV1);
      assert.equal(p.deliveredAt, deliveredAt);
      assert.equal((await m.read.stats())[3], 1n);
    });

    it("redelivers while Disputed, Released or Resolved below 100%", async () => {
      const f = (purchaseId: bigint) => ({ purchaseId, recipient: A(buyerKey2), version: 1, envelopeHash: ENV2 });
      const d = await disputed();
      await run(P.deliver(d.m, sellerKey, f(d.purchaseId)));
      await run(P.resolve(d.m, arbiterKey, { purchaseId: d.purchaseId, buyerBps: 9_999 }));
      await run(P.deliver(d.m, sellerKey, f(d.purchaseId)));
      const c = await delivered();
      await run(P.confirm(c.m, buyerKey, c.purchaseId));
      await run(P.deliver(c.m, sellerKey, f(c.purchaseId)));
    });

    it("never after a refund or a full refund by the arbiter (NotDeliverable)", async () => {
      const d = await disputed();
      await run(P.resolve(d.m, arbiterKey, { purchaseId: d.purchaseId, buyerBps: 10_000 }));
      await revertsWith(
        run(P.deliver(d.m, sellerKey, { purchaseId: d.purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV2 })),
        d.m,
        "NotDeliverable",
        [d.purchaseId, Status.Resolved],
      );
      const c = await delivered();
      await run(P.cancel(c.m, sellerKey, c.purchaseId));
      await revertsWith(
        run(P.deliver(c.m, sellerKey, { purchaseId: c.purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV2 })),
        c.m,
        "NotDeliverable",
        [c.purchaseId, Status.Refunded],
      );
    });

    it("refuses a zero envelope hash and an unknown purchase", async () => {
      const { m, purchaseId } = await bought();
      await reverts(run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ZERO32 })), m, "ZeroHash");
      await revertsWith(
        run(P.deliver(m, sellerKey, { purchaseId: 42n, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 })),
        m,
        "UnknownPurchase",
        [42n],
      );
    });

    it("the signature binds the purchase, the recipient, the version and the envelope hash", async () => {
      const { m, listingId, purchaseId } = await bought();
      const { listingId: second } = await listed({}, m);
      await run(P.buy(m, buyerKey, { listingId: second, version: 1, value: QOR }));
      await run(P.publishVersion(m, sellerKey, { listingId, ...V2 }));
      const base = { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 };
      const changes = [{ purchaseId: purchaseId + 1n }, { recipient: A(buyerKey2) }, { version: 2 }, { envelopeHash: ENV2 }];
      for (const change of changes) {
        const o = await signedFor(m, sellerKey, (e) => intents.deliver(e, base));
        await badSig(P.deliver(m, sellerKey, { ...base, ...change }, o), m, sellerKey);
      }
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("confirm", () => {
    it("the buyer's key confirms: Released, the seller is credited", async () => {
      const { m, purchaseId } = await delivered();
      const events = await eventsOf(m, await run(P.confirm(m, buyerKey, purchaseId)));
      assert.deepEqual(
        events.map((e) => [e.eventName, e.args]),
        [
          ["Confirmed", { purchaseId }],
          ["Released", { purchaseId, amount: QOR }],
        ],
      );
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Released);
      assert.equal(await m.read.credit([A(seller)]), QOR);
      // The copy stays sold and the buyer keeps the live purchase.
      assert.equal(await m.read.activePurchase([1n, A(buyer)]), purchaseId);
    });

    it("any active key of the buyer, nobody else (NotBuyer)", async () => {
      const { m, purchaseId } = await delivered();
      await revertsWith(run(P.confirm(m, sellerKey, purchaseId)), m, "NotBuyer", [A(sellerKey), A(buyer)]);
      await revertsWith(run(P.confirm(m, buyer2Key, purchaseId)), m, "NotBuyer", [A(buyer2Key), A(buyer)]);
      await revertsWith(run(P.confirm(m, spare, purchaseId)), m, "AccountNotActive", [A(spare)]);
      await run(P.confirm(m, buyerKey2, purchaseId));
    });

    it("only a Delivered purchase (NotDelivered)", async () => {
      const { m, purchaseId } = await bought();
      await revertsWith(run(P.confirm(m, buyerKey, purchaseId)), m, "NotDelivered", [purchaseId, Status.Paid]);
      await run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }));
      await run(P.confirm(m, buyerKey, purchaseId));
      await revertsWith(run(P.confirm(m, buyerKey, purchaseId)), m, "NotDelivered", [purchaseId, Status.Released]);
      await revertsWith(run(P.confirm(m, buyerKey, 9n)), m, "UnknownPurchase", [9n]);
    });

    it("the signature binds the purchase id", async () => {
      const { m, purchaseId } = await delivered();
      const o = await signedFor(m, buyerKey, (e) => intents.confirm(e, { purchaseId: purchaseId + 1n }));
      await badSig(P.confirm(m, buyerKey, purchaseId, o), m, buyerKey);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("dispute", () => {
    it("the buyer disputes within the window: Disputed", async () => {
      const { m, purchaseId } = await delivered();
      const reason = h("pages 10-20 are missing");
      await viem.assertions.emitWithArgs(run(P.dispute(m, buyerKey2, { purchaseId, reasonHash: reason })), m, "Disputed", [
        purchaseId,
        reason,
      ]);
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Disputed);
    });

    it("a listing without an arbiter cannot be disputed (NoArbiter)", async () => {
      const { m, listingId, purchaseId } = await delivered({ disputeWindow: 0, arbiter: ZERO });
      await revertsWith(run(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") })), m, "NoArbiter", [listingId]);
    });

    it("accepts a dispute in the last second of the window", async () => {
      const { m, purchaseId, deliveredAt } = await delivered();
      const closes = deliveredAt + 3n * DAY;
      const p = await P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") }, { deadline: closes + 600n });
      await networkHelpers.time.setNextBlockTimestamp(closes - 1n);
      await p.send();
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Disputed);
    });

    it("refuses a dispute once the window closed (DisputeWindowClosed)", async () => {
      const { m, purchaseId, deliveredAt } = await delivered();
      const closes = deliveredAt + 3n * DAY;
      const p = await P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") }, { deadline: closes + 600n });
      await networkHelpers.time.setNextBlockTimestamp(closes);
      await revertsWith(p.send(), m, "DisputeWindowClosed", [purchaseId, closes]);
    });

    it("only the buyer, only a Delivered purchase", async () => {
      const { m, purchaseId } = await bought();
      await revertsWith(run(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") })), m, "NotDelivered", [purchaseId, Status.Paid]);
      await run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }));
      await revertsWith(run(P.dispute(m, sellerKey, { purchaseId, reasonHash: h("r") })), m, "NotBuyer", [A(sellerKey), A(buyer)]);
      await revertsWith(run(P.dispute(m, arbiterKey, { purchaseId, reasonHash: h("r") })), m, "NotBuyer", [A(arbiterKey), A(buyer)]);
      await run(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") }));
      await revertsWith(run(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") })), m, "NotDelivered", [
        purchaseId,
        Status.Disputed,
      ]);
    });

    it("the signature binds the purchase id and the reason", async () => {
      const { m, purchaseId } = await delivered();
      const o = await signedFor(m, buyerKey, (e) => intents.dispute(e, { purchaseId, reasonHash: h("a") }));
      await badSig(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("b") }, o), m, buyerKey);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("resolve", () => {
    it("the arbiter splits the price: buyer price * bps / 10000, seller the rest", async () => {
      const { m, listingId, purchaseId } = await disputed();
      await viem.assertions.emitWithArgs(run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 2_500 })), m, "Resolved", [
        purchaseId,
        2_500,
      ]);
      const p = await m.read.getPurchase([purchaseId]);
      assert.equal(p.status, Status.Resolved);
      assert.equal(p.buyerBps, 2_500);
      assert.equal(await m.read.credit([A(buyer)]), QOR / 4n);
      assert.equal(await m.read.credit([A(seller)]), (3n * QOR) / 4n);
      // A partial refund keeps the licence: the copy stays sold.
      assert.equal((await m.read.getListing([listingId])).sold, 1);
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), purchaseId);
    });

    it("rounds the buyer's share down; nothing is lost", async () => {
      const { m, purchaseId } = await disputed({ price: 10_001n });
      await run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 3_333 }));
      assert.equal(await m.read.credit([A(buyer)]), 3_333n);
      assert.equal(await m.read.credit([A(seller)]), 6_668n);
    });

    it("0 bps pays the seller everything", async () => {
      const { m, purchaseId } = await disputed();
      await run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 0 }));
      assert.equal(await m.read.credit([A(buyer)]), 0n);
      assert.equal(await m.read.credit([A(seller)]), QOR);
    });

    it("10000 bps refunds the buyer in full and frees the copy", async () => {
      const { m, listingId, purchaseId } = await disputed({ supply: 1 });
      await run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 10_000 }));
      assert.equal(await m.read.credit([A(buyer)]), QOR);
      assert.equal(await m.read.credit([A(seller)]), 0n);
      assert.equal((await m.read.getListing([listingId])).sold, 0);
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), 0n);
      await run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR }));
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), purchaseId + 1n);
    });

    it("splits the largest price (2^128 - 1 wei) without overflow", async () => {
      const MAX = 2n ** 128n - 1n;
      const m = await fresh();
      await networkHelpers.setBalance(A(buyerKey), 2n * MAX);
      const { listingId } = await listed({ price: MAX }, m);
      const purchaseId = await run(P.buy(m, buyerKey, { listingId, version: 1, value: MAX })).then(() => m.read.purchaseCount());
      await run(P.deliver(m, sellerKey, { purchaseId, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }));
      await run(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") }));
      assert.equal(await publicClient.getBalance({ address: m.address }), MAX);
      await run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 9_999 }));
      const toBuyer = (MAX * 9_999n) / 10_000n;
      assert.equal(await m.read.credit([A(buyer)]), toBuyer);
      assert.equal(await m.read.credit([A(seller)]), MAX - toBuyer);
      assert.deepEqual(await m.read.stats(), [1n, 1n, MAX, 1n]);
    });

    it("refuses more than 10,000 bps (BpsOutOfRange)", async () => {
      const { m, purchaseId } = await disputed();
      await revertsWith(run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 10_001 })), m, "BpsOutOfRange", [10_001n]);
      await revertsWith(run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 65_535 })), m, "BpsOutOfRange", [65_535n]);
    });

    it("only an active key of the listing's arbiter, only a Disputed purchase", async () => {
      const { m, purchaseId } = await delivered();
      await revertsWith(run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 5_000 })), m, "NotDisputed", [purchaseId, Status.Delivered]);
      await run(P.dispute(m, buyerKey, { purchaseId, reasonHash: h("r") }));
      await revertsWith(run(P.resolve(m, sellerKey, { purchaseId, buyerBps: 0 })), m, "NotArbiter", [A(sellerKey), A(arbiter)]);
      await revertsWith(run(P.resolve(m, buyerKey, { purchaseId, buyerBps: 10_000 })), m, "NotArbiter", [A(buyerKey), A(arbiter)]);
      await unlink(m, arbiter, arbiterKey);
      await revertsWith(run(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 5_000 })), m, "AccountNotActive", [A(arbiterKey)]);
      // The arbiter links a new key and resolves.
      await link(m, arbiter, spare);
      await run(P.resolve(m, spare, { purchaseId, buyerBps: 5_000 }));
      await revertsWith(run(P.resolve(m, spare, { purchaseId, buyerBps: 5_000 })), m, "NotDisputed", [purchaseId, Status.Resolved]);
    });

    it("the signature binds the purchase id and the split", async () => {
      const { m, purchaseId } = await disputed();
      const o = await signedFor(m, arbiterKey, (e) => intents.resolve(e, { purchaseId, buyerBps: 1_000 }));
      await badSig(P.resolve(m, arbiterKey, { purchaseId, buyerBps: 9_000 }, o), m, arbiterKey);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("release", () => {
    it("anyone releases once the dispute window is over", async () => {
      const { m, purchaseId, deliveredAt } = await delivered();
      await networkHelpers.time.setNextBlockTimestamp(deliveredAt + 3n * DAY);
      await viem.assertions.emitWithArgs(m.write.release([purchaseId], { account: RELAYER }), m, "Released", [purchaseId, QOR]);
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Released);
      assert.equal(await m.read.credit([A(seller)]), QOR);
      await revertsWith(m.write.release([purchaseId], { account: RELAYER }), m, "NotDelivered", [purchaseId, Status.Released]);
    });

    it("not before the dispute window ends (DisputeWindowOpen)", async () => {
      const { m, purchaseId, deliveredAt } = await delivered();
      const closes = deliveredAt + 3n * DAY;
      await networkHelpers.time.setNextBlockTimestamp(closes - 1n);
      await revertsWith(m.write.release([purchaseId], { account: RELAYER }), m, "DisputeWindowOpen", [purchaseId, closes]);
    });

    it("only Delivered purchases: not Paid, not Disputed", async () => {
      const { m, purchaseId } = await bought();
      await revertsWith(m.write.release([purchaseId], { account: RELAYER }), m, "NotDelivered", [purchaseId, Status.Paid]);
      const d = await disputed();
      await networkHelpers.time.increase(4n * DAY);
      await revertsWith(d.m.write.release([d.purchaseId], { account: RELAYER }), d.m, "NotDelivered", [d.purchaseId, Status.Disputed]);
      await revertsWith(d.m.write.release([77n], { account: RELAYER }), d.m, "UnknownPurchase", [77n]);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("refund", () => {
    it("anyone refunds an undelivered purchase after the delivery window; the buyer may buy again", async () => {
      const { m, listingId, purchaseId } = await bought({ supply: 1 });
      const paidAt = (await m.read.getPurchase([purchaseId])).paidAt;
      await networkHelpers.time.setNextBlockTimestamp(paidAt + 3601n);
      await viem.assertions.emitWithArgs(m.write.refund([purchaseId], { account: RELAYER }), m, "Refunded", [purchaseId, QOR, false]);
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Refunded);
      assert.equal(await m.read.credit([A(buyer)]), QOR);
      assert.equal((await m.read.getListing([listingId])).sold, 0);
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), 0n);
      // The copy is free again.
      await run(P.buy(m, buyer2Key, { listingId, version: 1, value: QOR }));
      await revertsWith(run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR })), m, "SoldOut", [listingId, 1]);
    });

    it("not while the delivery window is open (DeliveryWindowOpen)", async () => {
      const { m, purchaseId } = await bought();
      const closes = (await m.read.getPurchase([purchaseId])).paidAt + 3600n;
      await networkHelpers.time.setNextBlockTimestamp(closes);
      await revertsWith(m.write.refund([purchaseId], { account: RELAYER }), m, "DeliveryWindowOpen", [purchaseId, closes]);
    });

    it("only Paid purchases (NotPaid)", async () => {
      const { m, purchaseId } = await delivered();
      await networkHelpers.time.increase(2n * HOUR);
      await revertsWith(m.write.refund([purchaseId], { account: RELAYER }), m, "NotPaid", [purchaseId, Status.Delivered]);
      const b = await bought();
      await networkHelpers.time.increase(2n * HOUR);
      await b.m.write.refund([b.purchaseId], { account: RELAYER });
      await revertsWith(b.m.write.refund([b.purchaseId], { account: RELAYER }), b.m, "NotPaid", [b.purchaseId, Status.Refunded]);
      await revertsWith(b.m.write.refund([55n], { account: RELAYER }), b.m, "UnknownPurchase", [55n]);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("cancelPurchase", () => {
    it("the seller refunds a Paid purchase in full", async () => {
      const { m, listingId, purchaseId } = await bought();
      await viem.assertions.emitWithArgs(run(P.cancel(m, sellerKey2, purchaseId)), m, "Refunded", [purchaseId, QOR, true]);
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Refunded);
      assert.equal(await m.read.credit([A(buyer)]), QOR);
      assert.equal((await m.read.getListing([listingId])).sold, 0);
      assert.equal(await m.read.activePurchase([listingId, A(buyer)]), 0n);
    });

    it("the seller refunds a Delivered purchase in full", async () => {
      const { m, purchaseId } = await delivered();
      await run(P.cancel(m, sellerKey, purchaseId));
      assert.equal((await m.read.getPurchase([purchaseId])).status, Status.Refunded);
      assert.equal(await m.read.credit([A(buyer)]), QOR);
      assert.equal(await m.read.credit([A(seller)]), 0n);
    });

    it("not once Released or Disputed (NotCancellable)", async () => {
      const c = await delivered();
      await run(P.confirm(c.m, buyerKey, c.purchaseId));
      await revertsWith(run(P.cancel(c.m, sellerKey, c.purchaseId)), c.m, "NotCancellable", [c.purchaseId, Status.Released]);
      const d = await disputed();
      await revertsWith(run(P.cancel(d.m, sellerKey, d.purchaseId)), d.m, "NotCancellable", [d.purchaseId, Status.Disputed]);
    });

    it("only the seller's keys (NotSeller)", async () => {
      const { m, purchaseId } = await bought();
      await revertsWith(run(P.cancel(m, buyerKey, purchaseId)), m, "NotSeller", [A(buyerKey), A(seller)]);
      await revertsWith(run(P.cancel(m, arbiterKey, purchaseId)), m, "NotSeller", [A(arbiterKey), A(seller)]);
    });

    it("the signature binds the purchase id", async () => {
      const { m, purchaseId } = await bought();
      const o = await signedFor(m, sellerKey, (e) => intents.cancel(e, { purchaseId: purchaseId + 1n }));
      await badSig(P.cancel(m, sellerKey, purchaseId, o), m, sellerKey);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("withdraw", () => {
    it("pays the owner all of its credit; anyone may call it", async () => {
      const { m, purchaseId } = await delivered();
      await run(P.confirm(m, buyerKey, purchaseId));
      const before = await publicClient.getBalance({ address: A(seller) });
      await viem.assertions.emitWithArgs(m.write.withdraw([A(seller)], { account: RELAYER }), m, "Withdrawn", [A(seller), QOR]);
      assert.equal(await publicClient.getBalance({ address: A(seller) }), before + QOR);
      assert.equal(await m.read.credit([A(seller)]), 0n);
      assert.equal(await publicClient.getBalance({ address: m.address }), 0n);
      await revertsWith(m.write.withdraw([A(seller)], { account: RELAYER }), m, "NothingToWithdraw", [A(seller)]);
    });

    it("refuses an owner without credit (NothingToWithdraw)", async () => {
      const m = await fresh();
      await revertsWith(m.write.withdraw([A(buyer)], { account: RELAYER }), m, "NothingToWithdraw", [A(buyer)]);
      await revertsWith(m.write.withdraw([ZERO], { account: RELAYER }), m, "NothingToWithdraw", [ZERO]);
    });

    it("an owner that refuses the value keeps its credit (TransferFailed)", async () => {
      const { m, listingId } = await listed({ deliveryWindow: 60 });
      const rejecting = await viem.deployContract("RejectingPayee");
      await contractOwner(m, rejecting.address, spare);
      await run(P.buy(m, spare, { listingId, version: 1, value: QOR }));
      await networkHelpers.time.increase(61n);
      await m.write.refund([1n], { account: RELAYER });
      assert.equal(await m.read.credit([rejecting.address]), QOR);
      await revertsWith(m.write.withdraw([rejecting.address], { account: RELAYER }), m, "TransferFailed", [rejecting.address, QOR]);
      assert.equal(await m.read.credit([rejecting.address]), QOR);
      assert.equal(await publicClient.getBalance({ address: m.address }), QOR);
    });

    describe("reentrancy", () => {
      async function withReceiver() {
        const { m, listingId } = await listed({ deliveryWindow: 60 });
        const receiver = await viem.deployContract("ReentrantReceiver", [m.address]);
        await contractOwner(m, receiver.address, spare);
        await run(P.buy(m, spare, { listingId, version: 1, value: QOR })); // purchase 1, buyer = receiver
        await run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR })); // purchase 2
        await networkHelpers.time.increase(61n);
        await m.write.refund([1n], { account: RELAYER });
        return { m, receiver };
      }

      async function assertBlocked(m: Market, receiver: Awaited<ReturnType<typeof withReceiver>>["receiver"]) {
        assert.equal(await receiver.read.attempted(), true);
        assert.equal(await receiver.read.reentryOk(), false);
        const err = decodeErrorResult({ abi: m.abi, data: await receiver.read.reentryResult() });
        assert.equal(err.errorName, "ReentrancyGuardReentrantCall");
      }

      it("a receiver cannot withdraw twice", async () => {
        const { m, receiver } = await withReceiver();
        await receiver.write.setPayload([encodeFunctionData({ abi: m.abi, functionName: "withdraw", args: [receiver.address] })]);
        await m.write.withdraw([receiver.address], { account: RELAYER });
        await assertBlocked(m, receiver);
        assert.equal(await receiver.read.received(), QOR);
        assert.equal(await m.read.credit([receiver.address]), 0n);
        assert.equal(await publicClient.getBalance({ address: m.address }), QOR); // purchase 2 still escrowed
      });

      it("a receiver cannot call any other state-changing function while being paid", async () => {
        const { m, receiver } = await withReceiver();
        await receiver.write.setPayload([encodeFunctionData({ abi: m.abi, functionName: "refund", args: [2n] })]);
        await m.write.withdraw([receiver.address], { account: RELAYER });
        await assertBlocked(m, receiver);
        assert.equal((await m.read.getPurchase([2n])).status, Status.Paid);
        // Called normally, the same refund works: only the guard stopped it.
        await m.write.refund([2n], { account: RELAYER });
        assert.equal(await m.read.credit([A(buyer)]), QOR);
      });
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("share", () => {
    it("announces one envelope to several owners: one Shared event each, one share id", async () => {
      const m = await fresh();
      const recipients = [A(buyer), A(buyer2), A(arbiter)];
      const f = { recipients, envelopeHash: ENV1, contentRoot: h("content-v1") };
      const p = await P.share(m, sellerKey, f);
      const { result } = await m.simulate.share([recipients, ENV1, f.contentRoot, p.env.nonce, p.env.deadline, p.sig], from(sellerKey));
      assert.equal(result, 1n);
      const events = await eventsOf(m, await p.send());
      assert.deepEqual(
        events.map((e) => [e.eventName, e.args]),
        recipients.map((to) => [
          "Shared",
          { shareId: 1n, from: A(seller), to, senderAccount: A(sellerKey), envelopeHash: ENV1, contentRoot: f.contentRoot },
        ]),
      );
      assert.equal(await m.read.shareCount(), 1n);
      await run(P.share(m, buyerKey, { recipients: [A(seller)], envelopeHash: ENV2, contentRoot: h("c2") }));
      assert.equal(await m.read.shareCount(), 2n);
    });

    it("1 to 32 recipients (BadRecipientCount)", async () => {
      const m = await fresh();
      const many = (n: number) => Array.from({ length: n }, (_, i) => getAddress(`0x${(i + 1).toString(16).padStart(40, "0")}`));
      const f = { envelopeHash: ENV1, contentRoot: h("c") };
      await revertsWith(run(P.share(m, sellerKey, { ...f, recipients: [] })), m, "BadRecipientCount", [0n]);
      await revertsWith(run(P.share(m, sellerKey, { ...f, recipients: many(33) })), m, "BadRecipientCount", [33n]);
      await run(P.share(m, sellerKey, { ...f, recipients: many(1) }));
      const events = await eventsOf(m, await run(P.share(m, sellerKey, { ...f, recipients: many(32) })));
      assert.equal(events.length, 32);
    });

    it("refuses zero or repeated recipients and zero hashes", async () => {
      const m = await fresh();
      const f = { envelopeHash: ENV1, contentRoot: h("c") };
      await revertsWith(run(P.share(m, sellerKey, { ...f, recipients: [A(buyer), ZERO] })), m, "ZeroRecipient", [1n]);
      await revertsWith(run(P.share(m, sellerKey, { ...f, recipients: [A(buyer), A(buyer2), A(buyer)] })), m, "DuplicateRecipient", [A(buyer)]);
      await reverts(run(P.share(m, sellerKey, { recipients: [A(buyer)], envelopeHash: ZERO32, contentRoot: h("c") })), m, "ZeroHash");
      await reverts(run(P.share(m, sellerKey, { recipients: [A(buyer)], envelopeHash: ENV1, contentRoot: ZERO32 })), m, "ZeroHash");
    });

    it("recipients are owners, never Folio keys, active or unlinked (RecipientIsLinkedAccount)", async () => {
      const m = await fresh();
      const f = { envelopeHash: ENV1, contentRoot: h("c") };
      await revertsWith(run(P.share(m, sellerKey, { ...f, recipients: [A(buyer), A(buyerKey)] })), m, "RecipientIsLinkedAccount", [
        A(buyerKey),
      ]);
      await unlink(m, buyer, buyerKey2);
      await revertsWith(run(P.share(m, sellerKey, { ...f, recipients: [A(buyerKey2)] })), m, "RecipientIsLinkedAccount", [A(buyerKey2)]);
      // An address that never linked anything (a QoreX account not on Folio yet) is a valid owner.
      await run(P.share(m, sellerKey, { ...f, recipients: [A(other)] }));
    });

    it("the signature binds the recipients, their order and both hashes", async () => {
      const m = await fresh();
      const base = { recipients: [A(buyer), A(buyer2)], envelopeHash: ENV1, contentRoot: h("c") };
      const changes = [
        { recipients: [A(buyer2), A(buyer)] },
        { recipients: [A(buyer)] },
        { recipients: [A(buyer), A(buyer2), A(arbiter)] },
        { envelopeHash: ENV2 },
        { contentRoot: h("d") },
      ];
      for (const change of changes) {
        const o = await signedFor(m, sellerKey, (e) => intents.share(e, base));
        await badSig(P.share(m, sellerKey, { ...base, ...change }, o), m, sellerKey);
      }
      await run(P.share(m, sellerKey, base));
    });

    it("only active Folio keys share (AccountNotActive)", async () => {
      const m = await fresh();
      await revertsWith(run(P.share(m, spare, { recipients: [A(buyer)], envelopeHash: ENV1, contentRoot: h("c") })), m, "AccountNotActive", [
        A(spare),
      ]);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("escrow accounting", () => {
    it("the market always holds exactly the escrowed prices plus the unpaid credits, through every outcome", async () => {
      const m = await fresh();
      const owners = [seller, buyer, buyer2, arbiter, other].map(A);
      const live = new Set<number>([Status.Paid, Status.Delivered, Status.Disputed]);
      async function check(step: string) {
        let escrowed = 0n;
        for (let id = 1n; id <= (await m.read.purchaseCount()); id++) {
          const p = await m.read.getPurchase([id]);
          if (live.has(p.status)) escrowed += p.price;
        }
        let credits = 0n;
        for (const o of owners) credits += await m.read.credit([o]);
        assert.equal(await publicClient.getBalance({ address: m.address }), escrowed + credits, step);
        return { escrowed, credits };
      }
      const priced = await listed({ price: 3n * QOR + 7n }, m); // dispute window, arbiter
      const instant = await listed({ price: QOR / 3n, disputeWindow: 0, arbiter: ZERO }, m);
      const buyNow = async (key: UnifiedAccount, l: typeof priced) => {
        await run(P.buy(m, key, { listingId: l.listingId, version: 1, value: l.input.price }));
        return m.read.purchaseCount();
      };
      const deliverTo = (purchaseId: bigint, key: UnifiedAccount) =>
        run(P.deliver(m, sellerKey, { purchaseId, recipient: A(key), version: 1, envelopeHash: ENV1 }));

      const confirmed = await buyNow(buyerKey, priced);
      const split = await buyNow(buyer2Key, priced);
      const released = await buyNow(buyerKey, instant);
      const cancelled = await buyNow(buyer2Key, instant);
      await check("after four purchases");

      await deliverTo(confirmed, buyerKey);
      await run(P.confirm(m, buyerKey, confirmed));
      await check("confirmed");
      await deliverTo(split, buyer2Key);
      await run(P.dispute(m, buyer2Key, { purchaseId: split, reasonHash: h("r") }));
      await check("disputed");
      await run(P.resolve(m, arbiterKey, { purchaseId: split, buyerBps: 3_333 }));
      await check("resolved");
      await deliverTo(released, buyerKey);
      await check("released on delivery");
      await run(P.cancel(m, sellerKey, cancelled));
      await check("cancelled");

      // Bought again after the cancel, never delivered: refunded by a stranger after the window.
      const late = await buyNow(buyer2Key, instant);
      await networkHelpers.time.increase(3601n);
      await m.write.refund([late], { account: RELAYER });
      const { escrowed } = await check("refunded");
      assert.equal(escrowed, 0n);

      for (const o of owners) {
        if ((await m.read.credit([o])) > 0n) await m.write.withdraw([o], { account: RELAYER });
      }
      await check("all withdrawn");
      assert.equal(await publicClient.getBalance({ address: m.address }), 0n);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("stats", () => {
    it("counts listings, purchases, the wei paid into purchases and first deliveries", async () => {
      const { m, listingId } = await listed();
      const { listingId: free } = await listed({ price: 0n, disputeWindow: 0, arbiter: ZERO }, m);
      await run(P.buy(m, buyerKey, { listingId, version: 1, value: QOR })); // 1
      await run(P.buy(m, buyer2Key, { listingId, version: 1, value: QOR })); // 2
      await run(P.buy(m, buyerKey, { listingId: free, version: 1, value: 0n })); // 3
      await run(P.deliver(m, sellerKey, { purchaseId: 1n, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }));
      await run(P.deliver(m, sellerKey, { purchaseId: 1n, recipient: A(buyerKey2), version: 1, envelopeHash: ENV2 })); // redelivery
      await run(P.deliver(m, sellerKey, { purchaseId: 3n, recipient: A(buyerKey), version: 1, envelopeHash: ENV1 }));
      await run(P.cancel(m, sellerKey, 2n)); // refunds keep the volume
      assert.deepEqual(await m.read.stats(), [2n, 3n, 2n * QOR, 2n]);
      assert.equal(await m.read.listingCount(), 2n);
      assert.equal(await m.read.purchaseCount(), 3n);
      // Escrow: purchase 1 delivered (1 QOR), purchase 2 refunded but not withdrawn (1 QOR).
      assert.equal(await publicClient.getBalance({ address: m.address }), 2n * QOR);
    });
  });

  // ────────────────────────────────────────────────────────────────────
  describe("gas", () => {
    it("reports gas per action", async () => {
      const m = await deploy();
      const g: Record<string, bigint> = {};
      g["linkAccount"] = await gasOf((await link(m, seller, sellerKey)).hash);
      await link(m, buyer, buyerKey);
      await link(m, arbiter, arbiterKey);
      g["setDeliverer"] = await gasOf(run(P.setDeliverer(m, sellerKey, A(bot), true)));
      g["createListing"] = await gasOf(run(P.createListing(m, sellerKey, terms())));
      g["publishVersion"] = await gasOf(run(P.publishVersion(m, sellerKey, { listingId: 1n, ...V2 })));
      g["updateListing"] = await gasOf(run(P.updateListing(m, sellerKey, { listingId: 1n, price: QOR, supply: 10, active: true })));
      g["buy"] = await gasOf(run(P.buy(m, buyerKey, { listingId: 1n, version: 2, value: QOR })));
      g["deliver (first)"] = await gasOf(run(P.deliver(m, bot, { purchaseId: 1n, recipient: A(buyerKey), version: 2, envelopeHash: ENV1 })));
      g["deliver (redelivery)"] = await gasOf(
        run(P.deliver(m, sellerKey, { purchaseId: 1n, recipient: A(buyerKey), version: 2, envelopeHash: ENV2 })),
      );
      g["dispute"] = await gasOf(run(P.dispute(m, buyerKey, { purchaseId: 1n, reasonHash: h("r") })));
      g["resolve"] = await gasOf(run(P.resolve(m, arbiterKey, { purchaseId: 1n, buyerBps: 5_000 })));
      g["withdraw"] = await gasOf(m.write.withdraw([A(seller)], { account: RELAYER }));
      g["share (3 recipients)"] = await gasOf(
        run(P.share(m, sellerKey, { recipients: [A(buyer), A(buyer2), A(arbiter)], envelopeHash: ENV1, contentRoot: h("c") })),
      );
      g["unlinkAccount"] = await gasOf((await unlink(m, buyer, buyerKey)).hash);

      const probe = await viem.deployContract("PrecompileGasProbe");
      const data = intents.confirm(await envelope(m, sellerKey), { purchaseId: 1n });
      const sig = await sign(sellerKey, data);
      const [keyGas, verifyGas] = await probe.read.probe([A(sellerKey), pub(sellerKey), sig, bytesToHex(intentSignBytes(CHAIN_ID, data))]);
      const doubles = keyGas + verifyGas;
      const noPrecompile = new Set(["withdraw"]);
      console.log(
        `\n    gas used on EDR; "own" = total minus one pqcKeyStatus + pqcVerify pair of the doubles (${doubles.toLocaleString("en-US")}).` +
          `\n    linkAccount and setDeliverer read a second key. The real precompiles are priced by QoreChain.`,
      );
      for (const [k, v] of Object.entries(g)) {
        const own = noPrecompile.has(k) ? v : v - doubles;
        console.log(`      ${k.padEnd(22)} total ${v.toLocaleString("en-US").padStart(9)}   own ${own.toLocaleString("en-US").padStart(9)}`);
      }
      for (const [k, v] of Object.entries(g)) assert.ok(v < 2_500_000n, `${k}: ${v}`);
    });
  });
});

// ── protobuf helpers for the malformed-transaction tests ─────────────
function scanFields(buf: Uint8Array): Array<{ num: number; start: number; end: number }> {
  const out: Array<{ num: number; start: number; end: number }> = [];
  let pos = 0;
  const varint = () => {
    let v = 0;
    let shift = 0;
    for (;;) {
      const b = buf[pos++];
      v += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return v;
      shift += 7;
    }
  };
  while (pos < buf.length) {
    const start = pos;
    const key = varint();
    const wire = key & 7;
    if (wire === 2) {
      const len = varint();
      pos += len;
    } else if (wire === 0) varint();
    else if (wire === 1) pos += 8;
    else if (wire === 5) pos += 4;
    else throw new Error(`unsupported wire type ${wire}`);
    out.push({ num: Math.floor(key / 8), start, end: pos });
  }
  return out;
}

/** Drop every occurrence of a field from a message. */
function removeField(buf: Uint8Array, fieldNumber: number): Uint8Array {
  return Uint8Array.from(
    Buffer.concat(scanFields(buf).filter((f) => f.num !== fieldNumber).map((f) => buf.subarray(f.start, f.end))),
  );
}

/** The encoded bytes (key, length, payload) of the first occurrence of a field. */
function extractField(buf: Uint8Array, fieldNumber: number): Uint8Array {
  const f = scanFields(buf).find((x) => x.num === fieldNumber);
  if (!f) throw new Error(`no field ${fieldNumber}`);
  return buf.slice(f.start, f.end);
}
