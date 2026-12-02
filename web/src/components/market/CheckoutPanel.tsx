import type { ReactNode } from "react";
import { formatDuration } from "../../lib/format";
import type { ListingDetail } from "../../types";
import { Button, ButtonLink } from "../Button";
import { Callout } from "../Callout";
import { Icon } from "../Icon";
import { PriceTag } from "../PriceTag";
import { Stepper, type Step } from "../Stepper";

/**
 * Where the visitor is in checkout:
 * connect → needs-key (no Folio key on this device) → ready → buying → waiting-delivery → delivered.
 * Terminal states: owned (already bought), own-listing, sold-out, inactive.
 */
export type CheckoutPhase = "connect" | "needs-key" | "ready" | "buying" | "waiting-delivery" | "delivered" | "owned" | "own-listing" | "sold-out" | "inactive";

export interface CheckoutPanelProps {
  listing: ListingDetail;
  phase: CheckoutPhase;
  /** Pay the listing price into escrow. */
  onBuy?: () => void;
  onConnect?: () => void;
  /** Progress of the buy flow (top-up, sign intent, pay, wait for delivery). */
  steps?: Step[];
  /** Error from the last attempt, as a sentence. */
  error?: string | null;
  /** Purchase id once paid (links to the library / viewer). */
  purchaseId?: string;
  /** The Folio key's balance does not cover price + gas: explain the top-up. */
  needsTopUp?: boolean;
  /** Extra content under the button, e.g. a balance line. */
  footer?: ReactNode;
}

function Term({ icon, children }: { icon: "clock" | "shield" | "scale" | "refresh" | "box"; children: ReactNode }) {
  return (
    <li className="checkout__term">
      <Icon name={icon} size={18} />
      <span>{children}</span>
    </li>
  );
}

export function CheckoutPanel({ listing, phase, onBuy, onConnect, steps, error, purchaseId, needsTopUp, footer }: CheckoutPanelProps) {
  const soldLine = listing.supply > 0 ? `${listing.sold} of ${listing.supply} sold` : `${listing.sold} sold`;
  return (
    <aside className="checkout" aria-label="Buy this file">
      <div className="checkout__price">
        <PriceTag wei={listing.priceWei} size="lg" />
        <span className="checkout__sold">{soldLine}</span>
      </div>

      <ul className="checkout__terms">
        <Term icon="box">Your payment is held by the FolioMarket contract until the key is delivered.</Term>
        <Term icon="clock">The seller has {formatDuration(listing.deliveryWindow)} to deliver. After that, the payment can be refunded to you.</Term>
        {listing.disputeWindow > 0 && listing.arbiter ? (
          <Term icon="scale">After delivery you have {formatDuration(listing.disputeWindow)} to open a dispute; the listing's arbiter decides.</Term>
        ) : (
          <Term icon="shield">No dispute window: the payment goes to the seller as soon as the key is delivered.</Term>
        )}
      </ul>

      <div className="checkout__action">
        {phase === "connect" && (
          <Button size="lg" block icon="wallet" onClick={onConnect} disabled={!onConnect}>
            Connect QoreX to buy
          </Button>
        )}
        {phase === "needs-key" && (
          <>
            <ButtonLink to="/account" size="lg" block icon="key">
              Set up your Folio key
            </ButtonLink>
            <p className="checkout__fine">A Folio key is created in this browser. The seller seals the file to it, so only you can open it.</p>
          </>
        )}
        {phase === "ready" && (
          <>
            <Button size="lg" block onClick={onBuy} disabled={!onBuy}>
              {listing.priceWei === 0n ? "Get this file" : "Buy with escrow"}
            </Button>
            {needsTopUp && <p className="checkout__fine">QoreX will first ask you to top up your Folio key so it can pay the price and the network fee.</p>}
          </>
        )}
        {phase === "buying" && (
          <Button size="lg" block loading>
            Buying
          </Button>
        )}
        {phase === "waiting-delivery" && (
          <Callout tone="info" icon="clock" title="Paid. Waiting for the seller to deliver.">
            The key is sealed to your Folio key as soon as the seller's browser or delivery bot picks up the purchase. You can leave this page.
          </Callout>
        )}
        {(phase === "delivered" || phase === "owned") && purchaseId && (
          <ButtonLink to={`/view/${purchaseId}`} size="lg" block icon="eye">
            Open the file
          </ButtonLink>
        )}
        {phase === "own-listing" && (
          <ButtonLink to="/dashboard" size="lg" block variant="secondary" icon="dashboard">
            Manage in your dashboard
          </ButtonLink>
        )}
        {phase === "sold-out" && <Callout tone="info" title="Sold out">Every copy the seller offered has been bought.</Callout>}
        {phase === "inactive" && <Callout tone="info" title="Not for sale">The seller has paused this listing.</Callout>}
      </div>

      {steps && steps.length > 0 && (
        <div className="checkout__steps">
          <Stepper steps={steps} label="Purchase progress" />
        </div>
      )}
      {error && (
        <Callout tone="error" live>
          {error}
        </Callout>
      )}
      {footer}
    </aside>
  );
}
