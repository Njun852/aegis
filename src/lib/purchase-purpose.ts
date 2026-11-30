import { tidyPurpose } from "@/lib/costing";
import type { PurchasePurpose, PurchaseUse } from "@/types";

const USES: PurchaseUse[] = ["stock", "job", "shop"];

/** What a purchase is for as sent by the browser, or null when it does not say. */
export function readPurpose(raw: unknown): PurchasePurpose | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  const use = USES.find((entry) => entry === value.use);
  if (!use) return null;
  const text = (field: unknown, max: number) => (typeof field === "string" ? field.trim().slice(0, max) : "");
  return tidyPurpose({
    use,
    jobOrderRef: text(value.jobOrderRef, 20) || null,
    jobLineId: text(value.jobLineId, 40) || null,
  });
}
