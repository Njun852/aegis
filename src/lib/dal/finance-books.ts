import "server-only";

import { annualIncomeFigures, incomeFigures, standingAttention, standingFigures } from "@/lib/finance";
import { settleCosts, type PurchaseNote } from "@/lib/cost-of-sales";
import { fixedStart } from "@/lib/account-start";
import { statementFigures } from "@/lib/expenses";
import { allPurchases, type ShelfBatch } from "@/lib/purchase-records";
import { getDb } from "./db";
import type {
  AnnualIncomeFigures,
  BillDocument,
  CostingRecord,
  DateKey,
  IncomeFigures,
  InvoiceDocument,
  JobOrderDocument,
  MoneyAccount,
  MoneyAccountDocument,
  MonthKey,
  PaymentDocument,
  ReceiptDocument,
  ReconciliationDocument,
  StandingAttention,
  StandingFigures,
  StatementFigures,
  StockBatchDocument,
  SupplierDocument,
} from "@/types";

/**
 * A stored account as the rest of Finance reads it. Here rather than beside
 * the account screens because the month-end close, run from the command line,
 * must not load anything that needs a session.
 */
export function toAccount(doc: MoneyAccountDocument): MoneyAccount {
  return {
    ref: doc.ref,
    type: doc.type,
    bankKind: doc.bankKind,
    name: doc.name,
    institution: doc.institution,
    numberLast4: doc.numberLast4,
    openingBalanceCents: doc.openingBalanceCents,
    openingDate: doc.openingDate,
    ...(doc.knownBalance ? { knownBalance: doc.knownBalance } : {}),
    active: doc.active,
  };
}

/**
 * Everything on the business's costing sheet, for the cost of sales, read by
 * its id for the same reason `readBooksFor` is.
 */
export async function readPurchasesFor(businessId: string): Promise<{ records: CostingRecord[]; notes: PurchaseNote[] }> {
  const db = await getDb();
  const [receipts, jobs, suppliers, batches] = await Promise.all([
    db
      .collection<ReceiptDocument>("receipts")
      .find({ businessId })
      .project<Pick<ReceiptDocument, "ref" | "supplierRef" | "poNumber" | "receiptNo" | "receivedDate" | "lines" | "noBill">>({
        _id: 0,
        ref: 1,
        supplierRef: 1,
        poNumber: 1,
        receiptNo: 1,
        receivedDate: 1,
        lines: 1,
        noBill: 1,
      })
      .sort({ receivedDate: 1, createdAt: 1 })
      .toArray(),
    db.collection<JobOrderDocument>("jobOrders").find({ businessId }).toArray(),
    db.collection<SupplierDocument>("suppliers").find({ businessId }).project<{ ref: string; name: string }>({ _id: 0, ref: 1, name: 1 }).toArray(),
    db
      .collection<StockBatchDocument>("stockBatches")
      .find({ businessId })
      .project<ShelfBatch>({
        _id: 0,
        ref: 1,
        sku: 1,
        source: 1,
        supplier: 1,
        poNumber: 1,
        documentRef: 1,
        receivedAt: 1,
        quantityReceived: 1,
        unitCostCents: 1,
      })
      .toArray(),
  ]);
  const names = new Map(suppliers.map((doc) => [doc.ref, doc.name]));
  return { records: allPurchases(receipts, jobs, names, batches), notes: receipts };
}

/**
 * Every finance record of one business, read by its id. The month-end close
 * runs from a timer with no session, so it cannot use `tenantScope`; it names
 * the business explicitly, the way the Text Blast sweep does. Screens call
 * this only with the id their verified session gives them.
 */
export async function readBooksFor(businessId: string) {
  const db = await getDb();
  const [accountDocs, paymentDocs, invoiceDocs, billDocs, countDocs, bought] = await Promise.all([
    db.collection<MoneyAccountDocument>("moneyAccounts").find({ businessId }).toArray(),
    db.collection<PaymentDocument>("payments").find({ businessId, status: "recorded" }).toArray(),
    db.collection<InvoiceDocument>("invoices").find({ businessId }).toArray(),
    db.collection<BillDocument>("bills").find({ businessId }).toArray(),
    db.collection<ReconciliationDocument>("reconciliations").find({ businessId }).toArray(),
    readPurchasesFor(businessId),
  ]);
  return {
    accounts: accountDocs.map(toAccount),
    payments: paymentDocs,
    invoices: invoiceDocs,
    bills: billDocs,
    counts: countDocs,
    /** What counts as a cost: the purchases, and the bills less what they already count. `bills` is what is owed. */
    costs: settleCosts(bought.records, bought.notes, billDocs),
  };
}

export type Books = Awaited<ReturnType<typeof readBooksFor>>;

export function incomeOf(books: Books, month: MonthKey): IncomeFigures {
  return incomeFigures(month, books.invoices, books.costs.bills, books.payments, books.costs.purchases);
}

/** Sales less expenses for a month or a year: what the Financial Standing Report shows and freezes. */
export function statementOf(books: Books, period: string): StatementFigures {
  return statementFigures(period, books.invoices, books.costs.bills, books.payments, books.costs.purchases);
}

/** What is held and owed on a day, for the Overview's lower tiles and its alerts. Not part of any report's net income. */
export function standingOf(books: Books, asOf: DateKey): { standing: StandingFigures; attention: StandingAttention } {
  const standing = standingFigures(asOf, books.accounts, books.payments, books.invoices, books.bills);
  return { standing, attention: standingAttention(asOf, standing, books.invoices, books.bills, books.counts) };
}

/** The year's income with its twelve months: what the Annual Income Report freezes. */
export function annualIncomeOf(books: Books, year: string): AnnualIncomeFigures {
  return annualIncomeFigures(year, books.invoices, books.costs.bills, books.payments, books.costs.purchases);
}

export function accountNamesOf(books: Books): Record<string, string> {
  return Object.fromEntries(books.accounts.map((account) => [account.ref, account.name]));
}

/**
 * The first month anything is dated in: an account's opening, an invoice, a
 * bill or a payment. A purchase alone starts none: the costing records can go
 * back further than the books. Null when the business has no finance records, so a
 * business that switched Finance on and entered nothing gets no empty reports.
 */
export function firstMonthOf(books: Books): MonthKey | null {
  const days = [
    // A start moved earlier begins no month by itself; the older records entered after it do.
    ...books.accounts.map((account) => fixedStart(account).dateKey),
    // Opening balances are dated before the books begin; they start no month.
    ...books.invoices.filter((doc) => doc.status !== "void" && !doc.opening).map((doc) => doc.invoiceDate),
    ...books.bills.filter((doc) => doc.status !== "void" && !doc.opening).map((doc) => doc.billDate),
    ...books.payments.map((doc) => doc.paidOn),
  ].sort();
  return days[0] ? days[0].slice(0, 7) : null;
}
