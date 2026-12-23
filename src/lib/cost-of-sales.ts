import type { DayRange } from "@/lib/finance-periods";
import { bareDocNumber, sameName } from "@/lib/finance-clients";
import { lineTotal } from "@/lib/purchasing";
import type { BillDocument, CostingRecord, DateKey, ExpenseCategory, ExpenseRecord, JobBill, ReceiptDocument } from "@/types";

/**
 * Cost of sales comes from the costing sheet: every purchase on it counts, on
 * its own day, whether or not it was ever billed or paid. What went into
 * Inventory is the exception: it is on the shelf until a job order uses it, and
 * counts then.
 *
 * A bill for one of those purchases is what the shop owes for it, not a second
 * cost. It stays on Payables in full, but here only what it says beyond the
 * sheet (freight, a part nobody entered) still counts. Pure, so
 * `scripts/finance-check.ts` proves nothing is counted twice or left out.
 */

/** A supplier's receipt, or the parts of one job order that have no invoice yet. */
export interface CountedPurchase {
  /** GR-…, JO-…, or for its parts counted on another day "JO-… finished" and "JO-… checked 2026-12-20". */
  ref: string;
  dateKey: DateKey;
  label: string;
  amountCents: number;
  /** The category and line of the bill made from it, when there is one. */
  category: ExpenseCategory;
  line: string;
  records: CostingRecord[];
}

/** What is read of a receipt besides its lines: why it needs no bill, which may name the bill that has it. */
export interface PurchaseNote {
  ref: string;
  noBill?: { reason: string };
}

type CostBill = Pick<BillDocument, "ref" | "payee" | "supplierRef" | "receiptRef" | "moreReceiptRefs" | "reference" | "billDate" | "amountCents" | "category" | "status" | "opening" | "section" | "line">;

/** An unlinked bill is for a purchase only when their days are this close: suppliers start their numbers again. */
const SAME_INVOICE_DAYS = 45;
/** Centavos between a bill and its lines are rounding, not another cost. */
const ROUNDING_CENTS = 100;

const invoiceKey = (number: string) => bareDocNumber(number).replace(/[^a-z0-9]/gi, "").toLowerCase();
const daysApart = (a: DateKey, b: DateKey) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * The purchases to count, and the bills with whatever part of each is not
 * already one of them. A bill for what went into Inventory is no cost either:
 * its parts count as they are used. A bill is for a purchase when it was made from its
 * receipt, when the receipt was marked as billed on it, or when the supplier
 * and the invoice number are the same. `billedOn` says which bills each
 * purchase was found on.
 */
export function settleCosts<B extends CostBill>(
  records: CostingRecord[],
  notes: PurchaseNote[],
  bills: B[],
): { purchases: CountedPurchase[]; bills: B[]; billedOn: Map<string, string[]> } {
  const groups = new Map<string, CountedPurchase>();
  for (const record of records) {
    const counted = record.source === "used" ? "finished" : record.source === "checked" ? `checked ${record.date}` : "";
    // Of one job order, these are on other days than the parts with a PO No., so each day is a purchase of its own.
    const ref = record.receiptRef || (record.jobOrderRef && counted ? `${record.jobOrderRef} ${counted}` : record.jobOrderRef);
    if (!ref || !record.totalCents) continue;
    const group = groups.get(ref) ?? {
      ref,
      dateKey: record.date,
      label: record.receiptRef
        ? [record.supplierName, record.receiptNo || record.poNumber].filter(Boolean).join(" · ")
        : `${[record.plate, record.chargeTo].filter(Boolean).join(" · ") || ref} · ${record.source === "used" ? "parts used, no supplier invoice" : "parts with no supplier invoice yet"}`,
      amountCents: 0,
      category: "parts" as const,
      line: "",
      records: [],
    };
    group.amountCents += record.totalCents;
    group.records.push(record);
    groups.set(ref, group);
  }

  // What is left of each purchase for a bill to be for.
  const open = new Map([...groups].map(([ref, group]) => [ref, group.amountCents]));
  const named = new Map<string, string[]>();
  for (const note of notes) {
    const bill = note.noBill?.reason.match(/\bBL-\d+\b/)?.[0];
    if (bill) named.set(bill, [...(named.get(bill) ?? []), note.ref]);
  }
  const billedOn = new Map<string, string[]>();
  const found = (ref: string, bill: B) => {
    const on = billedOn.get(ref) ?? [];
    if (!on.includes(bill.ref)) billedOn.set(ref, [...on, bill.ref]);
  };

  const live = bills.filter((bill) => bill.status !== "void");
  const left = new Map(live.map((bill) => [bill.ref, bill.amountCents]));
  const take = (bill: B, refs: string[]) => {
    for (const ref of refs) {
      const part = Math.min(left.get(bill.ref) ?? 0, open.get(ref) ?? 0);
      if (part <= 0) continue;
      left.set(bill.ref, left.get(bill.ref)! - part);
      open.set(ref, open.get(ref)! - part);
      found(ref, bill);
    }
  };

  // The links people made come first, so a matching number never takes their purchase.
  const linked = new Set<string>();
  for (const bill of live) {
    const madeFrom = [...(bill.receiptRef ? [bill.receiptRef] : []), ...(bill.moreReceiptRefs ?? [])];
    const own = [...madeFrom, ...(named.get(bill.ref) ?? [])];
    if (own.length === 0) continue;
    own.forEach((ref) => {
      linked.add(ref);
      found(ref, bill);
    });
    // Owed from before the books began: no cost of any month, so neither is its purchase.
    if (bill.opening) {
      own.forEach((ref) => groups.delete(ref));
      continue;
    }
    for (const group of madeFrom.flatMap((ref) => groups.get(ref) ?? [])) {
      group.category = bill.category;
      group.line = bill.section === "costing" ? (bill.line ?? "").trim() : "";
    }
    take(bill, own);
  }

  const byInvoice = new Map<string, CountedPurchase[]>();
  for (const group of groups.values()) {
    const [first] = group.records;
    // A part used from Inventory may carry its delivery's number: the bill is for the delivery, never for the part again.
    const used = first.source === "checked" || first.source === "used";
    const key = linked.has(group.ref) || used ? "" : invoiceKey(first.receiptNo);
    if (key) byInvoice.set(key, [...(byInvoice.get(key) ?? []), group]);
  }
  for (const bill of live) {
    if (bill.opening || (left.get(bill.ref) ?? 0) <= 0) continue;
    const key = invoiceKey(bill.reference);
    const same = (key ? (byInvoice.get(key) ?? []) : []).filter(({ dateKey, records: [first] }) => {
      const supplier = (bill.supplierRef && bill.supplierRef === first.supplierRef) || sameName(bill.payee, first.supplierName);
      return supplier && daysApart(bill.billDate, dateKey) <= SAME_INVOICE_DAYS;
    });
    take(bill, same.map((group) => group.ref));
  }

  return {
    purchases: [...groups.values()].flatMap((group) => {
      const records = group.records.filter((record) => !record.onShelf);
      if (records.length === group.records.length) return [group];
      return records.length ? [{ ...group, records, amountCents: records.reduce((sum, record) => sum + (record.totalCents ?? 0), 0) }] : [];
    }),
    bills: bills.flatMap((bill) => {
      const rest = left.get(bill.ref);
      // Void, or for nothing on the sheet: as it is.
      if (rest === undefined || rest === bill.amountCents) return [bill];
      return rest > ROUNDING_CENTS ? [{ ...bill, amountCents: rest }] : [];
    }),
    billedOn,
  };
}

type JobReceipt = Pick<ReceiptDocument, "ref" | "supplierRef" | "receiptNo" | "poNumber" | "receivedDate" | "lines" | "noBill">;

/**
 * The supplier invoices behind a job order's parts, each with the bill it is
 * on. Ticking parts one by one saves a receipt for each, so those on the same
 * supplier invoice go together, the ones for other job orders too: one
 * invoice is one bill. With no invoice number, only this job order's parts
 * from the same supplier and PO go together.
 *
 * `receipts` are every posted one of these suppliers and `billedOn` is
 * `settleCosts` over them, so a receipt with a bill here is exactly one the
 * statement does not count again.
 */
export function jobBills(
  jobRef: string,
  receipts: JobReceipt[],
  names: Map<string, string>,
  billedOn: Map<string, string[]>,
): (Omit<JobBill, "bill"> & { billRef: string | null })[] {
  const jobsOf = (doc: JobReceipt) => doc.lines.flatMap((line) => (line.moveRef && line.purpose?.use === "job" ? (line.purpose.jobOrderRef ?? []) : []));
  const total = (doc: JobReceipt) => doc.lines.reduce((sum, line) => sum + (line.moveRef ? lineTotal(line) : 0), 0);
  const billOf = (doc: JobReceipt) => billedOn.get(doc.ref)?.[0] ?? null;
  const dated = receipts.filter((doc) => total(doc) > 0).sort((a, b) => a.receivedDate.localeCompare(b.receivedDate) || a.ref.localeCompare(b.ref));

  const seen = new Set<string>();
  return dated.flatMap((doc) => {
    if (seen.has(doc.ref) || !jobsOf(doc).includes(jobRef)) return [];
    const billRef = billOf(doc);
    const number = invoiceKey(doc.receiptNo);
    const together = (other: JobReceipt) => {
      if (other.ref === doc.ref) return true;
      if (seen.has(other.ref) || other.supplierRef !== doc.supplierRef || billOf(other) !== billRef) return false;
      if (billRef) return true;
      if (Boolean(other.noBill) !== Boolean(doc.noBill)) return false;
      if (number) return invoiceKey(other.receiptNo) === number && daysApart(other.receivedDate, doc.receivedDate) <= SAME_INVOICE_DAYS;
      return !invoiceKey(other.receiptNo) && (other.poNumber ?? "") === (doc.poNumber ?? "") && jobsOf(other).includes(jobRef);
    };
    const group = dated.filter(together);
    group.forEach((entry) => seen.add(entry.ref));
    const jobs = group.flatMap(jobsOf);
    return [
      {
        supplierRef: doc.supplierRef,
        supplierName: names.get(doc.supplierRef) ?? doc.supplierRef,
        receiptNo: doc.receiptNo,
        poNumber: [...new Set(group.map((entry) => entry.poNumber?.trim() ?? "").filter(Boolean))].join(", "),
        receivedDate: doc.receivedDate,
        receiptRefs: group.map((entry) => entry.ref),
        parts: jobs.filter((ref) => ref === jobRef).length,
        totalCents: group.reduce((sum, entry) => sum + total(entry), 0),
        otherJobs: [...new Set(jobs.filter((ref) => ref !== jobRef))].sort(),
        billRef,
        noBill: billRef ? "" : (doc.noBill?.reason ?? ""),
      },
    ];
  });
}

/**
 * Some days of the costing sheet as Finance shows it, newest first: the days'
 * purchases line by line, then each cost of sales entered as an expense,
 * such as work sent out. It adds up to the statement's cost of sales.
 */
export function costSheetRows(purchases: CountedPurchase[], expenses: ExpenseRecord[], days: DayRange): CostingRecord[] {
  const bought = purchases.filter((purchase) => purchase.dateKey >= days.from && purchase.dateKey <= days.to).flatMap((purchase) => purchase.records);
  const entered = expenses
    .filter((record) => record.kind === "bill" && record.section === "costing")
    .map((record): CostingRecord => ({
      key: record.ref,
      receiptRef: "",
      source: "expense",
      date: record.dateKey,
      day: "",
      poNumber: "",
      supplierRef: "",
      supplierName: record.payee,
      receiptNo: record.reference,
      description: record.remarks || record.line,
      qty: 1,
      unit: "",
      unitCostCents: record.amountCents,
      discount: null,
      totalCents: record.amountCents,
      use: "job",
      jobOrderRef: null,
      jobLineId: null,
      jobCancelled: false,
      plate: "",
      makeModel: "",
      chargeTo: "",
      drNos: [],
    }));
  return [...bought, ...entered].sort((a, b) => b.date.localeCompare(a.date));
}
