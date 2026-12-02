/**
 * Reading signed native transactions (TxRaw) without a protobuf library:
 * enough to split a TxRaw for FolioMarket's `linkAccount` / `unlinkAccount`
 * and to check its memo and sender before spending gas.
 */
import { sha256 } from "@noble/hashes/sha2";
import { decodeTxRaw } from "@qorechain/qoresign";
import { FolioError } from "./errors.ts";
import { fromUtf8, toHex, type Hex } from "./hex.ts";

interface Field {
  num: number;
  wire: number;
  start: number;
  end: number;
  payload?: Uint8Array;
  value?: bigint;
}

function readVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n;
  let shift = 0n;
  for (let i = 0; i < 10; i++) {
    if (pos >= buf.length) throw new FolioError("INVALID_ARGUMENT", "The transaction bytes are truncated.");
    const b = buf[pos++];
    result |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [result, pos];
    shift += 7n;
  }
  throw new FolioError("INVALID_ARGUMENT", "The transaction bytes contain a malformed number.");
}

function fields(buf: Uint8Array): Field[] {
  const out: Field[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const start = pos;
    const [key, p1] = readVarint(buf, pos);
    pos = p1;
    const num = Number(key >> 3n);
    const wire = Number(key & 7n);
    const f: Field = { num, wire, start, end: pos };
    if (wire === 2) {
      const [len, p2] = readVarint(buf, pos);
      const end = p2 + Number(len);
      if (end > buf.length) throw new FolioError("INVALID_ARGUMENT", "The transaction bytes are truncated.");
      f.payload = buf.subarray(p2, end);
      pos = end;
    } else if (wire === 0) {
      [f.value, pos] = readVarint(buf, pos);
    } else if (wire === 1) {
      pos += 8;
    } else if (wire === 5) {
      pos += 4;
    } else {
      throw new FolioError("INVALID_ARGUMENT", `The transaction bytes use an unsupported protobuf wire type (${wire}).`);
    }
    f.end = pos;
    out.push(f);
  }
  return out;
}

const text = (b: Uint8Array | undefined) => (b ? fromUtf8(b) : "");

export interface DecodedMessage {
  typeUrl: string;
  value: Uint8Array;
}

export interface DecodedBankSend {
  fromAddress: string;
  toAddress: string;
  amount: { denom: string; amount: bigint }[];
}

export interface DecodedNativeTx {
  /** `sha256(TxRaw)`, upper-case hex without `0x`, as explorers print it. */
  txHash: string;
  memo: string;
  messages: DecodedMessage[];
  /** The first message decoded as a bank send, when it is one. */
  bankSend?: DecodedBankSend;
  /** True when the body carries the ML-DSA-87 extension (`/qorechain.pqc.v1.PQCHybridSignature`). */
  hybrid: boolean;
  body: Uint8Array;
  authInfo: Uint8Array;
  classicalSig: Uint8Array;
}

/** Split a TxRaw into the three fields FolioMarket's link/unlink functions take. */
export function splitTxRaw(raw: Uint8Array): { body: Hex; authInfo: Hex; classicalSig: Hex } {
  const t = decodeTxRaw(raw);
  const sig = t.signatures?.[0];
  if (!t.bodyBytes?.length || !t.authInfoBytes?.length || !sig || t.signatures.length !== 1) {
    throw new FolioError("WRONG_OWNER_TX", "This is not a single-signer QoreChain transaction.");
  }
  return { body: toHex(t.bodyBytes), authInfo: toHex(t.authInfoBytes), classicalSig: toHex(sig) };
}

/** Decode a TxRaw's memo, messages and (for a bank send) sender, recipient and amount. */
export function decodeNativeTx(raw: Uint8Array): DecodedNativeTx {
  const t = decodeTxRaw(raw);
  const sig = t.signatures?.[0];
  if (!t.bodyBytes || !t.authInfoBytes || !sig) throw new FolioError("WRONG_OWNER_TX", "This is not a signed QoreChain transaction.");
  let memo = "";
  let hybrid = false;
  const messages: DecodedMessage[] = [];
  for (const f of fields(t.bodyBytes)) {
    if (f.num === 1 && f.payload) {
      const any = fields(f.payload);
      messages.push({ typeUrl: text(any.find((a) => a.num === 1)?.payload), value: any.find((a) => a.num === 2)?.payload ?? new Uint8Array() });
    } else if (f.num === 2 && f.payload) {
      memo = text(f.payload);
    } else if (f.num === 1023 && f.payload) {
      const any = fields(f.payload);
      if (text(any.find((a) => a.num === 1)?.payload) === "/qorechain.pqc.v1.PQCHybridSignature") hybrid = true;
    }
  }
  let bankSend: DecodedBankSend | undefined;
  if (messages[0]?.typeUrl === "/cosmos.bank.v1beta1.MsgSend") {
    const m = fields(messages[0].value);
    bankSend = {
      fromAddress: text(m.find((x) => x.num === 1)?.payload),
      toAddress: text(m.find((x) => x.num === 2)?.payload),
      amount: m
        .filter((x) => x.num === 3 && x.payload)
        .map((x) => {
          const c = fields(x.payload!);
          const amount = text(c.find((y) => y.num === 2)?.payload);
          return { denom: text(c.find((y) => y.num === 1)?.payload), amount: /^\d+$/.test(amount) ? BigInt(amount) : 0n };
        }),
    };
  }
  return {
    txHash: toHex(sha256(raw)).slice(2).toUpperCase(),
    memo,
    messages,
    bankSend,
    hybrid,
    body: t.bodyBytes,
    authInfo: t.authInfoBytes,
    classicalSig: sig,
  };
}
