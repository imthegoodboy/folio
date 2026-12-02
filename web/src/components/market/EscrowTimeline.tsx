import type { PurchaseSummary } from "../../types";
import { formatDate } from "../../lib/format";
import { Stepper, type Step } from "../Stepper";
import { TimeLeft } from "./TimeLeft";

export interface EscrowTimelineProps {
  purchase: PurchaseSummary;
  /** The listing has an arbiter, so a dispute step exists. */
  disputable?: boolean;
  /** Transaction hashes for steps, when known. */
  tx?: { paid?: string; delivered?: string; closed?: string };
}

/** Where the payment is: Paid → Delivered → Released, or Refunded, or Disputed → Resolved. */
export function EscrowTimeline({ purchase: p, disputable, tx }: EscrowTimelineProps) {
  const waiting = p.status === "awaiting" || p.status === "paid";
  const delivered = Boolean(p.deliveredAt);
  const steps: Step[] = [
    {
      id: "paid",
      title: "Paid into escrow",
      description: `The contract holds the payment, not Folio or the seller. ${formatDate(p.paidAt)}.`,
      status: "done",
      txHash: tx?.paid ?? p.txHash,
    },
    {
      id: "delivered",
      title: "Key delivered to the buyer",
      description: delivered
        ? `Sealed to the buyer's Folio key with ML-KEM-1024. ${formatDate(p.deliveredAt!)}.`
        : waiting && p.deliverBy
          ? <TimeLeft until={p.deliverBy} prefix="The seller has " ended="The delivery window passed: the payment can be refunded" />
          : "Not delivered.",
      status: delivered ? "done" : waiting ? "active" : "skipped",
      txHash: tx?.delivered,
    },
  ];

  if (disputable || p.status === "disputed" || p.status === "resolved") {
    const disputeOpen = p.status === "delivered" && p.disputeUntil !== undefined && p.disputeUntil > Date.now() / 1000;
    steps.push({
      id: "dispute",
      title: p.status === "disputed" ? "Dispute opened" : p.status === "resolved" ? "Dispute resolved" : "Dispute window",
      description:
        p.status === "disputed"
          ? "The arbiter named in the listing decides how the payment is split."
          : p.status === "resolved"
            ? `The arbiter gave ${((p.buyerBps ?? 0) / 100).toLocaleString()}% to the buyer and the rest to the seller.`
            : disputeOpen
              ? <TimeLeft until={p.disputeUntil!} prefix="The buyer can dispute for " />
              : delivered
                ? "Closed."
                : "Opens after delivery.",
      status: p.status === "disputed" ? "active" : p.status === "resolved" ? "done" : disputeOpen ? "active" : delivered ? "done" : waiting ? "pending" : "skipped",
    });
  }

  const final: Step =
    p.status === "released"
      ? { id: "end", title: "Released to the seller", description: "The seller can withdraw it.", status: "done", txHash: tx?.closed }
      : p.status === "refunded"
        ? { id: "end", title: "Refunded to the buyer", description: "The buyer can withdraw it.", status: "done", txHash: tx?.closed }
        : p.status === "resolved"
          ? { id: "end", title: "Split paid out", description: "Both sides can withdraw their share.", status: "done", txHash: tx?.closed }
          : {
              id: "end",
              title: "Released to the seller",
              description: "When the buyer confirms, or when the dispute window ends.",
              status: "pending",
            };
  steps.push(final);
  return <Stepper steps={steps} label="Escrow progress" />;
}
