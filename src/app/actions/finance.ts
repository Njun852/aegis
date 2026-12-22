"use server";

import { revalidatePath } from "next/cache";
import { requireModule } from "@/lib/dal/businesses";
import { DuplicateError, financeActor } from "@/lib/dal/finance";
import { hasCapability } from "@/lib/dal/session";
import { addAttachment } from "@/lib/dal/finance-attachments";
import { createFeeRule, listFeeRules, updateFeeRule } from "@/lib/dal/finance-fees";
import { addIntake, discardIntake, postIntake, readIntake, scanForEntry } from "@/lib/dal/finance-intake";
import { recordMoney, setPaymentPapers, type MoneyEntryResult } from "@/lib/dal/finance-money";
import {
  createAccount,
  listAccountSummaries,
  loadAccountHistory,
  nextPcvNumber,
  recordCount,
  recordTransfer,
  resolveCount,
  setAccountActive,
  updateAccount,
  voidPayment,
} from "@/lib/dal/finance-accounts";
import { createBill, deleteExpense, jobBillDraft, listBills, listExpenseLines, recordBillPayment, setReceiptNoBill, updateBill, updateExpense, voidBill, voidBillPayment } from "@/lib/dal/finance-bills";
import { issueRevision } from "@/lib/dal/finance-close";
import { loadFigureRows, loadReport } from "@/lib/dal/finance-reports";
import { generateFinanceSummary } from "@/lib/ai/finance-summary";
import type { FinanceSummary } from "@/lib/finance-summary";
import { verifySession } from "@/lib/dal/session";
import { isDateKey, isMonthKey, isYearKey } from "@/lib/finance-periods";
import {
  createInvoice,
  listInvoices,
  recordCollection,
  saveFollowUp,
  updateInvoice,
  voidCollection,
  voidInvoice,
} from "@/lib/dal/finance-invoices";
import { InputError } from "@/lib/dal/refs";
import { manilaDateKey } from "@/lib/booking-slots";
import { HISTORY_PAGE, periodKey, type HistoryPeriod } from "@/lib/account-periods";
import { billMatches, customerOf, invoiceMatches, matchingClients, supplierOf } from "@/lib/finance-client-rows";
import { listClientDocTypes, setClientDocType } from "@/lib/dal/finance-clients";
import { isDocType, resolveDocTypes } from "@/lib/finance-clients";
import { EXPENSE_CATEGORIES, FEE_KINDS, MONEY_NATURES } from "@/lib/finance";
import { EXPENSE_LINE_MAX, isExpenseSection } from "@/lib/expenses";
import { PAYMENT_TYPE_MAX_LENGTH } from "@/lib/payment-types";
import { PCV_MAX_LENGTH } from "@/lib/pcv";
import { readFee } from "@/lib/read-fee";
import type {
  AccountHistoryLine,
  AiFailure,
  ArFollowUp,
  BillInput,
  BillPaymentInput,
  CollectionInput,
  DuplicateMatch,
  ExpenseCategory,
  ExpenseEdit,
  ExpenseSection,
  FeeKind,
  FeeRuleInput,
  FigureSource,
  FinanceReportKind,
  IntakeExtraction,
  IntakePostInput,
  IntakeStatus,
  InvoiceInput,
  JobBillForm,
  MoneyAccountInput,
  MoneyEntryInput,
  MoneyNature,
  PaymentPapers,
  SourceRow,
  TransferInput,
} from "@/types";

/** A refused save that may be a duplicate carries the matches, so the form can show them. */
type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string; duplicates?: DuplicateMatch[] };

function refresh() {
  // The Finance tabs and every client page under them.
  revalidatePath("/finance", "layout");
  // The dashboard carries the reconciliation alert.
  revalidatePath("/dashboard");
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function cents(value: unknown): number {
  return typeof value === "number" && Number.isInteger(value) ? value : Number.NaN;
}

async function guard<T>(work: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof DuplicateError) return { ok: false, error: error.message, duplicates: error.matches };
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

const FEE_KEYS: FeeKind[] = FEE_KINDS.map((entry) => entry.key);

function refs(raw: unknown): string[] {
  return Array.isArray(raw) ? raw.slice(0, 20).map((ref) => text(ref, 20)).filter(Boolean) : [];
}

/**
 * Members enter, administrators own. Accounts and their opening balances are
 * what every Standing figure starts from, and resolving a difference decides
 * what the book says, so those are for administrators. Anyone with the module
 * can record a transfer or a count.
 */
async function adminActor() {
  const actor = await financeActor();
  if (!(await hasCapability("financeBooks"))) {
    throw new InputError("Only an owner, accounting or an administrator can do this. Ask one to set it up.");
  }
  return actor;
}

export async function createAccountAction(raw: MoneyAccountInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    const type = raw.type;
    const ref = await createAccount(
      {
        type,
        bankKind: type === "bank" ? (raw.bankKind === "passbook" ? "passbook" : raw.bankKind === "account" ? "account" : null) : null,
        name: text(raw.name, 80),
        institution: text(raw.institution, 80),
        accountNumber: text(raw.accountNumber, 40),
        openingBalanceCents: cents(raw.openingBalanceCents),
        openingDate: text(raw.openingDate, 10),
      },
      actor,
    );
    refresh();
    return { ok: true, ref };
  });
}

export async function updateAccountAction(
  ref: string,
  raw: { name: string; openingBalanceCents: number; openingDate: string },
  reason: string,
): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await updateAccount(
      text(ref, 20),
      { name: text(raw.name, 80), openingBalanceCents: cents(raw.openingBalanceCents), openingDate: text(raw.openingDate, 10) },
      text(reason, 300),
      actor,
    );
    refresh();
    return { ok: true };
  });
}

export async function setAccountActiveAction(ref: string, active: boolean): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await setAccountActive(text(ref, 20), active === true, actor);
    refresh();
    return { ok: true };
  });
}

export async function recordTransferAction(raw: TransferInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const ref = await recordTransfer(
      {
        fromRef: text(raw.fromRef, 20),
        toRef: text(raw.toRef, 20),
        amountCents: cents(raw.amountCents),
        fee: readFee(raw.fee),
        paidOn: text(raw.paidOn, 10),
        note: text(raw.note, 200),
      },
      actor,
    );
    refresh();
    return { ok: true, ref };
  });
}

/** Administrators only: taking back money movement changes balances already reported on. */
export async function voidPaymentAction(ref: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await voidPayment(text(ref, 20), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

/** The cheque, official receipt and 2307, as typed: short text, and days that the DAL checks. */
function readPapers(raw: unknown): PaymentPapers {
  const papers = raw && typeof raw === "object" ? (raw as Partial<PaymentPapers>) : {};
  return {
    checkNo: text(papers.checkNo, 40),
    checkDate: text(papers.checkDate, 10),
    orNo: text(papers.orNo, 40),
    orDate: text(papers.orDate, 10),
    form2307: text(papers.form2307, 20),
    form2307Date: text(papers.form2307Date, 10),
  };
}

/** Fills in or corrects a bill payment's or collection's cheque and OR, such as an OR received later. */
export async function setPaymentPapersAction(ref: string, raw: PaymentPapers): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    await setPaymentPapers(text(ref, 20), readPapers(raw), actor);
    refresh();
    return { ok: true };
  });
}

export async function recordCountAction(
  accountRef: string,
  asOf: string,
  countedCents: number,
): Promise<Result<{ ref: string; differenceCents: number }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const result = await recordCount(text(accountRef, 20), text(asOf, 10), cents(countedCents), actor);
    refresh();
    return { ok: true, ...result };
  });
}

// ---- Bills --------------------------------------------------------------------

const CATEGORIES: ExpenseCategory[] = EXPENSE_CATEGORIES.map((entry) => entry.key);

/** One supplier invoice can be many receipts, a part each. */
const MAX_BILL_RECEIPTS = 100;

function receiptRefs(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  if (raw.length > MAX_BILL_RECEIPTS) throw new InputError(`One bill can be for up to ${MAX_BILL_RECEIPTS + 1} receipts.`);
  return raw.map((ref) => text(ref, 20)).filter(Boolean);
}

function readBill(raw: BillInput): Omit<BillInput, "supplierRef" | "receiptRef" | "moreReceiptRefs" | "paidFrom" | "confirmedDuplicates"> {
  return {
    payee: text(raw.payee, 120),
    reference: text(raw.reference, 80),
    poNumber: text(raw.poNumber, 40),
    billDate: text(raw.billDate, 10),
    dueDate: text(raw.dueDate, 10),
    amountCents: cents(raw.amountCents),
    category: CATEGORIES.includes(raw.category) ? raw.category : ("" as ExpenseCategory),
    section: isExpenseSection(raw.section) ? raw.section : null,
    line: text(raw.line, EXPENSE_LINE_MAX),
    responsiblePerson: text(raw.responsiblePerson, 80),
    remarks: text(raw.remarks, 600),
  };
}

/** The bill form for one supplier invoice of a job order, read as it stands now. */
export async function jobBillFormAction(jobRef: string, receiptRef: string): Promise<Result<{ form: JobBillForm }>> {
  await requireModule("finance");
  await requireModule("quotes");
  return guard(async () => {
    const today = manilaDateKey(new Date());
    const [actor, { receipt, records }, accounts, feeRules, stored] = await Promise.all([
      financeActor(),
      jobBillDraft(text(jobRef, 20), text(receiptRef, 20)),
      listAccountSummaries(today),
      listFeeRules(),
      listClientDocTypes("payables"),
    ]);
    return {
      ok: true,
      form: {
        receipt,
        accounts: accounts.filter((account) => account.active),
        feeRules,
        docTypes: resolveDocTypes(stored, records, null),
        today,
        userName: actor.name,
      },
    };
  });
}

export async function createBillAction(raw: BillInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const paidFrom =
      raw.paidFrom && typeof raw.paidFrom === "object"
        ? {
            accountRef: text(raw.paidFrom.accountRef, 20),
            paidOn: text(raw.paidFrom.paidOn, 10),
            fee: readFee(raw.paidFrom.fee),
            pcvNo: text(raw.paidFrom.pcvNo, PCV_MAX_LENGTH),
            papers: readPapers(raw.paidFrom.papers),
          }
        : null;
    const ref = await createBill(
      {
        ...readBill(raw),
        supplierRef: text(raw.supplierRef, 20) || null,
        receiptRef: text(raw.receiptRef, 20) || null,
        moreReceiptRefs: receiptRefs(raw.moreReceiptRefs),
        paidFrom,
        confirmedDuplicates: refs(raw.confirmedDuplicates),
      },
      actor,
    );
    refresh();
    return { ok: true, ref };
  });
}

/** A correction: the reason and every changed field go into the bill's history. */
export async function updateBillAction(ref: string, raw: BillInput, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    await updateBill(text(ref, 20), readBill(raw), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

export async function payBillAction(ref: string, raw: BillPaymentInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const paymentRef = await recordBillPayment(
      text(ref, 20),
      {
        accountRef: text(raw.accountRef, 20),
        amountCents: cents(raw.amountCents),
        fee: readFee(raw.fee),
        paidOn: text(raw.paidOn, 10),
        note: text(raw.note, 200),
        pcvNo: text(raw.pcvNo, PCV_MAX_LENGTH),
        papers: readPapers(raw.papers),
      },
      actor,
    );
    refresh();
    return { ok: true, ref: paymentRef };
  });
}

/** The petty cash voucher to suggest next: the one after the highest used, or null before the first. */
export async function nextPcvAction(): Promise<Result<{ pcvNo: string | null }>> {
  await requireModule("finance");
  return guard(async () => ({ ok: true, pcvNo: await nextPcvNumber() }));
}

/** An edit on the Expenses tab, which may move the money that paid it. */
export async function updateExpenseAction(ref: string, raw: ExpenseEdit, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    if (!isExpenseSection(raw.section)) throw new InputError("Choose what the expense goes under.");
    const paid = raw.payment && typeof raw.payment === "object" ? raw.payment : null;
    await updateExpense(
      text(ref, 20),
      {
        payee: text(raw.payee, 120),
        reference: text(raw.reference, 80),
        billDate: text(raw.billDate, 10),
        dueDate: text(raw.dueDate, 10),
        amountCents: cents(raw.amountCents),
        section: raw.section,
        line: text(raw.line, EXPENSE_LINE_MAX),
        remarks: text(raw.remarks, 600),
        payment: paid && {
          accountRef: text(paid.accountRef, 20),
          paidOn: text(paid.paidOn, 10),
          fee: readFee(paid.fee),
          pcvNo: text(paid.pcvNo, PCV_MAX_LENGTH),
          checkNo: text(paid.checkNo, 40),
          checkDate: text(paid.checkDate, 10),
        },
      },
      text(reason, 300),
      actor,
      await hasCapability("financeBooks"),
    );
    refresh();
    return { ok: true };
  });
}

/** Administrators only, as voiding is: the money goes back and the cost leaves its month. */
export async function deleteExpenseAction(ref: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await deleteExpense(text(ref, 20), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

/** The statement lines already used in each section, for an expense form to offer again. */
export async function expenseLinesAction(): Promise<Result<{ lines: Partial<Record<ExpenseSection, string[]>> }>> {
  await requireModule("finance");
  return guard(async () => ({ ok: true, lines: await listExpenseLines() }));
}

/** Administrators only: a void bill leaves the month's costs. */
export async function voidBillAction(ref: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await voidBill(text(ref, 20), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

export async function voidBillPaymentAction(paymentRef: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await voidBillPayment(text(paymentRef, 20), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

// ---- Invoices -----------------------------------------------------------------

function day(value: unknown): string {
  return text(value, 10);
}

export async function createInvoiceAction(raw: InvoiceInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const collectedInto =
      raw.collectedInto && typeof raw.collectedInto === "object"
        ? { accountRef: text(raw.collectedInto.accountRef, 20), paidOn: day(raw.collectedInto.paidOn), fee: readFee(raw.collectedInto.fee), paymentType: text(raw.collectedInto.paymentType, PAYMENT_TYPE_MAX_LENGTH) }
        : null;
    const ref = await createInvoice(
      {
        customerName: text(raw.customerName, 120),
        customerRef: text(raw.customerRef, 20) || null,
        jobOrderRef: text(raw.jobOrderRef, 20) || null,
        number: text(raw.number, 40),
        invoiceDate: day(raw.invoiceDate),
        dueDate: day(raw.dueDate),
        amountCents: cents(raw.amountCents),
        responsiblePerson: text(raw.responsiblePerson, 80),
        remarks: text(raw.remarks, 1000),
        nextFollowUpDate: day(raw.nextFollowUpDate) || null,
        ...readSheet(raw),
        collectedInto,
        confirmedDuplicates: refs(raw.confirmedDuplicates),
      },
      actor,
    );
    refresh();
    revalidatePath("/quotations");
    return { ok: true, ref };
  });
}

/** The AR sheet's columns of an invoice, as typed. */
function readSheet(raw: InvoiceInput): Pick<InvoiceInput, "drNumber" | "poNumber" | "unit" | "soaDate"> {
  return {
    drNumber: text(raw.drNumber, 80),
    poNumber: text(raw.poNumber, 40),
    unit: text(raw.unit, 120),
    soaDate: day(raw.soaDate) || null,
  };
}

/** A correction: the reason and every changed field go into the invoice's history. */
export async function updateInvoiceAction(ref: string, raw: InvoiceInput, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    await updateInvoice(
      text(ref, 20),
      {
        customerName: text(raw.customerName, 120),
        number: text(raw.number, 40),
        invoiceDate: day(raw.invoiceDate),
        dueDate: day(raw.dueDate),
        amountCents: cents(raw.amountCents),
        ...readSheet(raw),
      },
      text(reason, 300),
      actor,
    );
    refresh();
    return { ok: true };
  });
}

export async function saveFollowUpAction(ref: string, raw: ArFollowUp): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    await saveFollowUp(
      text(ref, 20),
      {
        reasonUnpaid: text(raw.reasonUnpaid, 300),
        remarks: text(raw.remarks, 1000),
        responsiblePerson: text(raw.responsiblePerson, 80),
        lastAction: text(raw.lastAction, 300),
        nextAction: text(raw.nextAction, 300),
        nextFollowUpDate: day(raw.nextFollowUpDate) || null,
      },
      actor,
    );
    refresh();
    return { ok: true };
  });
}

export async function collectInvoiceAction(ref: string, raw: CollectionInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const paymentRef = await recordCollection(
      text(ref, 20),
      {
        accountRef: text(raw.accountRef, 20),
        amountCents: cents(raw.amountCents),
        fee: readFee(raw.fee),
        paidOn: day(raw.paidOn),
        paymentType: text(raw.paymentType, PAYMENT_TYPE_MAX_LENGTH),
        note: text(raw.note, 200),
        papers: readPapers(raw.papers),
      },
      actor,
    );
    refresh();
    return { ok: true, ref: paymentRef };
  });
}

/** Administrators only: a void invoice leaves the month's sales. */
export async function voidInvoiceAction(ref: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await voidInvoice(text(ref, 20), text(reason, 300), actor);
    refresh();
    revalidatePath("/quotations");
    return { ok: true };
  });
}

export async function voidCollectionAction(paymentRef: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await voidCollection(text(paymentRef, 20), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

// ---- Month-end reports --------------------------------------------------------

/** An approved correction: the next revision of one report, with its reason. */
export async function issueRevisionAction(kind: string, period: string, reason: string): Promise<Result<{ revision: number }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    const monthly = kind === "income" || kind === "standing";
    const annual = kind === "annual-income" || kind === "year-end-standing";
    if (!monthly && !annual) throw new InputError("Choose which report to revise.");
    if (monthly ? !isMonthKey(period) : !isYearKey(period)) throw new InputError("That period is not valid.");
    const { activeBusinessId } = await verifySession();
    const revision = await issueRevision(activeBusinessId, kind, period, text(reason, 600), actor);
    refresh();
    return { ok: true, revision };
  });
}

const SUMMARY_FAILURES: Record<AiFailure, string> = {
  "not-configured": "AI is not set up on this server.",
  "over-budget": "This month's AI budget is used up. The report itself is unaffected.",
  timeout: "The AI took too long to answer. Try again in a moment.",
  "rate-limited": "The AI service is busy. Try again in a moment.",
  unusable: "The AI's answer was not used: it was incomplete or contained a figure that is not in the report. Nothing was saved; you can try again.",
  error: "The AI summary could not be written. Try again in a moment.",
};

/**
 * The AI summary of one frozen revision. Administrators only, and only when
 * asked: the summary is cached per revision, so asking again is free.
 */
export async function summarizeReportAction(
  kind: string,
  period: string,
  revision: number,
): Promise<Result<{ summary: FinanceSummary; cached: boolean }>> {
  await requireModule("finance");
  return guard(async () => {
    await adminActor();
    const valid =
      Number.isInteger(revision) &&
      (((kind === "income" || kind === "standing") && isMonthKey(period)) ||
        ((kind === "annual-income" || kind === "year-end-standing") && isYearKey(period)));
    if (!valid) throw new InputError("That report is not valid.");
    const report = await loadReport(kind as FinanceReportKind, period, revision);
    if (!report) throw new InputError("That report is not on file.");
    const result = await generateFinanceSummary(report);
    if (!result.ok) throw new InputError(SUMMARY_FAILURES[result.reason]);
    return { ok: true, summary: result.data, cached: result.cached };
  });
}

// ---- Money in and out ---------------------------------------------------------

const NATURES: MoneyNature[] = MONEY_NATURES.map((entry) => entry.key);

/**
 * Money In or Money Out entered on its own. A sale becomes an invoice
 * collected the same day; the rest move a balance only. Anyone with Finance can enter one, as with a transfer.
 */
export async function recordMoneyAction(raw: MoneyEntryInput): Promise<Result<MoneyEntryResult>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const result = await recordMoney(
      {
        direction: raw.direction === "out" ? "out" : "in",
        nature: NATURES.includes(raw.nature) ? raw.nature : ("" as MoneyNature),
        accountRef: text(raw.accountRef, 20),
        amountCents: cents(raw.amountCents),
        fee: readFee(raw.fee),
        paidOn: day(raw.paidOn),
        party: text(raw.party, 120),
        reference: text(raw.reference, 80),
        description: text(raw.description, 600),
        pcvNo: text(raw.pcvNo, PCV_MAX_LENGTH),
        paymentType: text(raw.paymentType, PAYMENT_TYPE_MAX_LENGTH),
        confirmedDuplicates: refs(raw.confirmedDuplicates),
      },
      actor,
    );
    refresh();
    return { ok: true, ...result };
  });
}

// ---- Invoice and receipt intake ------------------------------------------------

/** One photo or PDF into the Review Queue, unread. The browser then asks for it to be read. */
export async function addIntakeAction(name: string, dataUrl: string): Promise<Result<{ ref: string; sameFileAs: string[] }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    if (typeof dataUrl !== "string") throw new InputError("Upload a photo or a PDF.");
    const result = await addIntake({ name: text(name, 120), dataUrl }, actor);
    refresh();
    return { ok: true, ...result };
  });
}

/**
 * Reads one upload with AI, within the daily limit and the month's budget
 * share. Only fills the queue: nothing is posted until a person confirms it.
 */
export async function readIntakeAction(ref: string): Promise<Result<{ status: IntakeStatus; note: string }>> {
  const business = await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const result = await readIntake(text(ref, 20), business.name, actor);
    refresh();
    return { ok: true, ...result };
  });
}

/**
 * Reads a scanned photo or PDF to fill in a bill, invoice or money form. The
 * same reader, cache and daily limit as the Review Queue; nothing is saved.
 */
export async function scanDocumentAction(name: string, dataUrl: string): Promise<Result<{ read: IntakeExtraction; cached: boolean }>> {
  const business = await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    if (typeof dataUrl !== "string") throw new InputError("Scan a photo or a PDF.");
    const result = await scanForEntry({ name: text(name, 120), dataUrl }, business.name, actor);
    return { ok: true, ...result };
  });
}

/** Confirm and post: the person's checked values become a bill or an invoice, the file its attachment. */
export async function postIntakeAction(ref: string, raw: IntakePostInput): Promise<Result<{ kind: "bill" | "invoice"; ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    const direction = raw.direction === "in" ? "in" : "out";
    const posted = await postIntake(
      text(ref, 20),
      {
        direction,
        party: text(raw.party, 120),
        reference: text(raw.reference, 80),
        date: day(raw.date),
        dueDate: day(raw.dueDate),
        amountCents: cents(raw.amountCents),
        category: direction === "out" && CATEGORIES.includes(raw.category as ExpenseCategory) ? raw.category : null,
        paid: raw.paid === true,
        accountRef: raw.paid === true ? text(raw.accountRef, 20) || null : null,
        fee: raw.paid === true ? readFee(raw.fee) : null,
        pcvNo: raw.paid === true ? text(raw.pcvNo, PCV_MAX_LENGTH) : "",
        paymentType: raw.paid === true ? text(raw.paymentType, PAYMENT_TYPE_MAX_LENGTH) : "",
        description: text(raw.description, 400),
        confirmedDuplicates: refs(raw.confirmedDuplicates),
      },
      actor,
    );
    refresh();
    return { ok: true, ...posted };
  });
}

export async function discardIntakeAction(ref: string, reason: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    await discardIntake(text(ref, 20), text(reason, 300), actor);
    refresh();
    return { ok: true };
  });
}

// ---- Fee rules ----------------------------------------------------------------

function readFeeRule(raw: FeeRuleInput): FeeRuleInput {
  return {
    name: text(raw.name, 80),
    kind: FEE_KEYS.includes(raw.kind) ? raw.kind : ("" as FeeKind),
    percentBps: cents(raw.percentBps),
    fixedCents: cents(raw.fixedCents),
  };
}

/** Administrators only: a rule fills in the fee on every payment that uses it. */
export async function createFeeRuleAction(raw: FeeRuleInput): Promise<Result<{ ref: string }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    const ref = await createFeeRule(readFeeRule(raw), actor);
    refresh();
    return { ok: true, ref };
  });
}

export async function updateFeeRuleAction(ref: string, raw: FeeRuleInput & { active: boolean }): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await updateFeeRule(text(ref, 20), { ...readFeeRule(raw), active: raw.active === true }, actor);
    refresh();
    return { ok: true };
  });
}

// ---- Attachments --------------------------------------------------------------

/**
 * Attaches the photo or PDF a record was entered from. Anyone with Finance
 * can attach, as anyone can enter; nothing attached is ever removed.
 */
export async function attachFileAction(
  recordRef: string,
  name: string,
  dataUrl: string,
): Promise<Result<{ ref: string; alsoOn: string[] }>> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    if (typeof dataUrl !== "string") throw new InputError("Attach a photo or a PDF.");
    const result = await addAttachment(text(recordRef, 20), { name: text(name, 120), dataUrl }, actor);
    refresh();
    return { ok: true, ...result };
  });
}

export async function resolveCountAction(ref: string, resolution: string, adjust: boolean): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await resolveCount(text(ref, 20), text(resolution, 600), adjust === true, actor);
    refresh();
    return { ok: true };
  });
}

/** Sets the one document (DR, CSI or SI) a customer's invoices or a supplier's bills go by. */
export async function setClientDocTypeAction(side: string, key: string, docType: string): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await financeActor();
    if (side !== "receivables" && side !== "payables") throw new InputError("That list is not on record.");
    if (!isDocType(docType)) throw new InputError("Choose DR, CSI or SI.");
    await setClientDocType(side, text(key, 200), docType, actor);
    refresh();
    return { ok: true };
  });
}

/**
 * The rows of a figure that was sent without them, when its drill-down is
 * opened. The same owner's-report access as the figure itself: the loaders
 * check it.
 */
export async function figureRowsAction(source: FigureSource, path: string): Promise<Result<{ rows: SourceRow[] }>> {
  await requireModule("finance");
  return guard(async () => {
    const valid =
      typeof path === "string" &&
      /^[A-Za-z0-9.-]{1,80}$/.test(path) &&
      typeof source === "object" &&
      source !== null &&
      ((source.from === "standing" && typeof source.asOf === "string" && isDateKey(source.asOf)) ||
        (source.from === "income" && typeof source.month === "string" && isMonthKey(source.month)) ||
        (source.from === "statement" && typeof source.period === "string" && isMonthKey(source.period)) ||
        (source.from === "report" &&
          Number.isInteger(source.revision) &&
          typeof source.period === "string" &&
          (((source.kind === "income" || source.kind === "standing") && isMonthKey(source.period)) ||
            ((source.kind === "annual-income" || source.kind === "year-end-standing") && isYearKey(source.period)))));
    if (!valid) throw new InputError("Those records cannot be found.");
    const rows = await loadFigureRows(source, path);
    if (!rows) throw new InputError("Those records cannot be found.");
    return { ok: true, rows };
  });
}

/**
 * The Payables or Receivables tab's search through every bill or invoice
 * (numbers, cheques, ORs, remarks, amounts), which the tab is not sent:
 * the client keys with a match, to filter its lines by.
 */
export async function searchClientsAction(side: string, query: string): Promise<Result<{ keys: string[] }>> {
  await requireModule("finance");
  return guard(async () => {
    await financeActor();
    const typed = text(query, 120);
    if (!typed) return { ok: true, keys: [] };
    const today = manilaDateKey(new Date());
    if (side === "payables") {
      return { ok: true, keys: matchingClients(await listBills(today), supplierOf, billMatches, typed) };
    }
    if (side === "receivables") {
      return { ok: true, keys: matchingClients(await listInvoices(today), customerOf, invoiceMatches, typed) };
    }
    throw new InputError("Search Payables or Receivables.");
  });
}

/**
 * More of one account's history for its drawer, which is sent only the
 * newest lines: the next lines after `offset`, or every line of one day, week
 * or month when that period is opened.
 */
export async function accountHistoryAction(
  accountRef: string,
  ask: { offset: number; limit: number } | { period: HistoryPeriod; key: string },
): Promise<Result<{ lines: AccountHistoryLine[] }>> {
  await requireModule("finance");
  return guard(async () => {
    await financeActor();
    const ref = text(accountRef, 20);
    if (!ref) throw new InputError("That account is not on file.");
    const lines = await loadAccountHistory(ref, manilaDateKey(new Date()));
    if ("offset" in ask) {
      const offset = Number.isInteger(ask.offset) && ask.offset >= 0 ? ask.offset : 0;
      const limit = Number.isInteger(ask.limit) && ask.limit > 0 ? Math.min(ask.limit, 5000) : HISTORY_PAGE;
      return { ok: true, lines: lines.slice(offset, offset + limit) };
    }
    if (ask.period !== "day" && ask.period !== "week" && ask.period !== "month") throw new InputError("Choose a day, week or month.");
    const key = text(ask.key, 10);
    return { ok: true, lines: lines.filter((line) => line.kind !== "opening" && periodKey(line.dateKey, ask.period) === key) };
  });
}

/**
 * Marks a posted supplier receipt as needing no bill, with why, or (reason
 * null) as needing one after all. For whoever keeps the books: it decides
 * whether Payables is missing a debt.
 */
export async function setReceiptNoBillAction(ref: string, reason: string | null): Promise<Result> {
  await requireModule("finance");
  return guard(async () => {
    const actor = await adminActor();
    await setReceiptNoBill(text(ref, 20), reason === null ? null : text(reason, 400), actor);
    refresh();
    revalidatePath("/suppliers", "layout");
    return { ok: true };
  });
}
