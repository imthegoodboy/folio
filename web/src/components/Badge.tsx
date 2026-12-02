import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export type BadgeVariant = "solid" | "outline" | "dashed" | "muted";

export interface BadgeProps {
  /** solid: white fill; outline: 1px border; dashed: dashed border (pending); muted: grey text. */
  variant?: BadgeVariant;
  icon?: IconName;
  children: ReactNode;
  title?: string;
}

export function Badge({ variant = "outline", icon, children, title }: BadgeProps) {
  return (
    <span className={`badge badge--${variant}`} title={title}>
      {icon && <Icon name={icon} size={14} strokeWidth={2} />}
      <span>{children}</span>
    </span>
  );
}

/**
 * Purchase and share states. `awaiting` and `paid` are both the contract's
 * `Paid` status: buyers see "Awaiting delivery", sellers see "Paid".
 */
export type PurchaseStatusKey = "paid" | "awaiting" | "delivered" | "released" | "refunded" | "disputed" | "resolved" | "shared";

const STATUS: Record<PurchaseStatusKey, { label: string; icon: IconName; variant: BadgeVariant; hint: string }> = {
  paid: { label: "Paid", icon: "clock", variant: "dashed", hint: "Payment is in escrow and the file is not delivered yet." },
  awaiting: { label: "Awaiting delivery", icon: "clock", variant: "dashed", hint: "Payment is in escrow until the seller delivers the key." },
  delivered: { label: "Delivered", icon: "check", variant: "outline", hint: "The key was delivered; the dispute window may still be open." },
  released: { label: "Released", icon: "checkCircle", variant: "solid", hint: "The seller has been paid." },
  refunded: { label: "Refunded", icon: "refresh", variant: "muted", hint: "The payment went back to the buyer." },
  disputed: { label: "Disputed", icon: "alert", variant: "outline", hint: "The buyer opened a dispute; the arbiter decides the split." },
  resolved: { label: "Resolved", icon: "scale", variant: "outline", hint: "The arbiter split the payment." },
  shared: { label: "Shared", icon: "send", variant: "outline", hint: "Sent directly, without a payment." },
};

export const STATUS_LABEL = Object.fromEntries(Object.entries(STATUS).map(([k, v]) => [k, v.label])) as Record<PurchaseStatusKey, string>;

/** FolioMarket `Status` enum: None, Paid, Delivered, Disputed, Released, Refunded, Resolved. */
export function statusFromChain(value: number, viewer: "buyer" | "seller" = "buyer"): PurchaseStatusKey | null {
  switch (value) {
    case 1:
      return viewer === "buyer" ? "awaiting" : "paid";
    case 2:
      return "delivered";
    case 3:
      return "disputed";
    case 4:
      return "released";
    case 5:
      return "refunded";
    case 6:
      return "resolved";
    default:
      return null;
  }
}

export interface StatusBadgeProps {
  status: PurchaseStatusKey;
  /** Replace the default label. */
  label?: string;
}

export function StatusBadge({ status, label }: StatusBadgeProps) {
  const s = STATUS[status];
  return (
    <Badge variant={s.variant} icon={s.icon} title={s.hint}>
      {label ?? s.label}
    </Badge>
  );
}
