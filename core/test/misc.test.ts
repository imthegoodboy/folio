import { EthNativeSigner } from "@qorechain/sdk";
import { describe, expect, it } from "vitest";
import { BaseError } from "viem";
import {
  FolioError,
  configFrom,
  contractErrorSentence,
  decodeNativeTx,
  explain,
  folioKeyFromMnemonic,
  formatQor,
  fromHex,
  isZeroAddress,
  linkMemo,
  lower,
  marketDeployed,
  qorToWei,
  requireMarket,
  sameAddress,
  splitTxRaw,
  toEvm,
  toQor,
  toUqor,
  txUrl,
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
    expect(contractErrorSentence("SoldOut", [])).toBe("This listing is sold out.");
    expect(contractErrorSentence("WrongStatus", [5n, 1])).toBe("This purchase is paid, so that action is not possible now.");
    expect(contractErrorSentence("SomethingNewHappened", [1n])).toBe("FolioMarket refused it: something new happened (1).");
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
