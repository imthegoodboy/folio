/** 1 QOR = 1,000,000 uqor (native) = 10^18 wei (EVM `msg.value`). */
export const UQOR_PER_QOR = 1_000_000n;
export const WEI_PER_UQOR = 1_000_000_000_000n;
export const WEI_PER_QOR = UQOR_PER_QOR * WEI_PER_UQOR;

/** Parse a QOR amount ("1", "0.25", up to 6 decimals) into uqor. */
export function toUqor(qor: string | number): bigint {
  const s = String(qor).trim();
  if (!/^\d+(\.\d{1,6})?$/.test(s)) throw new RangeError(`An amount is QOR with at most 6 decimals, for example 1 or 0.25 (got "${s}").`);
  const [i, f = ""] = s.split(".");
  return BigInt(i) * UQOR_PER_QOR + BigInt((f + "000000").slice(0, 6));
}

/** Parse a QOR amount into wei (what FolioMarket prices and `msg.value` use). */
export const qorToWei = (qor: string | number): bigint => toUqor(qor) * WEI_PER_UQOR;

export const uqorToWei = (uqor: bigint): bigint => uqor * WEI_PER_UQOR;

/** Wei to uqor; throws when the amount has more precision than 1 uqor. */
export function weiToUqor(wei: bigint): bigint {
  if (wei % WEI_PER_UQOR !== 0n) throw new RangeError("The amount has more precision than 1 uqor.");
  return wei / WEI_PER_UQOR;
}

/** Wei to uqor, rounding down. */
export const weiToUqorFloor = (wei: bigint): bigint => wei / WEI_PER_UQOR;

/** Format uqor as QOR without trailing zeros ("1.5 QOR"). */
export function formatQor(uqor: bigint | string | number, unit = true): string {
  const v = BigInt(uqor);
  const neg = v < 0n;
  const a = neg ? -v : v;
  const whole = a / UQOR_PER_QOR;
  const frac = (a % UQOR_PER_QOR).toString().padStart(6, "0").replace(/0+$/, "");
  const s = `${neg ? "-" : ""}${whole.toLocaleString("en-US")}${frac ? "." + frac : ""}`;
  return unit ? `${s} QOR` : s;
}

/** Format wei as QOR (rounded down to 1 uqor). */
export const formatWei = (wei: bigint, unit = true): string => formatQor(weiToUqorFloor(wei), unit);
