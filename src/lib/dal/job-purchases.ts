import "server-only";

import { tidyPurpose } from "@/lib/costing";
import { lineTotal } from "@/lib/purchasing";
import { InputError } from "./refs";
import { tenantScope } from "./tenant";
import type {
  CostedJobLine,
  JobOrderDocument,
  JobPurchase,
  PurchasePurpose,
  ReceiptDocument,
  SupplierDocument,
} from "@/types";

/**
 * What was bought from suppliers for job orders, read from the receipts. The
 * receipt is the one record of a purchase; a job order's cost is worked out
 * from it each time, so the two can never disagree.
 */
const receipts = () => tenantScope<ReceiptDocument>("receipts");
const suppliers = () => tenantScope<SupplierDocument>("suppliers");
const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");

/** Every posted purchase for the given job orders (all of them when none are named), oldest first, by job order. */
export async function listJobPurchases(jobRefs?: string[]): Promise<Map<string, JobPurchase[]>> {
  const byJob = new Map<string, JobPurchase[]>();
  if (jobRefs && jobRefs.length === 0) return byJob;
  const wanted = jobRefs ? new Set(jobRefs) : null;
  const [receiptCollection, supplierCollection] = await Promise.all([receipts(), suppliers()]);
  const docs = await receiptCollection
    .find({ "lines.purpose.jobOrderRef": jobRefs ? { $in: jobRefs } : { $type: "string" } })
    .sort({ receivedDate: 1, createdAt: 1 })
    .toArray();
  if (docs.length === 0) return byJob;
  const supplierDocs = await supplierCollection.find({}).project<{ ref: string; name: string }>({ ref: 1, name: 1 }).toArray();
  const names = new Map(supplierDocs.map((doc) => [doc.ref, doc.name]));

  for (const doc of docs) {
    for (const line of doc.lines) {
      const jobRef = line.purpose?.use === "job" ? line.purpose.jobOrderRef : null;
      // A line not posted yet is not bought yet.
      if (!jobRef || !line.moveRef || (wanted && !wanted.has(jobRef))) continue;
      const purchase: JobPurchase = {
        receiptRef: doc.ref,
        receiptLineId: line.id,
        jobOrderRef: jobRef,
        jobLineId: line.purpose?.jobLineId ?? null,
        description: line.description,
        qty: line.qty,
        unit: line.unit,
        listCents: line.discount?.listCents ?? line.unitCostCents,
        discount: line.discount ?? null,
        costCents: lineTotal(line),
        supplierRef: doc.supplierRef,
        supplierName: names.get(doc.supplierRef) ?? doc.supplierRef,
        poNumber: doc.poNumber ?? "",
        receiptNo: doc.receiptNo,
        receivedDate: doc.receivedDate,
      };
      byJob.set(jobRef, [...(byJob.get(jobRef) ?? []), purchase]);
    }
  }
  return byJob;
}

/**
 * A job order's lines with what was bought for each, and what was bought and
 * charged on none of them: never matched, or matched to a line since removed
 * from the quotation.
 */
export function withPurchases(
  doc: Pick<JobOrderDocument, "lines">,
  purchases: JobPurchase[] = [],
): { lines: CostedJobLine[]; unmatched: JobPurchase[] } {
  const ids = new Set(doc.lines.map((line) => line.id));
  return {
    lines: doc.lines.map((line) => ({ ...line, purchases: purchases.filter((purchase) => purchase.jobLineId === line.id) })),
    unmatched: purchases.filter((purchase) => !purchase.jobLineId || !ids.has(purchase.jobLineId)),
  };
}

/** "Brake pads × 1 from Sanden (PO 37345, invoice 4842)", for a job order's history. */
export function purchaseWording(purchase: {
  description: string;
  qty: number;
  supplierName: string;
  poNumber: string;
  receiptNo: string;
}): string {
  const numbers = [purchase.poNumber && `PO ${purchase.poNumber}`, purchase.receiptNo && `invoice ${purchase.receiptNo}`].filter(Boolean);
  return `${purchase.description} × ${purchase.qty} from ${purchase.supplierName}${numbers.length ? ` (${numbers.join(", ")})` : ""}`;
}

/**
 * Refuses purchases for a job order that is not there or was cancelled, or
 * for a line it does not have. `keep` is the job order a purchase is already
 * for, which may have been cancelled since.
 */
export async function assertPurposes(
  lines: { description: string; purpose?: PurchasePurpose | null }[],
  keep: string | null = null,
): Promise<void> {
  const linked = lines.flatMap((line) => {
    const purpose = line.purpose ? tidyPurpose(line.purpose) : null;
    return purpose?.jobOrderRef ? [{ description: line.description, ref: purpose.jobOrderRef, lineId: purpose.jobLineId }] : [];
  });
  if (linked.length === 0) return;
  const collection = await jobOrders();
  const docs = await collection.find({ ref: { $in: [...new Set(linked.map((entry) => entry.ref))] } }).toArray();
  for (const entry of linked) {
    const job = docs.find((doc) => doc.ref === entry.ref);
    if (!job) throw new InputError(`${entry.description}: ${entry.ref} is no longer on file.`);
    if (job.status === "Cancelled" && entry.ref !== keep) {
      throw new InputError(`${entry.description}: ${entry.ref} was cancelled, so nothing can be bought for it.`);
    }
    if (entry.lineId && !job.lines.some((line) => line.id === entry.lineId)) {
      throw new InputError(`${entry.description}: that line is no longer on ${entry.ref}. Reload and pick it again.`);
    }
  }
}
