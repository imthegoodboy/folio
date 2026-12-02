import type { ReactNode } from "react";
import { MARKET_ADDRESS } from "../../lib/config";
import { NotConfigured } from "./NotConfigured";

export interface MarketRequiredProps {
  /** What cannot be shown without the contract, e.g. "your purchases". */
  what: string;
  /** Heading level of the "not configured" notice. Default 2. */
  level?: 1 | 2;
  children: ReactNode;
}

/** Renders children only when this build knows the FolioMarket address. */
export function MarketRequired({ what, level, children }: MarketRequiredProps) {
  if (!MARKET_ADDRESS) return <NotConfigured what={what} level={level} />;
  return <>{children}</>;
}
