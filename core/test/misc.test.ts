import { EthNativeSigner } from "@qorechain/sdk";
import { readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { BaseError } from "viem";
import {
  FOLIO_MARKET,
  FolioError,
  KNOWN_CONTRACT_ERRORS,
  cardBytes,
  configFrom,
  contractErrorSentence,
  decodeNativeTx,
  explain,
  folioKeyFromMnemonic,
  formatQor,
  fromHex,
  fromUtf8,
  isFolioError,
  isZeroAddress,
  linkMemo,
  lower,
  makeCard,
  marketDeployed,
  parseCard,
  qorToWei,
  requireMarket,
  sameAddress,
  splitTxRaw,
  toEvm,
  toHex,
  toQor,
  toUqor,
  txUrl,
  utf8,
  verifiedRecipient,
  weiToUqor,
  windowCovers,
} from "../src/index.ts";

describe("units and addresses", () => {
  it("convert QOR, uqor and wei", () => {
    expect(toUqor("1.5")).toBe(1_500_000n);
    expect(qorToWei("0.000001")).toBe(1_000_000_000_000n);
    expect(weiToUqor(3_000_000_000_000n)).toBe(3n);
    expect(() => weiToUqor(1n)).toThrow();
    expect(formatQor(2_500_000n)).toBe("2.5 QOR");
    expect(() => toUqor("1.0000001")).toThrow();
  });
  it("convert qor1 <-> 0x", async () => {
    const k = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    expect(toEvm(k.address)).toBe(k.evm);
    expect(toQor(k.evm.toLowerCase())).toBe(k.address);
    expect(lower(k.address)).toBe(k.evm.toLowerCase());
    expect(sameAddress(k.address, k.evm.toLowerCase())).toBe(true);
    expect(sameAddress("nope", k.evm)).toBe(false);
    expect(isZeroAddress("0x0000000000000000000000000000000000000000")).toBe(true);
  });
});

describe("config", () => {
  it("defaults to the testnet and reads overrides", () => {
    const c = configFrom({ VITE_BLOB_BASE: "https://blob.example/", FOLIO_API_BASE: "https://api.example", FOLIO_MARKET: "0x2222222222222222222222222222222222222222", FOLIO_DEPLOY_BLOCK: "123" });
    expect(c.chainId).toBe("qorechain-diana");
    expect(c.evmChainId).toBe(9800);
    expect(c.rest).toBe("https://api-testnet.qore.host");
    expect(c.blobBase).toBe("https://blob.example");
    expect(c.market).toBe("0x2222222222222222222222222222222222222222");
    expect(c.deployBlock).toBe(123n);
    expect(marketDeployed(c)).toBe(true);
    expect(txUrl(c, "ABC")).toBe("https://explore.qore.network/tx/ABC");
    expect(() => configFrom({ FOLIO_MARKET: "nope" })).toThrow();
  });
  it("refuses chain calls while FolioMarket is not deployed", () => {
    const c = configFrom({ FOLIO_MARKET: "0x0000000000000000000000000000000000000000" });
    expect(marketDeployed(c)).toBe(false);
    try {
      requireMarket(c);
      throw new Error("accepted");
    } catch (e) {
      expect((e as FolioError).code).toBe("NOT_DEPLOYED");
      expect(explain(e)).toBe("FolioMarket is not deployed on this network yet, so this action is not available.");
    }
  });
});

describe("explain", () => {
  it("gives one sentence for every kind of error", () => {
    expect(explain(new FolioError("NETWORK", "cannot reach it"))).toBe("Cannot reach it.");
    expect(explain({ name: "QoreSealError", code: "DECRYPTION_FAILED", message: "x" })).toMatch(/^Decryption failed/);
    expect(explain(new TypeError("fetch failed"))).toMatch(/^Cannot reach the network/);
    expect(explain(new BaseError("insufficient funds for gas * price + value"))).toMatch(/enough QOR/);
    expect(explain("plain")).toBe("Plain.");
  });
  it("spells out contract errors, known or not", () => {
    expect(contractErrorSentence("SoldOut", [3n, 10])).toBe("Listing 3 is sold out (10 copies).");
    expect(contractErrorSentence("NotDelivered", [5n, 1])).toBe("Purchase 5 is paid, not delivered, so that action is not possible now.");
    expect(contractErrorSentence("WrongNonce", [4n, 6n])).toBe("Another action from this Folio key was recorded first (signed nonce 4, expected 6); send it again.");
    expect(contractErrorSentence("PriceMismatch", [2_500_000_000_000_000_000n, 1_000_000_000_000_000_000n])).toBe(
      "The payment (1 QOR) does not match the listing's price (2.5 QOR); reload the listing and try again.",
    );
    expect(contractErrorSentence("DeliveryWindowOutOfRange", [30n, 60n, 604_800n])).toBe("The delivery window (30 seconds) must be between 60 seconds and 7 days.");
    const memo = linkMemo("0x2222222222222222222222222222222222222222", "0x3333333333333333333333333333333333333333");
    expect(contractErrorSentence("WrongMemo", [toHex(utf8("hello")), toHex(utf8(memo))])).toBe(`The owner's transaction carries the memo "hello", but this action needs "${memo}".`);
    expect(contractErrorSentence("SomethingNewHappened", [1n])).toBe("FolioMarket refused it: something new happened (1).");
  });
  it("has a written sentence for every error FolioMarket and HybridTx declare", () => {
    // contracts/contracts/IFolioMarket.sol and HybridTx.sol, plus OpenZeppelin's ReentrancyGuard.
    const declared = [
      "InvalidNativeChainId", "IntentExpired", "DeadlineTooFar", "WrongNonce", "InvalidSignatureLength", "PqcKeyNotRegistered", "UnsupportedKeyAlgorithm",
      "UnexpectedPqcKey", "InvalidPqcSignature", "PqcPrecompileUnavailable", "ProofAlreadyUsed", "WrongMemo", "ZeroOwner", "SelfLink", "OwnerIsLinkedAccount",
      "AccountLinkedToOtherOwner", "AccountRevoked", "NotAccountOwner", "AccountNotActive", "NotSeller", "NotBuyer", "NotArbiter", "NotDeliverer", "RecipientNotBuyerAccount",
      "ZeroDeliverer", "UnknownListing", "UnknownVersion", "DeliveryWindowOutOfRange", "DisputeWindowTooLong", "DisputeWindowWithoutArbiter", "ArbiterIsSeller",
      "ArbiterIsLinkedAccount", "ZeroHash", "SupplyBelowSold", "ListingInactive", "PriceMismatch", "VersionMismatch", "SoldOut", "SelfPurchase",
      "BuyerIsArbiter", "AlreadyPurchased", "UnknownPurchase", "NotDeliverable", "NotDelivered", "NotDisputed", "NotPaid", "NotCancellable",
      "DeliveryWindowClosed", "DeliveryWindowOpen", "VersionNotPublished", "VersionTooOld", "NoArbiter", "DisputeWindowClosed", "DisputeWindowOpen",
      "BpsOutOfRange", "NothingToWithdraw", "TransferFailed", "BadRecipientCount", "ZeroRecipient", "DuplicateRecipient", "RecipientIsLinkedAccount", "MalformedTx",
      "MissingPqcSignature", "DuplicatePqcSignature", "UnsupportedPqcAlgorithm", "UnexpectedPqcSignatureLength", "ReentrancyGuardReentrantCall",
    ];
    const fromAbi = (FOLIO_MARKET.abi as unknown as readonly { type: string; name?: string }[]).filter((e) => e.type === "error").map((e) => e.name!);
    for (const name of [...declared, ...fromAbi]) {
      expect(KNOWN_CONTRACT_ERRORS, name).toContain(name);
      expect(contractErrorSentence(name, [1n, 2n, 3n])).not.toMatch(/^FolioMarket refused it: /);
    }
  });
});

describe("TxRaw decoding", () => {
  it("splits and decodes a hybrid-signed MsgSend with a link memo", async () => {
    const owner = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    const account = "0x2222222222222222222222222222222222222222";
    const market = "0x3333333333333333333333333333333333333333";
    const memo = linkMemo(account, market);
    const signer = new EthNativeSigner(owner.account, { signMode: "hybrid", signBytesVersion: "v2" });
    const signed = signer.sign({
      chainId: "qorechain-diana",
      accountNumber: 5n,
      sequence: 1n,
      fee: { amount: [{ denom: "uqor", amount: "60000" }], gas: "500000" },
      memo,
      messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: owner.address, toAddress: toQor(account), amount: [{ denom: "uqor", amount: "3000000" }] } }],
      signBytesVersion: "v2",
    });
    const d = decodeNativeTx(signed.txRawBytes);
    expect(d.memo).toBe(memo);
    expect(d.hybrid).toBe(true);
    expect(d.bankSend).toEqual({ fromAddress: owner.address, toAddress: toQor(account), amount: [{ denom: "uqor", amount: 3_000_000n }] });
    expect(d.txHash).toMatch(/^[0-9A-F]{64}$/);
    const s = splitTxRaw(signed.txRawBytes);
    expect(fromHex(s.body)).toEqual(signed.bodyBytes);
    expect(fromHex(s.authInfo)).toEqual(signed.authInfoBytes);
    expect(fromHex(s.classicalSig).length).toBe(64);
  });
});

describe("EVM window reuse", () => {
  const market = "0x3333333333333333333333333333333333333333";
  const w = {
    found: true,
    live: true,
    openedHeight: 1n,
    expiryHeight: 1000n,
    maxTxs: 200n,
    usedTxs: 1n,
    maxValue: 10_000_000n,
    usedValue: 0n,
    remainingBlocks: 900n,
    remainingTxs: 199n,
    remainingValue: 5_000_000n,
    nativeOnly: false,
    allowedTargets: [market],
  };
  it("reuses a live window scoped to the market that covers the cost", () => {
    expect(windowCovers(w, market.toUpperCase().replace("0X", "0x"), 5_000_000n)).toBe(true);
    expect(windowCovers(w, market, 5_000_001n)).toBe(false);
    expect(windowCovers({ ...w, allowedTargets: [] }, market, 1n)).toBe(false);
    expect(windowCovers({ ...w, allowedTargets: ["0x4444444444444444444444444444444444444444"] }, market, 1n)).toBe(false);
    expect(windowCovers({ ...w, remainingBlocks: 10n }, market, 1n)).toBe(false);
    expect(windowCovers({ ...w, live: false }, market, 1n)).toBe(false);
  });
});

describe("recipient cards", () => {
  it("are signed for the Folio key's qor1 address and parse back from their stored bytes", async () => {
    const key = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    const card = makeCard({ chainId: "qorechain-diana" }, key, new Date("2026-12-01T00:00:00Z"));
    expect(card.address).toBe(key.address);
    expect(card.chainId).toBe("qorechain-diana");
    expect(card.issuedAt).toBe("2026-12-01T00:00:00Z");
    expect(card.x25519PublicKey).toBe(toHex(key.seal.x25519PublicKey).slice(2));
    expect(parseCard(JSON.parse(fromUtf8(cardBytes(card))))).toEqual(card);
    for (const bad of [null, "card", { ...card, version: 2 }, { ...card, x25519PublicKey: "0x" + card.x25519PublicKey }, { ...card, signature: undefined }]) {
      expect(() => parseCard(bad)).toThrow(FolioError);
    }
  });
  it("are refused before any network call when they name another chain or account", async () => {
    const key = await folioKeyFromMnemonic("test test test test test test test test test test test junk");
    const other = await folioKeyFromMnemonic("abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
    const card = makeCard({ chainId: "qorechain-diana" }, key);
    const offline = { rest: "http://127.0.0.1:9", chainId: "qorechain-diana" };
    const codeOf = (p: Promise<unknown>) => p.then(() => "no error", (e) => (isFolioError(e) ? e.code : "other"));
    expect(await codeOf(verifiedRecipient(offline, other.address, card))).toBe("CARD_INVALID");
    expect(await codeOf(verifiedRecipient({ ...offline, chainId: "qorechain-vladi" }, key.address, card))).toBe("CARD_INVALID");
  });
});

describe("browser safety", () => {
  const SRC = resolve(import.meta.dirname, "../src");
  const pkg = JSON.parse(readFileSync(resolve(import.meta.dirname, "../package.json"), "utf8")) as { dependencies: Record<string, string> };

  /** Every local module reachable from `entry`, and every package specifier they import. */
  function importGraph(entry: string) {
    const files = new Set<string>();
    const packages = new Set<string>();
    const stack = [entry];
    while (stack.length) {
      const file = stack.pop()!;
      if (files.has(file)) continue;
      files.add(file);
      const text = readFileSync(file, "utf8");
      for (const m of text.matchAll(/(?:^|\n)\s*(?:import|export)\s[^;]*?from\s+"([^"]+)"|import\(\s*"([^"]+)"\s*\)/g)) {
        const spec = m[1] ?? m[2];
        if (spec.startsWith(".")) stack.push(resolve(dirname(file), spec));
        else packages.add(spec);
      }
    }
    return { files, packages };
  }

  it("src/index.ts reaches no Node built-in, no server-only module and only declared dependencies", () => {
    const { files, packages } = importGraph(resolve(SRC, "index.ts"));
    expect(files.size).toBeGreaterThan(20);
    expect([...files].some((f) => f.endsWith("server.ts"))).toBe(false);
    const builtins = new Set(builtinModules);
    for (const spec of packages) {
      expect(spec.startsWith("node:"), spec).toBe(false);
      expect(builtins.has(spec), spec).toBe(false);
      const name = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
      expect(Object.keys(pkg.dependencies), spec).toContain(name);
    }
  });
});
