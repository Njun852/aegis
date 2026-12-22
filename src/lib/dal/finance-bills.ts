import "server-only";

import { manilaDateKey } from "@/lib/booking-slots";
import { jobBills, settleCosts } from "@/lib/cost-of-sales";
import { enteredOnJobOrder } from "@/lib/costing";
import {
  MIN_CORRECTION_REASON,
  NO_PAPERS,
  NO_BILL_REASON_MAX,
  NO_BILL_REASON_MIN,
  apStatusGroup,
  billInputProblem,
  billPayState,
  billPaymentProblem,
  changeSummary,
  daysUntilDue,
  expenseCategoryLabel,
  feeKindLabel,
  fieldChanges,
  findDuplicates,
  noteBeyond,
  paperFields,
  papersLabel,
  papersProblem,
  termsDays,
  type DuplicateCandidate,
} from "@/lib/finance";
import { defaultSection, editedCategory, expenseSection, openSection, placeExpense, printedLine, tidyLine } from "@/lib/expenses";
import { billDocRecords } from "@/lib/finance-clients";
import { receiptRecords } from "@/lib/purchase-records";
import { lineTotal } from "@/lib/purchasing";
import { addDaysToKey } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { tenantScope } from "./tenant";
import { assertCanPayOut, pettyCashVoucher, voidPayment } from "./finance-accounts";
import { DuplicateError, bills, logFinanceEvent, moneyAccounts, payments, recordAudit, toPaymentView, unconfirmed } from "./finance";
import { checkFee } from "./finance-fees";
import { InputError, insertWithRef, isDuplicateKey } from "./refs";
import type {
  BillDocument,
  BillInput,
  BillPaymentInput,
  BillSummary,
  DateKey,
  ExpenseEdit,
  ExpenseSection,
  FinanceActor,
  JobBill,
  PayeeOption,
  PaymentDocument,
  PaymentFee,
  ReceiptDocument,
  SupplierDocument,
  UnbilledReceipt,
} from "@/types";

/**
 * Bills: what the business owes, and its costs. A bill counts as a cost in
 * the month of its date and stays in Accounts Payable until payments settle
 * it. Every outstanding bill is listed, due or not. Paid and outstanding are
 * never stored; both are worked out from the bill's recorded payments.
 */

const receipts = () => tenantScope<ReceiptDocument>("receipts");
const suppliers = () => tenantScope<SupplierDocument>("suppliers");

function todayKey(): DateKey {
  return manilaDateKey(new Date());
}

function receiptTotal(doc: Pick<ReceiptDocument, "lines">): number {
  return doc.lines.reduce((sum, line) => sum + lineTotal(line), 0);
}

/** Where a bill came from, for its audit line. */
function billSource(doc: Pick<BillDocument, "receiptRef" | "voidedReceiptRef" | "moreReceiptRefs" | "opening" | "intakeRef">): string {
  if (doc.intakeRef) return `Photo or PDF ${doc.intakeRef}, read by AI and confirmed in the Review Queue`;
  const receipt = doc.receiptRef ?? doc.voidedReceiptRef;
  if (receipt) return `Supplier receipt ${[receipt, ...(doc.moreReceiptRefs ?? [])].join(", ")}`;
  return doc.opening ? "Opening balance at go-live" : "Entered in Finance";
}

/** A live bill as the duplicate check compares it. */
export function billCandidate(doc: BillDocument): DuplicateCandidate {
  return {
    ref: doc.ref,
    party: doc.payee,
    reference: doc.reference,
    dateKey: doc.billDate,
    amountCents: doc.amountCents,
    label: [doc.payee, doc.reference, formatMoney(doc.amountCents), formatQuoteDay(doc.billDate)].filter(Boolean).join(" · "),
  };
}

/** "Davao Auto Parts · DR 4471", the note a bill payment carries into the account's history. */
function paymentNote(bill: Pick<BillDocument, "payee" | "reference">, note: string): string {
  const base = bill.reference ? `${bill.payee} · ${bill.reference}` : bill.payee;
  return note.trim() ? `${base} · ${note.trim()}` : base;
}

function toSummary(
  doc: BillDocument,
  billPayments: PaymentDocument[],
  accountNames: Map<string, string>,
  today: DateKey,
): BillSummary {
  const paidCents = billPayments
    .filter((payment) => payment.status === "recorded")
    .reduce((sum, payment) => sum + payment.amountCents, 0);
  const outstandingCents = doc.status === "void" ? 0 : doc.amountCents - paidCents;
  return {
    ref: doc.ref,
    payee: doc.payee,
    supplierRef: doc.supplierRef ?? null,
    receiptRef: doc.receiptRef ?? doc.voidedReceiptRef ?? null,
    moreReceiptRefs: doc.moreReceiptRefs ?? [],
    reference: doc.reference,
    poNumber: doc.poNumber ?? "",
    billDate: doc.billDate,
    dueDate: doc.dueDate,
    amountCents: doc.amountCents,
    paidCents,
    outstandingCents,
    category: doc.category,
    ...placeExpense(doc, billPayments),
    state: billPayState(doc.amountCents, paidCents, doc.status),
    group: outstandingCents > 0 ? apStatusGroup(doc.dueDate, today) : null,
    daysUntilDue: daysUntilDue(doc.dueDate, today),
    responsiblePerson: doc.responsiblePerson,
    remarks: doc.remarks,
    voidReason: doc.voidReason ?? "",
    createdBy: doc.createdBy,
    audit: recordAudit(doc, billSource(doc)),
    payments: billPayments
      .sort((a, b) => (a.paidOn < b.paidOn ? 1 : a.paidOn > b.paidOn ? -1 : 0))
      .map((payment) => toPaymentView(payment, accountNames)),
  };
}

/** Every bill, newest first, each with its payments and where it stands today. */
export async function listBills(today: DateKey = todayKey()): Promise<BillSummary[]> {
  const [billCollection, paymentCollection, accountCollection] = await Promise.all([bills(), payments(), moneyAccounts()]);
  const [docs, billPayments, accounts] = await Promise.all([
    billCollection.find().sort({ billDate: -1, createdAt: -1 }).toArray(),
    paymentCollection.find({ kind: "bill" }).toArray(),
    accountCollection.find().toArray(),
  ]);
  const names = new Map(accounts.map((account) => [account.ref, account.name]));
  return docs.map((doc) =>
    toSummary(doc, billPayments.filter((payment) => payment.billRef === doc.ref), names, today),
  );
}

async function findBill(ref: string): Promise<BillSummary | null> {
  return (await listBills()).find((bill) => bill.ref === ref) ?? null;
}

/** Suppliers on record, in use, to pick as a payee. */
export async function listPayees(): Promise<PayeeOption[]> {
  const collection = await suppliers();
  const docs = await collection.find({ active: true }).sort({ name: 1 }).toArray();
  return docs.map((doc) => ({ ref: doc.ref, name: doc.name, terms: doc.terms }));
}

/**
 * Posted supplier receipts with no live bill, newest first, so goods received
 * on credit are not left out of Accounts Payable. Every receipt is checked, so
 * the count is the true one. Left out are a receipt someone marked as needing
 * no bill (`setReceiptNoBill`), and parts ticked on a job order, which are
 * kept for the job's cost and are never a payable.
 */
export async function listUnbilledReceipts(): Promise<UnbilledReceipt[]> {
  const [receiptCollection, billCollection, supplierCollection] = await Promise.all([receipts(), bills(), suppliers()]);
  const [docs, billed, supplierDocs] = await Promise.all([
    receiptCollection
      .find({ status: "Posted", noBill: { $exists: false } })
      .project<Pick<ReceiptDocument, "ref" | "supplierRef" | "purchaseOrderRef" | "stocked" | "receiptNo" | "poNumber" | "receivedDate" | "lines">>({
        _id: 0,
        ref: 1,
        supplierRef: 1,
        purchaseOrderRef: 1,
        stocked: 1,
        receiptNo: 1,
        poNumber: 1,
        receivedDate: 1,
        lines: 1,
      })
      .sort({ receivedDate: -1 })
      .toArray(),
    billCollection
      .find({ receiptRef: { $type: "string" } })
      .project<Pick<BillDocument, "receiptRef" | "moreReceiptRefs">>({ receiptRef: 1, moreReceiptRefs: 1, _id: 0 })
      .toArray(),
    supplierCollection.find().toArray(),
  ]);
  const taken = new Set(billed.flatMap((doc) => [doc.receiptRef, ...(doc.moreReceiptRefs ?? [])]));
  const byRef = new Map(supplierDocs.map((doc) => [doc.ref, doc]));
  return docs
    .filter((doc) => !taken.has(doc.ref) && !enteredOnJobOrder(doc))
    .map((doc) => {
      const supplier = byRef.get(doc.supplierRef);
      const terms = supplier?.terms ?? "";
      const days = termsDays(terms);
      return {
        ref: doc.ref,
        supplierRef: doc.supplierRef,
        supplierName: supplier?.name ?? doc.supplierRef,
        terms,
        receiptNo: doc.receiptNo,
        poNumber: doc.poNumber?.trim() ?? "",
        receivedDate: doc.receivedDate,
        totalCents: receiptTotal(doc),
        suggestedDueDate: days === null ? null : addDaysToKey(doc.receivedDate, days),
      };
    })
    .filter((receipt) => receipt.totalCents > 0);
}

/**
 * Says a posted receipt needs no bill, and why, or (with a null reason) that
 * it needs one after all. A receipt that already has a bill is refused: its
 * bill says what was owed. Logged under the receipt's ref.
 */
export async function setReceiptNoBill(ref: string, reason: string | null, actor: FinanceActor): Promise<void> {
  const receiptCollection = await receipts();
  const receipt = await receiptCollection.findOne({ ref });
  if (!receipt || receipt.status !== "Posted") throw new InputError("That supplier receipt is not posted, or no longer on record.");
  if (reason === null) {
    if (!receipt.noBill) return;
    await receiptCollection.updateOne({ ref }, { $unset: { noBill: "" } });
    await logFinanceEvent(actor, "receipt.needsBill", ref, `Needs a bill after all (was: ${receipt.noBill.reason}).`);
    return;
  }
  const why = reason.trim();
  if (why.length < NO_BILL_REASON_MIN || why.length > NO_BILL_REASON_MAX) {
    throw new InputError(`Say why it needs no bill (${NO_BILL_REASON_MIN} to ${NO_BILL_REASON_MAX} characters).`);
  }
  const billCollection = await bills();
  const bill = await billCollection.findOne({ $or: [{ receiptRef: ref }, { moreReceiptRefs: ref }], status: { $ne: "void" } });
  if (bill) throw new InputError(`${ref} already has a bill, ${bill.ref}.`);
  await receiptCollection.updateOne({ ref }, { $set: { noBill: { reason: why, by: actor.name, at: new Date() } } });
  await logFinanceEvent(actor, "receipt.noBill", ref, `No bill needed: ${why}`);
}

/**
 * The supplier invoices a job order's parts were bought on, each with its
 * bill. Whether one is billed is asked of `settleCosts`, so what is offered
 * here and what the statement counts once cannot disagree. A supplier's
 * receipts and bills are read whole, since an invoice can cover several jobs.
 */
export async function listJobBills(jobRef: string): Promise<JobBill[]> {
  const [receiptCollection, billCollection, supplierCollection, paymentCollection] = await Promise.all([receipts(), bills(), suppliers(), payments()]);
  const own = await receiptCollection.find({ "lines.purpose.jobOrderRef": jobRef, status: "Posted" }).project<{ supplierRef: string }>({ _id: 0, supplierRef: 1 }).toArray();
  const supplierRefs = [...new Set(own.map((doc) => doc.supplierRef))];
  if (supplierRefs.length === 0) return [];
  const [docs, supplierDocs, billDocs] = await Promise.all([
    receiptCollection.find({ supplierRef: { $in: supplierRefs }, status: "Posted" }).toArray(),
    supplierCollection.find({ ref: { $in: supplierRefs } }).toArray(),
    // One typed by hand may have only the supplier's name.
    billCollection.find({ status: "open", $or: [{ supplierRef: { $in: supplierRefs } }, { supplierRef: { $exists: false } }] }).toArray(),
  ]);
  const names = new Map(supplierDocs.map((doc) => [doc.ref, doc.name]));
  const { billedOn } = settleCosts(receiptRecords(docs, names, new Map()), docs, billDocs);
  const groups = jobBills(jobRef, docs, names, billedOn);

  const billRefs = groups.flatMap((group) => group.billRef ?? []);
  const paid = billRefs.length ? await paymentCollection.find({ billRef: { $in: billRefs }, status: "recorded" }).toArray() : [];
  return groups.map(({ billRef, ...group }) => {
    const doc = billDocs.find((entry) => entry.ref === billRef);
    const paidCents = paid.filter((payment) => payment.billRef === billRef).reduce((sum, payment) => sum + payment.amountCents, 0);
    return { ...group, bill: doc ? { ref: doc.ref, amountCents: doc.amountCents, state: billPayState(doc.amountCents, paidCents, doc.status) } : null };
  });
}

/**
 * One of a job order's supplier invoices as the bill form takes it, with the
 * kind of document the supplier gives. Read again when the form is opened, so
 * a part added or billed meanwhile is never left out or billed twice.
 */
export async function jobBillDraft(
  jobRef: string,
  receiptRef: string,
): Promise<{ receipt: UnbilledReceipt; records: ReturnType<typeof billDocRecords> }> {
  const group = (await listJobBills(jobRef)).find((entry) => entry.receiptRefs.includes(receiptRef));
  if (!group) throw new InputError("Those parts are no longer on this job order. Reload the page.");
  if (group.bill) throw new InputError(`Those parts are already billed on ${group.bill.ref}.`);
  const [supplierCollection, billCollection] = await Promise.all([suppliers(), bills()]);
  const [supplier, own] = await Promise.all([
    supplierCollection.findOne({ ref: group.supplierRef }),
    billCollection.find({ supplierRef: group.supplierRef, status: "open" }).toArray(),
  ]);
  const terms = supplier?.terms ?? "";
  const days = termsDays(terms);
  const [ref, ...moreRefs] = group.receiptRefs;
  return {
    receipt: {
      ref,
      moreRefs,
      supplierRef: group.supplierRef,
      supplierName: group.supplierName,
      terms,
      receiptNo: group.receiptNo,
      receivedDate: group.receivedDate,
      totalCents: group.totalCents,
      poNumber: group.poNumber.slice(0, 40),
      suggestedDueDate: days === null ? null : addDaysToKey(group.receivedDate, days),
    },
    records: billDocRecords(own.map((doc) => ({ supplierRef: doc.supplierRef ?? null, payee: doc.payee, reference: doc.reference, billDate: doc.billDate, state: "Unpaid" }))),
  };
}

export async function createBill(input: BillInput, actor: FinanceActor): Promise<string> {
  const today = todayKey();
  const problem = billInputProblem(input, today);
  if (problem) throw new InputError(problem);

  let supplierRef = input.supplierRef;
  // The PO No. as typed, else the one on the receipt it is made from.
  let poNumber = input.poNumber?.trim() ?? "";
  const moreReceiptRefs = input.receiptRef ? [...new Set(input.moreReceiptRefs ?? [])].filter((ref) => ref !== input.receiptRef) : [];
  if (input.receiptRef) {
    const from = [input.receiptRef, ...moreReceiptRefs];
    const [receiptCollection, billCollection] = await Promise.all([receipts(), bills()]);
    const docs = await receiptCollection.find({ ref: { $in: from }, status: "Posted" }).toArray();
    const receipt = docs.find((doc) => doc.ref === input.receiptRef);
    if (!receipt || docs.length !== from.length) throw new InputError("That supplier receipt is not posted, or no longer on record.");
    if (docs.some((doc) => doc.supplierRef !== receipt.supplierRef)) throw new InputError("Those receipts are from different suppliers, so they cannot go on one bill.");
    const billed = await billCollection.findOne({ $or: [{ receiptRef: { $in: from } }, { moreReceiptRefs: { $in: from } }], status: { $ne: "void" } });
    if (billed) throw new InputError(`Already billed on ${billed.ref}. Reload the page to see it.`);
    supplierRef = receipt.supplierRef;
    poNumber ||= receipt.poNumber?.trim() ?? "";
  }
  if (supplierRef) {
    const supplierCollection = await suppliers();
    if (!(await supplierCollection.findOne({ ref: supplierRef }))) throw new InputError("That supplier is no longer on record.");
  }

  // The same supplier invoice entered twice would be counted as a cost twice.
  const collection = await bills();
  const matches = findDuplicates(
    { party: input.payee, reference: input.reference, dateKey: input.billDate, amountCents: input.amountCents },
    (await collection.find({ status: "open" }).toArray()).map(billCandidate),
  );
  if (unconfirmed(matches, input.confirmedDuplicates).length > 0) throw new DuplicateError(matches, "bill");

  // A bill paid when entered is checked in full before anything is written,
  // so a refused payment never leaves an unpaid bill behind.
  let pcvNo: string | undefined;
  if (input.paidFrom) {
    const paid = billPaymentProblem(
      { amountCents: input.amountCents, paidOn: input.paidFrom.paidOn },
      { billDate: input.billDate, outstandingCents: input.amountCents, status: "open" },
      today,
    );
    if (paid) throw new InputError(paid);
    const papersWrong = input.paidFrom.papers ? papersProblem(input.paidFrom.papers, today) : null;
    if (papersWrong) throw new InputError(papersWrong);
    const fee = await checkFee(input.paidFrom.fee, input.amountCents, "out");
    const account = await assertCanPayOut(input.paidFrom.accountRef, input.amountCents + (fee?.cents ?? 0), input.paidFrom.paidOn);
    pcvNo = await pettyCashVoucher(account, input.paidFrom.pcvNo);
  }

  // Placed once, when it is entered, so it stays in its section however it is paid later.
  const section = input.section ? openSection(input.section) : defaultSection({ category: input.category, receiptRef: input.receiptRef, cash: Boolean(pcvNo) });
  const line = tidyLine(input.line ?? "", section);

  const now = new Date();
  const doc = {
    payee: input.payee.trim(),
    ...(supplierRef ? { supplierRef } : {}),
    ...(input.receiptRef ? { receiptRef: input.receiptRef } : {}),
    ...(moreReceiptRefs.length ? { moreReceiptRefs } : {}),
    // Paid out of petty cash with no invoice of its own, the bill goes by its voucher.
    reference: input.reference.trim() || pcvNo || "",
    ...(poNumber ? { poNumber } : {}),
    billDate: input.billDate,
    dueDate: input.dueDate,
    amountCents: input.amountCents,
    category: input.category,
    section,
    ...(line ? { line } : {}),
    status: "open" as const,
    opening: false,
    responsiblePerson: input.responsiblePerson.trim() || actor.name,
    remarks: input.remarks.trim(),
    createdBy: actor.name,
    createdAt: now,
    updatedAt: now,
  };

  let ref: string;
  try {
    ref = await insertWithRef(collection, "BL-", 1001, (next) => collection.insertOne({ ...doc, ref: next }));
  } catch (error) {
    if (isDuplicateKey(error, "receiptRef")) throw new InputError("A bill has already been made from that receipt.");
    throw error;
  }
  await logFinanceEvent(
    actor,
    "bill.created",
    ref,
    `${doc.payee} ${formatMoney(doc.amountCents)}, ${expenseCategoryLabel(doc.category)}, dated ${formatQuoteDay(doc.billDate)}, due ${formatQuoteDay(doc.dueDate)}${
      matches.length ? `. Saved past the duplicate warning for ${matches.map((match) => match.ref).join(", ")}` : ""
    }`,
  );

  if (input.paidFrom) {
    await recordBillPayment(
      ref,
      { accountRef: input.paidFrom.accountRef, amountCents: input.amountCents, fee: input.paidFrom.fee, paidOn: input.paidFrom.paidOn, note: "", pcvNo, papers: input.paidFrom.papers },
      actor,
    );
  }
  return ref;
}

export async function recordBillPayment(ref: string, input: BillPaymentInput, actor: FinanceActor): Promise<string> {
  const bill = await findBill(ref);
  if (!bill) throw new InputError("That bill is no longer on record.");
  const problem = billPaymentProblem(
    input,
    { billDate: bill.billDate, outstandingCents: bill.outstandingCents, status: bill.state === "Void" ? "void" : "open" },
    todayKey(),
  );
  if (problem) throw new InputError(problem);
  const papersWrong = input.papers ? papersProblem(input.papers, todayKey()) : null;
  if (papersWrong) throw new InputError(papersWrong);
  const papers = paperFields(input.papers);
  const fee = await checkFee(input.fee, input.amountCents, "out");
  const account = await assertCanPayOut(input.accountRef, input.amountCents + (fee?.cents ?? 0), input.paidOn);
  const pcvNo = await pettyCashVoucher(account, input.pcvNo);

  const collection = await payments();
  const paymentRef = await insertWithRef(collection, "PY-", 1001, (next) =>
    collection.insertOne({
      ref: next,
      accountRef: account.ref,
      direction: "out",
      kind: "bill",
      amountCents: input.amountCents,
      ...(fee ? { fee } : {}),
      paidOn: input.paidOn,
      billRef: ref,
      ...(pcvNo ? { pcvNo } : {}),
      ...papers,
      note: paymentNote(bill, [papersLabel(papers), input.note.trim()].filter(Boolean).join(" · ")),
      status: "recorded",
      createdBy: actor.name,
      createdAt: new Date(),
    }),
  );
  await logFinanceEvent(
    actor,
    "bill.paid",
    paymentRef,
    `${formatMoney(input.amountCents)} on ${ref} from ${account.name}, ${formatQuoteDay(input.paidOn)}${pcvNo ? `, ${pcvNo}` : ""}${
      papersLabel(papers) ? `, ${papersLabel(papers)}` : ""
    }${
      fee ? `, plus ${feeKindLabel(fee.kind).toLowerCase()} ${formatMoney(fee.cents)}` : ""
    }`,
  );
  return paymentRef;
}

/** The lines already used in each section, for the forms to offer again. */
export async function listExpenseLines(): Promise<Partial<Record<ExpenseSection, string[]>>> {
  const collection = await bills();
  const docs = await collection.find({ status: "open", line: { $type: "string" } }).project<Pick<BillDocument, "section" | "line">>({ _id: 0, section: 1, line: 1 }).toArray();
  const used: Partial<Record<ExpenseSection, string[]>> = {};
  for (const doc of docs) {
    if (!doc.section || !doc.line) continue;
    const line = printedLine(doc.section, tidyLine(doc.line, doc.section));
    const section = openSection(doc.section);
    if (used[section]?.includes(line)) continue;
    used[section] = [...(used[section] ?? []), line].sort();
  }
  return used;
}

/**
 * Who, what and when can always be corrected. The amount, the date and the
 * category decide which month's costs the bill is in and how much is owed, so
 * they are fixed once anything has been paid on it; void the payment first.
 * A correction says why, and its history keeps every changed field, old and
 * new, so the bill as first entered can always be read back.
 */
export async function updateBill(
  ref: string,
  changes: Pick<BillInput, "payee" | "reference" | "poNumber" | "billDate" | "dueDate" | "amountCents" | "category" | "section" | "line" | "responsiblePerson" | "remarks">,
  reason: string,
  actor: FinanceActor,
): Promise<void> {
  const bill = await findBill(ref);
  if (!bill) throw new InputError("That bill is no longer on record.");
  if (bill.state === "Void") throw new InputError("A void bill cannot be changed.");
  const problem = billInputProblem(changes, todayKey());
  if (problem) throw new InputError(problem);
  const why = reason.trim();
  if (why.length < MIN_CORRECTION_REASON) throw new InputError("Say why this bill is being corrected.");

  // Where it is on the statement can always be corrected: it moves no money and changes no total.
  const section = changes.section ?? bill.section;
  const place = placeExpense({ ...bill, category: changes.category, payee: changes.payee, section, line: changes.line }, []);

  const changed = fieldChanges([
    { field: "Supplier / payee", from: bill.payee, to: changes.payee.trim() },
    { field: "Invoice / reference", from: bill.reference, to: changes.reference.trim() },
    { field: "PO No.", from: bill.poNumber, to: changes.poNumber?.trim() ?? "" },
    { field: "Invoice date", from: formatQuoteDay(bill.billDate), to: formatQuoteDay(changes.billDate) },
    { field: "Due date", from: formatQuoteDay(bill.dueDate), to: formatQuoteDay(changes.dueDate) },
    { field: "Amount", from: formatMoney(bill.amountCents), to: formatMoney(changes.amountCents) },
    { field: "Category", from: expenseCategoryLabel(bill.category), to: expenseCategoryLabel(changes.category) },
    { field: "Expense section", from: expenseSection(bill.section).label, to: expenseSection(place.section).label },
    { field: "Statement line", from: bill.line, to: place.line },
    { field: "Responsible", from: bill.responsiblePerson, to: changes.responsiblePerson.trim() },
    { field: "Remarks", from: bill.remarks, to: changes.remarks.trim() },
  ]);
  if (changed.length === 0) throw new InputError("Nothing was changed, so nothing was saved.");

  const moneyChanged =
    changes.amountCents !== bill.amountCents || changes.billDate !== bill.billDate || changes.category !== bill.category;
  if (moneyChanged && bill.paidCents > 0) {
    throw new InputError("The amount, date and category are fixed once something has been paid on this bill. Void the payment first.");
  }

  await writeBill(bill, changes, place.section, actor);
  await logFinanceEvent(actor, "bill.corrected", ref, changeSummary(changed), { changes: changed, reason: why });
}

/** Saves a checked change to a bill, and renames it in the notes of its payments, which open with its payee. */
async function writeBill(
  bill: BillSummary,
  changes: Pick<BillInput, "payee" | "reference" | "poNumber" | "billDate" | "dueDate" | "amountCents" | "category" | "line" | "responsiblePerson" | "remarks">,
  section: ExpenseSection,
  actor: FinanceActor,
): Promise<void> {
  const collection = await bills();
  const result = await collection.updateOne(
    { ref: bill.ref, status: "open" },
    {
      $set: {
        payee: changes.payee.trim(),
        reference: changes.reference.trim(),
        poNumber: changes.poNumber?.trim() ?? "",
        billDate: changes.billDate,
        dueDate: changes.dueDate,
        amountCents: changes.amountCents,
        category: changes.category,
        section,
        // Empty when not typed, so its line follows the payee or category.
        line: tidyLine(changes.line ?? "", section),
        responsiblePerson: changes.responsiblePerson.trim(),
        remarks: changes.remarks.trim(),
        updatedBy: actor.name,
        updatedAt: new Date(),
      },
    },
  );
  if (result.matchedCount === 0) throw new InputError("That bill was voided a moment ago.");

  const next = { payee: changes.payee.trim(), reference: changes.reference.trim() };
  if (next.payee === bill.payee && next.reference === bill.reference) return;
  const paymentCollection = await payments();
  for (const payment of bill.payments.filter((entry) => entry.status === "recorded")) {
    // Read again: an edit may have just changed its voucher or cheque.
    const doc = await paymentCollection.findOne({ ref: payment.ref });
    if (doc) await paymentCollection.updateOne({ ref: doc.ref }, { $set: { note: paymentNote(next, noteBeyond(doc.note, [bill.payee, bill.reference, next.payee, next.reference])) } });
  }
}

/**
 * An expense edited on the Expenses tab. What it is, its reference and its
 * remarks can always change. So can the amount, date and account of one
 * already paid, which moves the money with it: one payment for the whole
 * expense follows the edit, keeping its ref, and its old values stay in the
 * history. That is for whoever keeps the books (`mayMoveMoney`), as voiding
 * the payment is. Paid in parts, the payments stay as they are and the
 * expense cannot go below or after them.
 */
export async function updateExpense(ref: string, input: ExpenseEdit, reason: string, actor: FinanceActor, mayMoveMoney: boolean): Promise<void> {
  const today = todayKey();
  const bill = await findBill(ref);
  if (!bill) throw new InputError("That expense is no longer on record.");
  if (bill.state === "Void") throw new InputError("This expense was deleted, so it cannot be changed.");
  const why = reason.trim();
  if (why.length < MIN_CORRECTION_REASON) throw new InputError("Say why this expense is being changed.");
  const line = tidyLine(input.line, input.section);
  const category = editedCategory(bill, input.section, line);
  const problem = billInputProblem({ ...input, category }, today);
  if (problem) throw new InputError(problem);

  const live = bill.payments.filter((payment) => payment.status === "recorded");
  const paid = live.length === 1 && live[0].amountCents === bill.amountCents ? live[0] : null;
  if (paid && !input.payment) throw new InputError("Say what paid this expense.");
  if (!paid && live.length > 0) {
    if (input.amountCents < bill.paidCents) throw new InputError(`${formatMoney(bill.paidCents)} is already paid on this expense, so it cannot be less.`);
    if (live.some((payment) => payment.paidOn < input.billDate)) throw new InputError("The date cannot be after a payment already made on it.");
  }

  const fee = paid ? await editedFee(paid, input) : null;
  const payment = paid && input.payment ? input.payment : null;
  const moneyMoved =
    input.amountCents !== bill.amountCents ||
    input.billDate !== bill.billDate ||
    Boolean(paid && payment && (payment.accountRef !== paid.accountRef || payment.paidOn !== paid.paidOn || (fee?.cents ?? 0) !== (paid.fee?.cents ?? 0) || fee?.kind !== paid.fee?.kind));
  if (moneyMoved && live.length > 0 && !mayMoveMoney) {
    throw new InputError("Only an owner, accounting or an administrator can change the amount, date or account of an expense already paid.");
  }

  // Everything about the payment is checked before anything is written.
  const collection = await payments();
  let next: { account: { ref: string; name: string }; pcvNo?: string; checkNo?: string; checkDate?: string } | null = null;
  if (paid && payment) {
    const wrong =
      billPaymentProblem({ amountCents: input.amountCents, paidOn: payment.paidOn }, { billDate: input.billDate, outstandingCents: input.amountCents, status: "open" }, today) ??
      papersProblem({ ...NO_PAPERS, checkNo: payment.checkNo, checkDate: payment.checkDate }, today);
    if (wrong) throw new InputError(wrong);
    const doc = moneyMoved
      ? await assertCanPayOut(payment.accountRef, input.amountCents + (fee?.cents ?? 0), payment.paidOn, paid.ref)
      : await (await moneyAccounts()).findOne({ ref: payment.accountRef });
    if (!doc) throw new InputError("Choose the account it was paid from.");
    // Petty cash paid before vouchers were kept has none to give.
    const unnumbered = !paid.pcvNo && !payment.pcvNo.trim() && payment.accountRef === paid.accountRef;
    const pcvNo = unnumbered ? undefined : await pettyCashVoucher(doc, payment.pcvNo, paid.ref);
    const { checkNo, checkDate } = paperFields({ ...NO_PAPERS, checkNo: payment.checkNo, checkDate: payment.checkDate });
    next = { account: { ref: doc.ref, name: doc.name }, ...(pcvNo ? { pcvNo } : {}), ...(checkNo ? { checkNo } : {}), ...(checkDate ? { checkDate } : {}) };
  }

  // One with no paper of its own goes by its voucher, and follows it.
  const byVoucher = Boolean(paid?.pcvNo) && bill.reference === paid?.pcvNo;
  const reference = input.reference.trim() || next?.pcvNo || "";
  const place = placeExpense({ ...bill, category, payee: input.payee, section: input.section, line }, []);
  const day = (value: string | null | undefined) => (value ? formatQuoteDay(value) : "");
  const changed = fieldChanges([
    { field: "Expense", from: bill.line, to: place.line },
    { field: "Goes under", from: expenseSection(bill.section).heading, to: expenseSection(place.section).heading },
    { field: "Paid to", from: bill.payee, to: input.payee.trim() },
    { field: "Amount", from: formatMoney(bill.amountCents), to: formatMoney(input.amountCents) },
    { field: "Date", from: day(bill.billDate), to: day(input.billDate) },
    // A due or paid date that is the expense's own date says nothing more.
    ...(bill.dueDate === bill.billDate && input.dueDate === input.billDate ? [] : [{ field: "Due date", from: day(bill.dueDate), to: day(input.dueDate) }]),
    ...(paid && payment && next
      ? [
          ...(paid.paidOn === bill.billDate && payment.paidOn === input.billDate ? [] : [{ field: "Paid on", from: day(paid.paidOn), to: day(payment.paidOn) }]),
          { field: "Paid from", from: paid.accountName, to: next.account.name },
          { field: "PCV No.", from: paid.pcvNo ?? "", to: next.pcvNo ?? "" },
          { field: "Check no.", from: paid.checkNo ?? "", to: next.checkNo ?? "" },
          { field: "Check date", from: day(paid.checkDate), to: day(next.checkDate) },
          { field: "Fee", from: paid.fee?.cents ? formatMoney(paid.fee.cents) : "", to: fee ? formatMoney(fee.cents) : "" },
        ]
      : []),
    { field: "Reference no.", from: byVoucher ? "" : bill.reference, to: input.reference.trim() },
    { field: "Particulars", from: bill.remarks, to: input.remarks.trim() },
  ]);
  if (changed.length === 0) throw new InputError("Nothing was changed, so nothing was saved.");

  if (paid && next && payment) {
    const { pcvNo, checkNo, checkDate, account } = next;
    const kept = noteBeyond(paid.note, [bill.payee, bill.reference, paid.pcvNo, ...papersLabel(paid).split(" · ")]);
    const values = { fee, pcvNo, checkNo, checkDate };
    const cleared = Object.entries(values).filter(([, value]) => !value).map(([key]) => key);
    const result = await collection.updateOne(
      // As it was read: someone else's edit or void in between is never overwritten.
      { ref: paid.ref, status: "recorded", amountCents: paid.amountCents, accountRef: paid.accountRef, paidOn: paid.paidOn },
      {
        $set: {
          accountRef: account.ref,
          amountCents: input.amountCents,
          paidOn: payment.paidOn,
          ...Object.fromEntries(Object.entries(values).filter(([, value]) => value)),
          note: paymentNote({ payee: input.payee.trim(), reference }, [papersLabel({ ...paid, checkNo }), kept].filter(Boolean).join(" · ")),
          updatedBy: actor.name,
          updatedAt: new Date(),
        },
        ...(cleared.length ? { $unset: Object.fromEntries(cleared.map((key) => [key, ""])) } : {}),
      },
    );
    if (result.matchedCount === 0) throw new InputError("Someone changed this expense a moment ago. Open it again.");
  }
  await writeBill(
    bill,
    { ...input, reference, category, line, poNumber: bill.poNumber, responsiblePerson: bill.responsiblePerson },
    place.section,
    actor,
  );
  await logFinanceEvent(actor, "bill.corrected", ref, changeSummary(changed), { changes: changed, reason: why });
}

/** The fee an edited payment carries: its own, with the rule it came from, unless it was changed. */
async function editedFee(paid: Pick<PaymentDocument, "fee">, input: ExpenseEdit): Promise<PaymentFee | null> {
  const asked = input.payment?.fee ?? null;
  if (paid.fee && asked && asked.cents === paid.fee.cents && asked.kind === paid.fee.kind) return paid.fee;
  return (await checkFee(asked, input.amountCents, "out")) ?? null;
}

/**
 * Deletes an expense from the Expenses tab: its payments go back to the
 * accounts that made them and it leaves the costs. Like every void it stays on
 * record with its reason, so the history can still open it.
 */
export async function deleteExpense(ref: string, reason: string, actor: FinanceActor): Promise<void> {
  const why = reason.trim();
  if (why.length < 5) throw new InputError("Say why this expense is being deleted.");
  const bill = await findBill(ref);
  if (!bill) throw new InputError("That expense is no longer on record.");
  if (bill.state === "Void") throw new InputError("This expense is already deleted.");
  for (const payment of bill.payments.filter((entry) => entry.status === "recorded")) {
    await voidBillPayment(payment.ref, why, actor);
  }
  await voidBill(ref, why, actor);
}

/**
 * A bill entered by mistake is voided, never deleted, and only once nothing
 * is paid on it. It gives up its receipt, so the receipt can be billed again.
 */
export async function voidBill(ref: string, reason: string, actor: FinanceActor): Promise<void> {
  const why = reason.trim();
  if (why.length < 5) throw new InputError("Say why this bill is being voided.");
  const bill = await findBill(ref);
  if (!bill) throw new InputError("That bill is no longer on record.");
  if (bill.state === "Void") throw new InputError("This bill is already void.");
  if (bill.paidCents > 0) throw new InputError("Void the payments on this bill first.");

  const collection = await bills();
  const doc = await collection.findOne({ ref });
  await collection.updateOne(
    { ref, status: "open" },
    {
      $set: {
        status: "void",
        voidReason: why,
        updatedBy: actor.name,
        updatedAt: new Date(),
        ...(doc?.receiptRef ? { voidedReceiptRef: doc.receiptRef } : {}),
      },
      $unset: { receiptRef: "" },
    },
  );
  await logFinanceEvent(actor, "bill.voided", ref, `${bill.payee} ${formatMoney(bill.amountCents)} · ${why}`);
}

export async function voidBillPayment(paymentRef: string, reason: string, actor: FinanceActor): Promise<void> {
  await voidPayment(paymentRef, reason, actor, ["bill"]);
}
