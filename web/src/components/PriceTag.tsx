import { qorAmount } from "../lib/format";

export interface PriceTagProps {
  /** Price in wei (1 QOR = 10^18 wei). 0 shows "Free". */
  wei: bigint;
  size?: "sm" | "md" | "lg";
  /** Maximum decimals shown. Default 4. */
  maxDecimals?: number;
}

export function PriceTag({ wei, size = "md", maxDecimals = 4 }: PriceTagProps) {
  if (wei === 0n) {
    return <span className={`price price--${size}`}>Free</span>;
  }
  const amount = qorAmount(wei, maxDecimals);
  const shown = amount === "0" ? `< ${maxDecimals > 0 ? `0.${"0".repeat(maxDecimals - 1)}1` : "1"}` : amount;
  return (
    <span className={`price price--${size}`} title={`${qorAmount(wei, 18)} QOR`}>
      <span className="price__amount">{shown}</span>
      <span className="price__unit">QOR</span>
    </span>
  );
}
