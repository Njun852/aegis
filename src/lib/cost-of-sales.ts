import { bareDocNumber, sameName } from "@/lib/finance-clients";
import type { BillDocument, CostingRecord, DateKey, ExpenseCategory, ExpenseRecord } from "@/types";

/**
 * Cost of sales comes from the costing sheet: every purchase on it counts, on
 * its own day, whether or not it was ever billed or paid.
 *
 * A bill for one of those purchases is what the shop owes for it, not a second
 * cost. It stays on Payables in full, but here only what it says beyond the
 * sheet (freight, a part nobody entered) still counts. Pure, so
 * `scripts/finance-check.ts` proves nothing is counted twice or left out.
 */

/** A supplier's receipt, or the parts of one job order that have no invoice yet. */
export interface CountedPurchase {
  /** GR-… or JO-…. */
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

type CostBill = Pick<BillDocument, "ref" | "payee" | "supplierRef" | "receiptRef" | "reference" | "billDate" | "amountCents" | "category" | "status" | "opening" | "section" | "line">;

/** An unlinked bill is for a purchase only when their days are this close: suppliers start their numbers again. */
const SAME_INVOICE_DAYS = 45;
/** Centavos between a bill and its lines are rounding, not another cost. */
const ROUNDING_CENTS = 100;

const invoiceKey = (number: string) => bareDocNumber(number).replace(/[^a-z0-9]/gi, "").toLowerCase();
const daysApart = (a: DateKey, b: DateKey) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/**
 * The purchases to count, and the bills with whatever part of each is not
 * already one of them. A bill is for a purchase when it was made from its
 * receipt, when the receipt was marked as billed on it, or when the supplier
 * and the invoice number are the same.
 */
export function settleCosts<B extends CostBill>(records: CostingRecord[], notes: PurchaseNote[], bills: B[]): { purchases: CountedPurchase[]; bills: B[] } {
  const groups = new Map<string, CountedPurchase>();
  for (const record of records) {
    const ref = record.receiptRef || record.jobOrderRef;
    if (!ref || !record.totalCents) continue;
    const group = groups.get(ref) ?? {
      ref,
      dateKey: record.date,
      label: record.receiptRef
        ? [record.supplierName, record.receiptNo || record.poNumber].filter(Boolean).join(" · ")
        : `${[record.plate, record.chargeTo].filter(Boolean).join(" · ") || ref} · parts with no supplier invoice yet`,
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
  const billedOn = new Map<string, string[]>();
  for (const note of notes) {
    const named = note.noBill?.reason.match(/\bBL-\d+\b/)?.[0];
    if (named) billedOn.set(named, [...(billedOn.get(named) ?? []), note.ref]);
  }

  const live = bills.filter((bill) => bill.status !== "void");
  const left = new Map(live.map((bill) => [bill.ref, bill.amountCents]));
  const take = (bill: B, refs: string[]) => {
    for (const ref of refs) {
      const part = Math.min(left.get(bill.ref) ?? 0, open.get(ref) ?? 0);
      if (part <= 0) continue;
      left.set(bill.ref, left.get(bill.ref)! - part);
      open.set(ref, open.get(ref)! - part);
    }
  };

  // The links people made come first, so a matching number never takes their purchase.
  const linked = new Set<string>();
  for (const bill of live) {
    const own = [...(bill.receiptRef ? [bill.receiptRef] : []), ...(billedOn.get(bill.ref) ?? [])];
    if (own.length === 0) continue;
    own.forEach((ref) => linked.add(ref));
    const group = bill.receiptRef ? groups.get(bill.receiptRef) : undefined;
    // Owed from before the books began: no cost of any month, so neither is its purchase.
    if (bill.opening) {
      own.forEach((ref) => groups.delete(ref));
      continue;
    }
    if (group) {
      group.category = bill.category;
      group.line = bill.section === "costing" ? (bill.line ?? "").trim() : "";
    }
    take(bill, own);
  }

  const byInvoice = new Map<string, CountedPurchase[]>();
  for (const group of groups.values()) {
    const key = linked.has(group.ref) ? "" : invoiceKey(group.records[0].receiptNo);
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
    purchases: [...groups.values()],
    bills: bills.flatMap((bill) => {
      const rest = left.get(bill.ref);
      // Void, or for nothing on the sheet: as it is.
      if (rest === undefined || rest === bill.amountCents) return [bill];
      return rest > ROUNDING_CENTS ? [{ ...bill, amountCents: rest }] : [];
    }),
  };
}

/**
 * A month of the costing sheet as Finance shows it, newest first: the month's
 * purchases line by line, then each cost of sales entered as an expense,
 * such as work sent out. It adds up to Less: Cost of Sales.
 */
export function costSheetRows(purchases: CountedPurchase[], expenses: ExpenseRecord[], month: string): CostingRecord[] {
  const bought = purchases.filter((purchase) => purchase.dateKey.startsWith(`${month}-`)).flatMap((purchase) => purchase.records);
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
