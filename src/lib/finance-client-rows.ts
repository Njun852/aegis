import { expenseCategoryLabel, paperColumns } from "@/lib/finance";
import { clientKey, recordMatches } from "@/lib/finance-clients";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import type { BillSummary, InvoiceSummary } from "@/types";

/**
 * The Payables and Receivables tabs list one line per client. The lines and
 * the tiles above them are worked out on the server from every bill or
 * invoice, so the tab is sent only the lines; the records themselves load on
 * the client's own page. Searching by a record's details runs on the server
 * too (`searchClientsAction`), with the same matching as the client pages.
 */

// ---- Payables -----------------------------------------------------------------

export const supplierOf = (bill: BillSummary) => clientKey(bill.supplierRef, bill.payee);

/** What the search finds a bill by: who, its numbers, what it is for, who handles it, the dates and the amounts. */
export const billMatches = (bill: BillSummary, query: string) =>
  recordMatches(
    [
      bill.payee,
      bill.ref,
      bill.reference,
      bill.poNumber,
      bill.receiptRef,
      ...bill.moreReceiptRefs,
      ...bill.payments.flatMap((payment) => [payment.ref, payment.checkNo, payment.orNo]),
      expenseCategoryLabel(bill.category),
      bill.responsiblePerson,
      bill.remarks,
      bill.state,
      formatQuoteDay(bill.billDate),
      formatQuoteDay(bill.dueDate),
      formatMoney(bill.amountCents),
      formatMoney(bill.outstandingCents),
    ],
    query,
  );

/** One supplier's line on the Payables tab. */
export interface SupplierRow {
  key: string;
  name: string;
  ref: string | null;
  /** Bills that are not void. */
  count: number;
  lastDate: string;
  billedCents: number;
  paidCents: number;
  form2307Cents: number;
  outstandingCents: number;
  overdueCents: number;
  overdueCount: number;
  /** The soonest due date of a bill still owed. */
  nextDue: string;
}

export function supplierRows(bills: BillSummary[]): SupplierRow[] {
  const rows = new Map<string, SupplierRow>();
  for (const bill of bills) {
    const key = supplierOf(bill);
    const row =
      rows.get(key) ??
      ({
        key,
        name: bill.payee,
        ref: bill.supplierRef,
        count: 0,
        lastDate: "",
        billedCents: 0,
        paidCents: 0,
        form2307Cents: 0,
        outstandingCents: 0,
        overdueCents: 0,
        overdueCount: 0,
        nextDue: "",
      } satisfies SupplierRow);
    if (bill.state !== "Void") {
      row.count += 1;
      row.billedCents += bill.amountCents;
      row.paidCents += bill.paidCents;
      row.form2307Cents += paperColumns(bill.payments).form2307Cents;
      row.outstandingCents += bill.outstandingCents;
      if (bill.billDate > row.lastDate) row.lastDate = bill.billDate;
      if (bill.outstandingCents > 0) {
        if (bill.daysUntilDue < 0) {
          row.overdueCents += bill.outstandingCents;
          row.overdueCount += 1;
        }
        if (!row.nextDue || bill.dueDate < row.nextDue) row.nextDue = bill.dueDate;
      }
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.outstandingCents - a.outstandingCents || a.name.localeCompare(b.name));
}

/** A count of records and what is still owed on them. */
export interface Owed {
  count: number;
  cents: number;
}

const owed = <T extends { outstandingCents: number }>(list: T[]): Owed => ({
  count: list.length,
  cents: list.reduce((total, record) => total + record.outstandingCents, 0),
});

export interface PayablesTotals {
  outstanding: Owed;
  overdue: Owed;
  dueSoon: Owed;
  notDue: Owed;
  /** Whether there is any bill at all, void ones included. */
  any: boolean;
}

export function payablesTotals(bills: BillSummary[]): PayablesTotals {
  const outstanding = bills.filter((bill) => bill.outstandingCents > 0);
  const inGroups = (...keys: BillSummary["group"][]) => outstanding.filter((bill) => keys.includes(bill.group));
  return {
    outstanding: owed(outstanding),
    overdue: owed(inGroups("overdue", "critical-overdue")),
    dueSoon: owed(inGroups("due-today", "due-7")),
    notDue: owed(inGroups("due-30", "due-later")),
    any: bills.length > 0,
  };
}

// ---- Receivables --------------------------------------------------------------

export const customerOf = (invoice: InvoiceSummary) => clientKey(invoice.customerRef, invoice.customerName);

/** What the search finds an invoice by: who, its numbers and job order, the follow-up, the dates and the amounts. */
export const invoiceMatches = (invoice: InvoiceSummary, query: string) =>
  recordMatches(
    [
      invoice.customerName,
      invoice.number,
      invoice.ref,
      invoice.jobOrderRef,
      invoice.drNumber,
      invoice.poNumber,
      invoice.unit,
      ...invoice.payments.flatMap((payment) => [payment.ref, payment.checkNo, payment.orNo]),
      invoice.state === "Paid" ? "Collected" : invoice.state,
      invoice.followUp.responsiblePerson,
      invoice.followUp.remarks,
      invoice.followUp.reasonUnpaid,
      invoice.followUp.nextAction,
      formatQuoteDay(invoice.invoiceDate),
      formatQuoteDay(invoice.dueDate),
      formatMoney(invoice.amountCents),
      formatMoney(invoice.outstandingCents),
    ],
    query,
  );

/** One customer's line on the Receivables tab. */
export interface CustomerRow {
  key: string;
  name: string;
  ref: string | null;
  /** Invoices that are not void. */
  count: number;
  lastDate: string;
  billedCents: number;
  collectedCents: number;
  form2307Cents: number;
  outstandingCents: number;
  lateCents: number;
  over90Cents: number;
  needFollowUp: number;
}

export function customerRows(invoices: InvoiceSummary[]): CustomerRow[] {
  const rows = new Map<string, CustomerRow>();
  for (const invoice of invoices) {
    const key = customerOf(invoice);
    const row =
      rows.get(key) ??
      ({
        key,
        name: invoice.customerName,
        ref: invoice.customerRef,
        count: 0,
        lastDate: "",
        billedCents: 0,
        collectedCents: 0,
        form2307Cents: 0,
        outstandingCents: 0,
        lateCents: 0,
        over90Cents: 0,
        needFollowUp: 0,
      } satisfies CustomerRow);
    if (invoice.state !== "Void") {
      row.count += 1;
      row.billedCents += invoice.amountCents;
      row.collectedCents += invoice.collectedCents;
      row.form2307Cents += paperColumns(invoice.payments).form2307Cents;
      row.outstandingCents += invoice.outstandingCents;
      if (invoice.invoiceDate > row.lastDate) row.lastDate = invoice.invoiceDate;
      if (invoice.outstandingCents > 0 && invoice.bucket === "61-90") row.lateCents += invoice.outstandingCents;
      if (invoice.outstandingCents > 0 && invoice.bucket === "90+") row.over90Cents += invoice.outstandingCents;
      if (invoice.outstandingCents > 0 && invoice.problems.length > 0) row.needFollowUp += 1;
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.outstandingCents - a.outstandingCents || a.name.localeCompare(b.name));
}

export interface ReceivablesTotals {
  outstanding: Owed;
  late: Owed;
  over90: Owed;
  /** Invoices still owed whose follow-up is missing what it needs. */
  needFollowUp: number;
  /** Whether there is any invoice at all, void ones included. */
  any: boolean;
}

export function receivablesTotals(invoices: InvoiceSummary[]): ReceivablesTotals {
  const outstanding = invoices.filter((invoice) => invoice.outstandingCents > 0);
  return {
    outstanding: owed(outstanding),
    late: owed(outstanding.filter((invoice) => invoice.bucket === "61-90")),
    over90: owed(outstanding.filter((invoice) => invoice.bucket === "90+")),
    needFollowUp: outstanding.filter((invoice) => invoice.problems.length > 0).length,
    any: invoices.length > 0,
  };
}

/** The client keys whose name, or any of whose records, match the search. */
export function matchingClients<T>(records: T[], keyOf: (record: T) => string, matches: (record: T, query: string) => boolean, query: string): string[] {
  const keys = new Set<string>();
  for (const record of records) if (matches(record, query)) keys.add(keyOf(record));
  return [...keys];
}
