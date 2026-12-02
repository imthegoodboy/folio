import type { ReactNode } from "react";
import { MARKET_ADDRESS } from "../../lib/config";
import { NotConfigured } from "./NotConfigured";

/** Renders children only when this build knows the FolioMarket address. */
export function MarketRequired({ what, children }: { what: string; children: ReactNode }) {
  if (!MARKET_ADDRESS) return <NotConfigured what={what} />;
  return <>{children}</>;
}
