import { finishedRows, jobCostingRows, jobCostingTotals, purposeOf, recordsOfJob } from "@/lib/costing";
import { isPurchase } from "@/lib/costing-sheets";
import { saleRecorded } from "@/lib/job-orders";
import { lineTotal } from "@/lib/purchasing";
import { formatQuoteDay, manilaDateKey } from "@/lib/quotations";
import type { CostedJobLine, CostingRecord, JobCosting, JobOrderDocument, JobPurchase, QuoteBillTo, ReceiptDocument } from "@/types";

/**
 * What was bought, worked out from the stored receipts and job orders. Pure
 * and free of a session, because two sides read it: the Costing screens, as
 * the signed-in business, and Finance's books, which the month-end close also
 * reads from a timer. One calculation, so the costing sheet and the cost of
 * sales on the statement cannot disagree.
 */

/** Who a job is charged to, as the costing records name them: the company, else the person. */
export function chargeTo(billTo: Pick<QuoteBillTo, "name" | "company">): string {
  return billTo.company.trim() || billTo.name.trim();
}

/** Every posted purchase on these receipts that is for a job order, in their order, by job order. */
export function jobPurchasesOf(
  docs: Pick<ReceiptDocument, "ref" | "supplierRef" | "poNumber" | "receiptNo" | "receivedDate" | "lines">[],
  names: Map<string, string>,
  wanted: Set<string> | null = null,
): Map<string, JobPurchase[]> {
  const byJob = new Map<string, JobPurchase[]>();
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
      const own = byJob.get(jobRef);
      if (own) own.push(purchase);
      else byJob.set(jobRef, [purchase]);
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

/** A job order as Costing shows it: every part with what was bought or taken from stock for it. */
export function jobCostingOf(
  doc: JobOrderDocument,
  purchases: JobPurchase[] = [],
  batchOf?: (batchRef: string) => { poNumber: string; supplier: string } | undefined,
): JobCosting {
  const bought = withPurchases(doc, purchases);
  const all = jobCostingRows(bought.lines, bought.unmatched, batchOf);
  const cancelled = doc.status === "Cancelled";
  const finishedOn = saleRecorded(doc) ? (doc.costedOn ?? null) : null;
  // A cancelled job charges nothing and waits for nothing: only what was bought for it is left to settle.
  const rows = cancelled
    ? all.filter((row) => row.purchases.length > 0).map((row) => ({ ...row, chargedCents: null, outstandingQty: 0 }))
    : finishedOn
      ? finishedRows(all)
      : all;
  const madeOn = manilaDateKey(doc.createdAt);
  return {
    jobOrderRef: doc.ref,
    cancelled,
    drNos: doc.drNos ?? [],
    customer: chargeTo(doc.billTo),
    plate: doc.vehicle.plate,
    makeModel: doc.vehicle.makeModel,
    madeOn,
    day: formatQuoteDay(madeOn),
    finishedOn,
    rows,
    ...jobCostingTotals(rows),
    discountCents: doc.discountCents,
  };
}

/** Every posted line of these receipts, as the costing sheet writes it. */
export function receiptRecords(
  docs: Pick<ReceiptDocument, "ref" | "supplierRef" | "poNumber" | "receiptNo" | "receivedDate" | "lines">[],
  names: Map<string, string>,
  jobs: Map<string, JobOrderDocument>,
): CostingRecord[] {
  // Formatting a day is slow beside the rest, and a year of receipts shares few of them.
  const days = new Map<string, string>();
  const dayOf = (date: string) => {
    const known = days.get(date) ?? formatQuoteDay(date);
    days.set(date, known);
    return known;
  };
  return docs.flatMap((doc) =>
    doc.lines
      // A line not posted yet is not bought yet.
      .filter((line) => line.moveRef)
      .map((line): CostingRecord => {
        const purpose = purposeOf(line);
        const job = purpose.jobOrderRef ? (jobs.get(purpose.jobOrderRef) ?? null) : null;
        // A line imported from the old sheet has no job order: the sheet's own columns stand in.
        const sheet = job ? null : (line.sheet ?? null);
        return {
          key: `${doc.ref}:${line.id}`,
          receiptRef: doc.ref,
          source: "invoice",
          date: doc.receivedDate,
          day: dayOf(doc.receivedDate),
          poNumber: doc.poNumber ?? "",
          supplierRef: doc.supplierRef,
          supplierName: names.get(doc.supplierRef) ?? doc.supplierRef,
          receiptNo: doc.receiptNo,
          description: line.description,
          qty: line.qty,
          unit: line.unit,
          unitCostCents: line.unitCostCents,
          discount: line.discount ?? null,
          totalCents: lineTotal(line),
          use: purpose.use,
          jobOrderRef: purpose.jobOrderRef,
          jobLineId: job?.lines.some((entry) => entry.id === purpose.jobLineId) ? purpose.jobLineId : null,
          jobCancelled: job?.status === "Cancelled",
          plate: job?.vehicle.plate ?? "",
          makeModel: job?.vehicle.makeModel ?? sheet?.vehicle ?? "",
          chargeTo: job ? chargeTo(job.billTo) : (sheet?.chargeTo ?? ""),
          drNos: job?.drNos ?? sheet?.drNos ?? [],
        };
      }),
  );
}

/**
 * Everything bought, ever: each supplier invoice's lines on the day received,
 * and the parts of a job order with a PO No. or a cost typed on it but no
 * invoice yet, on the day it was made, and the rest of a finished one's, at
 * the quoted cost, on the day of its sale. Once such a part's invoice is
 * entered its receipt takes its place, so nothing is in twice. Parts taken
 * from stock were bought when they were stocked, and ones only quoted on a
 * job not finished are not bought yet.
 */
export function allPurchases(
  receipts: Pick<ReceiptDocument, "ref" | "supplierRef" | "poNumber" | "receiptNo" | "receivedDate" | "lines">[],
  jobs: JobOrderDocument[],
  names: Map<string, string>,
): CostingRecord[] {
  const byJob = jobPurchasesOf(receipts, names);
  return [
    ...receiptRecords(receipts, names, new Map(jobs.map((job) => [job.ref, job]))),
    ...jobs.flatMap((job) => recordsOfJob(jobCostingOf(job, byJob.get(job.ref)))),
  ].filter(isPurchase);
}
