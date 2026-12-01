import { FEE_KINDS } from "@/lib/finance";
import type { FeeKind, PaymentFeeInput } from "@/types";

const FEE_KEYS: FeeKind[] = FEE_KINDS.map((entry) => entry.key);

/** A fee as the browser sent it, or null for none. The amount is checked against the payment on the server. */
export function readFee(raw: unknown): PaymentFeeInput | null {
  if (!raw || typeof raw !== "object") return null;
  const fee = raw as Partial<PaymentFeeInput>;
  const amount = typeof fee.cents === "number" && Number.isInteger(fee.cents) ? fee.cents : Number.NaN;
  if (amount === 0) return null;
  return {
    cents: amount,
    kind: FEE_KEYS.includes(fee.kind as FeeKind) ? (fee.kind as FeeKind) : ("" as FeeKind),
    ruleRef: (typeof fee.ruleRef === "string" ? fee.ruleRef.trim().slice(0, 20) : "") || null,
  };
}
