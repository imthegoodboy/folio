/**
 * Recipient cards (QoreSeal): a Folio key signs its X25519 key and the hash
 * of its registered ML-KEM-1024 key with both of its signature keys. Senders
 * check the card against the keys on chain (`resolveRecipient`, hybrid mode)
 * before sealing anything to it.
 */
import { isQoreSealError, signRecipientCard, type RecipientCard, type SealRecipient } from "@qorechain/qoreseal";
import { resolveRecipient } from "@qorechain/qoreseal/network";
import { sameAddress, toQor } from "./address.ts";
import type { FolioConfig } from "./config.ts";
import { FolioError } from "./errors.ts";
import { classicalKeyOf, type FolioKey } from "./folioKey.ts";
import { utf8 } from "./hex.ts";
import { paths, readJson } from "./storage.ts";

export type { RecipientCard, SealRecipient };

/** Sign the Folio key's recipient card (publish it at `<account>/card.json`). */
export function makeCard(cfg: Pick<FolioConfig, "chainId">, key: FolioKey, issuedAt?: Date): RecipientCard {
  return signRecipientCard({
    chainId: cfg.chainId,
    address: key.address,
    keys: key.seal,
    classicalKey: classicalKeyOf(key),
    pqKey: { secretKey: key.account.pqc.secretKey },
    ...(issuedAt ? { issuedAt } : {}),
  });
}

/** The bytes stored at `card.json`. */
export const cardBytes = (card: RecipientCard): Uint8Array => utf8(JSON.stringify(card));

/** Check a card's JSON shape (not its signatures: {@link verifiedRecipient} does that against the chain). Throws `CARD_INVALID`. */
export function parseCard(value: unknown): RecipientCard {
  const c = value as RecipientCard;
  const ok =
    !!c &&
    typeof c === "object" &&
    c.version === 1 &&
    typeof c.chainId === "string" &&
    typeof c.address === "string" &&
    /^[0-9a-f]{64}$/.test(c.mlkemKeySha3 ?? "") &&
    /^[0-9a-f]{64}$/.test(c.x25519PublicKey ?? "") &&
    typeof c.issuedAt === "string" &&
    !!c.signature &&
    typeof c.signature === "object" &&
    typeof c.signature.classical?.signature === "string";
  if (!ok) throw new FolioError("CARD_INVALID", "The recipient card is malformed.");
  return c;
}

/**
 * The hybrid (ML-KEM-1024 + X25519) recipient for `address`, after checking
 * its card against the ML-DSA-87 and ML-KEM-1024 keys registered on chain.
 * Throws `KEM_KEY_MISSING`, `PQC_KEY_MISSING`, `CARD_INVALID` or `NETWORK`.
 */
export async function verifiedRecipient(cfg: Pick<FolioConfig, "rest" | "chainId">, address: string, card: RecipientCard): Promise<SealRecipient> {
  const qor = toQor(address);
  if (card.chainId !== cfg.chainId) throw new FolioError("CARD_INVALID", `The recipient card of ${qor} was made for ${card.chainId}, not ${cfg.chainId}.`, { address: qor });
  if (!sameAddress(card.address, qor)) throw new FolioError("CARD_INVALID", `The recipient card belongs to ${card.address}, not ${qor}.`, { address: qor });
  try {
    return await resolveRecipient({ rest: cfg.rest, chainId: cfg.chainId, address: qor, card });
  } catch (e) {
    if (isQoreSealError(e, "KEM_KEY_NOT_REGISTERED")) throw new FolioError("KEM_KEY_MISSING", `${qor} has not published its ML-KEM-1024 key yet, so nothing can be sealed to it.`, { address: qor }, { cause: e });
    if (isQoreSealError(e, "CARD_INVALID")) {
      const why = String((e as Error).message ?? "");
      if (/no ML-DSA-87 key/i.test(why)) throw new FolioError("PQC_KEY_MISSING", `${qor} has no ML-DSA-87 key registered, so its card cannot be checked.`, { address: qor }, { cause: e });
      throw new FolioError("CARD_INVALID", `The recipient card of ${qor} does not match the keys it registered on QoreChain.`, { address: qor }, { cause: e });
    }
    if (isQoreSealError(e, "KEM_REGISTRY_UNAVAILABLE") || isQoreSealError(e, "NETWORK_UNAVAILABLE"))
      throw new FolioError("NETWORK", "QoreChain's key registry did not answer; try again in a moment.", { address: qor }, { cause: e });
    if (isQoreSealError(e)) throw new FolioError("CARD_INVALID", `The recipient keys of ${qor} cannot be used: ${(e as Error).message}`, { address: qor }, { cause: e });
    throw new FolioError("NETWORK", "QoreChain's key registry did not answer; try again in a moment.", { address: qor }, { cause: e });
  }
}

/** Read `<account>/card.json` from storage (fresh, past CDN caches). Null when the account has not published one. */
export async function fetchCard(cfg: Pick<FolioConfig, "blobBase">, account: string): Promise<RecipientCard | null> {
  const r = await readJson(cfg, account, paths.card, { fresh: true });
  return r ? parseCard(r.value) : null;
}

/** {@link fetchCard} + {@link verifiedRecipient}; throws `CARD_MISSING` when there is no card. */
export async function recipientFor(cfg: Pick<FolioConfig, "rest" | "chainId" | "blobBase">, account: string): Promise<SealRecipient> {
  const card = await fetchCard(cfg, account);
  if (!card) throw new FolioError("CARD_MISSING", `${toQor(account)} has not published a recipient card yet.`, { address: account });
  return verifiedRecipient(cfg, account, card);
}
