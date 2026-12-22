import "server-only";

import { createHash } from "node:crypto";
import { manilaDateKey } from "@/lib/booking-slots";
import {
  MIN_CORRECTION_REASON,
  MIN_RESOLUTION,
  UNENTERED,
  accountIdentity,
  accountInputProblem,
  accountRows,
  changeSummary,
  feeKindLabel,
  fieldChanges,
  figureOf,
  isAmount,
  lowestBalance,
  moneyNatureLabel,
  noteBeyond,
  netMovementCents,
  reconcile,
  transferProblem,
} from "@/lib/finance";
import { fixedStart, moveStart, notStartedText } from "@/lib/account-start";
import { formatMoney, formatSignedMoney } from "@/lib/format";
import { nextPcv, normalizePcv, pcvProblem } from "@/lib/pcv";
import { formatQuoteDay } from "@/lib/quotations";
import { bills, invoices, logFinanceEvent, moneyAccounts, payments, reconciliations, recordAudit } from "./finance";
import { listAttachmentsFor } from "./finance-attachments";
import { toAccount } from "./finance-books";
import { checkFee } from "./finance-fees";
import { InputError, insertWithRef, isDuplicateKey } from "./refs";
import type {
  AccountHistoryLine,
  CountRow,
  DateKey,
  FinanceActor,
  MoneyAccount,
  MoneyAccountDocument,
  MoneyAccountInput,
  MoneyAccountSummary,
  PaymentDocument,
  Reconciliation,
  ReconciliationDocument,
  TransferInput,
} from "@/types";

/**
 * Cash, bank, passbook and e-wallet accounts, transfers between them, and
 * counts set against the book. Balances are never stored: every one is the
 * opening balance plus the payments since, worked out by `accountRows`, so a
 * balance on screen always opens into the records that make it up.
 */

const TYPE_ORDER: Record<MoneyAccount["type"], number> = { cash: 0, bank: 1, ewallet: 2 };

function todayKey(): DateKey {
  return manilaDateKey(new Date());
}

/**
 * The account number is hashed with its bank before it is stored, so the
 * duplicate check works without AEGIS keeping full account numbers.
 */
function hashIdentity(identity: string): string {
  return createHash("sha256").update(identity).digest("hex");
}

function toReconciliation(doc: ReconciliationDocument): Reconciliation {
  return {
    ref: doc.ref,
    accountRef: doc.accountRef,
    asOf: doc.asOf,
    countedCents: doc.countedCents,
    bookCents: doc.bookCents,
    differenceCents: doc.differenceCents,
    status: doc.status,
    resolution: doc.resolution ?? "",
    resolvedBy: doc.resolvedBy ?? "",
    createdBy: doc.createdBy,
  };
}

async function readAll() {
  const [accountCollection, paymentCollection, countCollection] = await Promise.all([
    moneyAccounts(),
    payments(),
    reconciliations(),
  ]);
  const [accountDocs, paymentDocs, countDocs] = await Promise.all([
    accountCollection.find().toArray(),
    paymentCollection.find().toArray(),
    countCollection.find().sort({ asOf: -1, createdAt: -1 }).toArray(),
  ]);
  return {
    accounts: accountDocs.map(toAccount),
    accountDocs,
    payments: paymentDocs,
    recorded: paymentDocs.filter((payment) => payment.status === "recorded"),
    counts: countDocs,
  };
}

// ---- Petty cash vouchers -------------------------------------------------------------

/** The voucher after the highest PCV No. used, void ones included (their paper is spent), or null before the first. */
export async function nextPcvNumber(): Promise<string | null> {
  const collection = await payments();
  const used = await collection.find({ pcvNo: { $type: "string" } }).project<{ pcvNo: string }>({ pcvNo: 1 }).toArray();
  return nextPcv(used.map((doc) => doc.pcvNo));
}

/**
 * The PCV No. a payment out of this account carries: required, in the
 * sheet's format and not on another recorded payment when the account is
 * cash (petty cash); none for a bank or e-wallet, which have their own
 * references. Checked before anything is written.
 */
export async function pettyCashVoucher(
  account: Pick<MoneyAccount, "type" | "name">,
  typed: string | undefined,
  /** The payment being edited, which may keep its own voucher. */
  editing?: string,
): Promise<string | undefined> {
  if (account.type !== "cash") return undefined;
  const problem = pcvProblem(typed ?? "");
  if (problem) throw new InputError(`${account.name} is petty cash: ${problem.charAt(0).toLowerCase()}${problem.slice(1)}`);
  const pcvNo = normalizePcv(typed ?? "") as string;
  const collection = await payments();
  const taken = await collection.findOne({ pcvNo, status: "recorded", ...(editing ? { ref: { $ne: editing } } : {}) });
  if (taken) throw new InputError(`${pcvNo} is already used on ${taken.ref}. Each voucher is used once.`);
  return pcvNo;
}

async function findAccount(ref: string): Promise<MoneyAccount | null> {
  const collection = await moneyAccounts();
  const doc = await collection.findOne({ ref });
  return doc ? toAccount(doc) : null;
}

export async function listAccountSummaries(asOf: DateKey = todayKey()): Promise<MoneyAccountSummary[]> {
  const { accounts, accountDocs, payments: all, recorded, counts } = await readAll();
  return accounts
    .map((account) => {
      const rows = accountRows(account, recorded, asOf);
      const own = counts.filter((count) => count.accountRef === account.ref);
      const doc = accountDocs.find((entry) => entry.ref === account.ref);
      return {
        ...account,
        audit: doc ? recordAudit(doc, "Entered in Finance") : recordAudit({ createdAt: new Date(0) }, "Entered in Finance"),
        balanceCents: figureOf(rows).cents,
        lastCount: own[0] ? toReconciliation(own[0]) : null,
        openCounts: own.filter((count) => count.status === "open").length,
        hasActivity:
          own.length > 0 ||
          all.some((payment) => payment.accountRef === account.ref || payment.toAccountRef === account.ref),
      };
    })
    .sort((a, b) => TYPE_ORDER[a.type] - TYPE_ORDER[b.type] || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}

/**
 * One account's history, newest first, for its drawer: every line of its
 * balance, described in full, with the balance after it, who recorded it and
 * the documents behind it. A sale or expense paid on the spot keeps
 * its documents on the invoice or bill it made, so those are shown here too.
 */
export async function loadAccountHistory(accountRef: string, asOf: DateKey = todayKey()): Promise<AccountHistoryLine[]> {
  const { accounts, accountDocs, recorded } = await readAll();
  const account = accounts.find((entry) => entry.ref === accountRef);
  const accountDoc = accountDocs.find((entry) => entry.ref === accountRef);
  if (!account || !accountDoc || account.openingDate > asOf) return [];

  const mine = recorded
    .filter((payment) => payment.paidOn <= asOf)
    .filter((payment) => payment.accountRef === accountRef || (payment.kind === "transfer" && payment.toAccountRef === accountRef))
    // Same-day lines in the order they were recorded, so the running balance reads true.
    .sort((a, b) => (a.paidOn < b.paidOn ? -1 : a.paidOn > b.paidOn ? 1 : a.createdAt.getTime() - b.createdAt.getTime()));

  const invoiceRefs = [...new Set(mine.map((payment) => payment.invoiceRef).filter((ref): ref is string => Boolean(ref)))];
  const billRefs = [...new Set(mine.map((payment) => payment.billRef).filter((ref): ref is string => Boolean(ref)))];
  const [invoiceDocs, billDocs, files] = await Promise.all([
    invoiceRefs.length ? (await invoices()).find({ ref: { $in: invoiceRefs } }).toArray() : Promise.resolve([]),
    billRefs.length ? (await bills()).find({ ref: { $in: billRefs } }).toArray() : Promise.resolve([]),
    listAttachmentsFor([accountRef, ...mine.map((payment) => payment.ref), ...invoiceRefs, ...billRefs]),
  ]);
  const filesFor = (...refs: (string | null | undefined)[]) => files.filter((file) => refs.includes(file.recordRef));
  const nameOf = (ref: string | undefined) => accounts.find((entry) => entry.ref === ref)?.name ?? ref ?? "";

  let balance = account.openingBalanceCents;
  const lines: AccountHistoryLine[] = [
    {
      ref: account.ref,
      kind: "opening",
      dateKey: account.openingDate,
      title: "Opening balance",
      party: "",
      reference: "",
      pcvNo: null,
      paymentType: "",
      particulars: "Opening balance",
      note: "",
      linkedRef: null,
      amountCents: account.openingBalanceCents,
      feeCents: 0,
      balanceCents: balance,
      recordedBy: accountDoc.createdBy ?? "",
      recordedAt: accountDoc.createdAt.toISOString(),
      attachments: filesFor(account.ref),
      voidable: false,
    },
  ];

  // After a start moved earlier: the day the balance is known from, and what older records do not explain.
  const gap = accountRows(account, mine, asOf).find((row) => row.kind === "unentered");
  const addGap = () => {
    if (!gap) return;
    balance += gap.amountCents;
    lines.push({
      ...lines[0],
      kind: "unentered",
      dateKey: gap.dateKey,
      title: UNENTERED,
      particulars: UNENTERED,
      note: `Brings the balance to ${formatMoney(fixedStart(account).cents)}, what it was at the start of this day. Goes as older records are entered.`,
      amountCents: gap.amountCents,
      balanceCents: balance,
      attachments: [],
    });
  };
  const gapBefore = gap ? mine.findIndex((payment) => payment.paidOn >= gap.dateKey) : -1;

  for (const [index, payment] of mine.entries()) {
    if (index === gapBefore) addGap();
    const arrives = payment.kind === "transfer" && payment.toAccountRef === accountRef;
    const feeCents = !arrives && payment.fee && payment.fee.cents > 0 ? payment.fee.cents : 0;
    const amountCents = arrives ? payment.amountCents : netMovementCents(payment);
    balance += amountCents;

    const invoice = payment.invoiceRef ? invoiceDocs.find((doc) => doc.ref === payment.invoiceRef) : undefined;
    const bill = payment.billRef ? billDocs.find((doc) => doc.ref === payment.billRef) : undefined;
    let kind: AccountHistoryLine["kind"] = payment.direction === "in" ? "in" : "out";
    let title: string;
    let party = "";
    let reference = "";
    if (payment.kind === "transfer") {
      kind = arrives ? "transfer-in" : "transfer-out";
      title = arrives ? "Transfer in" : "Transfer out";
      party = arrives ? `From ${nameOf(payment.accountRef)}` : `To ${nameOf(payment.toAccountRef)}`;
    } else if (payment.reconciliationRef) {
      kind = "adjustment";
      title = "Count adjustment";
      reference = `Count ${payment.reconciliationRef}`;
    } else if (payment.kind === "collection") {
      // A sale entered as Money In is an invoice collected the same day.
      title = invoice && invoice.invoiceDate === payment.paidOn && invoice.dueDate === payment.paidOn ? "Sale" : "Collection";
      party = invoice?.customerName ?? "";
      reference = invoice ? `Invoice ${invoice.number}` : "";
    } else if (payment.kind === "bill") {
      title = bill && bill.billDate === payment.paidOn && bill.dueDate === payment.paidOn ? "Expense" : "Bill payment";
      party = bill?.payee ?? "";
      reference = bill?.reference ? `Ref. ${bill.reference}` : "";
    } else {
      title = payment.nature ? moneyNatureLabel(payment.nature) : payment.direction === "in" ? "Money in" : "Money out";
      party = payment.party ?? "";
      reference = payment.reference ? `Ref. ${payment.reference}` : "";
    }
    // Money out of petty cash goes by its voucher, as on the petty cash sheet.
    if (payment.pcvNo) reference = payment.pcvNo;
    // A payment's note opens with the payee and voucher shown beside it; only what it adds is kept.
    const added = noteBeyond(payment.note, [party, payment.pcvNo]);
    // The sheet's particulars: who, then what for, each said once.
    const said = [party, bill?.remarks, invoice?.followUp.remarks, added]
      .map((text) => (text ?? "").trim())
      .filter((text, index, all) => text && all.findIndex((other) => other.toLowerCase() === text.toLowerCase()) === index);
    const particulars = said.length ? said.join(" — ") : title;

    lines.push({
      ref: payment.ref,
      kind,
      dateKey: payment.paidOn,
      title,
      party,
      reference,
      pcvNo: payment.pcvNo ?? null,
      paymentType: payment.paymentType ?? "",
      particulars,
      note: payment.reconciliationRef ? "" : added,
      linkedRef: payment.invoiceRef ?? payment.billRef ?? null,
      amountCents,
      feeCents,
      balanceCents: balance,
      recordedBy: payment.createdBy,
      recordedAt: payment.createdAt.toISOString(),
      attachments: filesFor(payment.ref, payment.invoiceRef, payment.billRef),
      voidable: payment.kind === "transfer" || payment.kind === "other",
    });
  }
  if (gapBefore < 0) addGap();
  return lines.reverse();
}

/** Every count on record, newest first, with what the book says for that day now. */
export async function listCounts(): Promise<CountRow[]> {
  const { accounts, recorded, counts } = await readAll();
  return counts.map((doc) => {
    const account = accounts.find((entry) => entry.ref === doc.accountRef);
    return {
      ...toReconciliation(doc),
      bookNowCents: account ? figureOf(accountRows(account, recorded, doc.asOf)).cents : doc.bookCents,
    };
  });
}

/** Counts whose difference nobody has explained yet: the owner's discrepancy alert. */
export async function listOpenDiscrepancies(): Promise<(Reconciliation & { accountName: string })[]> {
  const [countCollection, accountCollection] = await Promise.all([reconciliations(), moneyAccounts()]);
  const [docs, accounts] = await Promise.all([
    countCollection.find({ status: "open" }).sort({ asOf: -1 }).toArray(),
    accountCollection.find().toArray(),
  ]);
  return docs.map((doc) => ({
    ...toReconciliation(doc),
    accountName: accounts.find((account) => account.ref === doc.accountRef)?.name ?? doc.accountRef,
  }));
}

function duplicateMessage(existing: Pick<MoneyAccountDocument, "ref" | "name" | "bankKind">): string {
  return `This account is already on record as ${existing.ref} (${existing.name}). A passbook is the same money as its bank account, so each account is entered once.`;
}

export async function createAccount(input: MoneyAccountInput, actor: FinanceActor): Promise<string> {
  const today = todayKey();
  const problem = accountInputProblem(input, today);
  if (problem) throw new InputError(problem);

  const digits = input.type === "cash" ? "" : input.accountNumber.replace(/\D/g, "");
  const identity = input.type === "cash" ? null : accountIdentity(input.institution, digits);
  const accountKey = identity ? hashIdentity(identity) : undefined;

  const collection = await moneyAccounts();
  if (accountKey) {
    const existing = await collection.findOne({ accountKey });
    if (existing) throw new InputError(duplicateMessage(existing));
  }

  const now = new Date();
  let ref: string;
  try {
    ref = await insertWithRef(collection, "MA-", 1001, (next) =>
      collection.insertOne({
        ref: next,
        type: input.type,
        ...(input.type === "bank" ? { bankKind: input.bankKind ?? "account" } : {}),
        name: input.name.trim(),
        institution: input.type === "cash" ? "" : input.institution.trim(),
        numberLast4: digits.slice(-4),
        ...(accountKey ? { accountKey } : {}),
        openingBalanceCents: input.openingBalanceCents,
        openingDate: input.openingDate,
        active: true,
        createdBy: actor.name,
        createdAt: now,
        updatedAt: now,
      }),
    );
  } catch (error) {
    // Two people adding the same account at once: the index decides.
    if (isDuplicateKey(error, "accountKey") && accountKey) {
      const existing = await collection.findOne({ accountKey });
      throw new InputError(existing ? duplicateMessage(existing) : "This account is already on record.");
    }
    throw error;
  }

  await logFinanceEvent(
    actor,
    "account.created",
    ref,
    `${input.name.trim()}, opening balance ${formatMoney(input.openingBalanceCents)} on ${formatQuoteDay(input.openingDate)}`,
  );
  return ref;
}

/**
 * The name can always change. The opening balance and its day can be corrected
 * freely while nothing has moved through the account and nobody has counted
 * it. After that the start can only move to an earlier day, which leaves every
 * balance and count since as it was (`moveStart`). A correction says why, and
 * the history keeps the old and new values.
 */
export async function updateAccount(
  ref: string,
  changes: { name: string; openingBalanceCents: number; openingDate: DateKey },
  reason: string,
  actor: FinanceActor,
): Promise<void> {
  const account = await findAccount(ref);
  if (!account) throw new InputError("That account is no longer on record.");
  const name = changes.name.trim();
  if (!name) throw new InputError("Give the account a name.");
  const why = reason.trim();
  if (why.length < MIN_CORRECTION_REASON) throw new InputError("Say why this account is being changed.");
  const changed = fieldChanges([
    { field: "Name", from: account.name, to: name },
    { field: "Opening balance", from: formatMoney(account.openingBalanceCents), to: formatMoney(changes.openingBalanceCents) },
    { field: "Opening date", from: formatQuoteDay(account.openingDate), to: formatQuoteDay(changes.openingDate) },
  ]);
  if (changed.length === 0) throw new InputError("Nothing was changed, so nothing was saved.");

  const openingChanged =
    changes.openingBalanceCents !== account.openingBalanceCents || changes.openingDate !== account.openingDate;
  let knownBalance = account.knownBalance;
  if (openingChanged) {
    if (!isAmount(changes.openingBalanceCents, true)) throw new InputError("The opening balance must be zero or more.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(changes.openingDate) || changes.openingDate > todayKey()) {
      throw new InputError("Choose a day that has already come for the opening balance.");
    }
    const { recorded, counts } = await readAll();
    const summary = (await listAccountSummaries()).find((entry) => entry.ref === ref);
    if (summary?.hasActivity) {
      const days = counts.filter((count) => count.accountRef === ref).map((count) => count.asOf);
      const moved = moveStart(account, changes, recorded, days);
      if ("problem" in moved) throw new InputError(moved.problem);
      knownBalance = moved.account.knownBalance;
    } else {
      knownBalance = undefined;
    }
  }

  const collection = await moneyAccounts();
  await collection.updateOne(
    { ref },
    {
      $set: {
        name,
        openingBalanceCents: changes.openingBalanceCents,
        openingDate: changes.openingDate,
        ...(knownBalance ? { knownBalance } : {}),
        updatedBy: actor.name,
        updatedAt: new Date(),
      },
      ...(knownBalance ? {} : { $unset: { knownBalance: "" as const } }),
    },
  );
  await logFinanceEvent(actor, "account.corrected", ref, changeSummary(changed), { changes: changed, reason: why });
}

/** Set aside, never deleted; and only once it is empty, so no money drops out of Standing. */
export async function setAccountActive(ref: string, active: boolean, actor: FinanceActor): Promise<void> {
  const summary = (await listAccountSummaries()).find((entry) => entry.ref === ref);
  if (!summary) throw new InputError("That account is no longer on record.");
  if (!active && summary.balanceCents !== 0) {
    throw new InputError(`${summary.name} still holds ${formatMoney(summary.balanceCents)}. Transfer it to another account first.`);
  }
  const collection = await moneyAccounts();
  await collection.updateOne({ ref }, { $set: { active, updatedBy: actor.name, updatedAt: new Date() } });
  await logFinanceEvent(actor, active ? "account.reopened" : "account.set-aside", ref, summary.name);
}

function belowZero(name: string, lowest: { cents: number; dateKey: DateKey }): string {
  return `That would take ${name} below zero (${formatSignedMoney(lowest.cents)} on ${formatQuoteDay(lowest.dateKey)}).`;
}

export async function recordTransfer(input: TransferInput, actor: FinanceActor): Promise<string> {
  const today = todayKey();
  const { accounts, recorded } = await readAll();
  const from = accounts.find((account) => account.ref === input.fromRef) ?? null;
  const to = accounts.find((account) => account.ref === input.toRef) ?? null;
  for (const account of [from, to]) {
    if (account && input.paidOn && input.paidOn < account.openingDate) throw new InputError(notStartedText(account));
  }
  const problem = transferProblem(input, from, to, today);
  if (problem || !from || !to) throw new InputError(problem ?? "Choose both accounts.");
  // A fee on a transfer (InstaPay, a GCash cash-out) is paid by the account
  // the money leaves; the other account receives the full amount moved.
  const fee = await checkFee(input.fee, input.amountCents, "out");

  const note = input.note.trim();
  const candidate = {
    ref: "PENDING",
    accountRef: from.ref,
    toAccountRef: to.ref,
    direction: "out" as const,
    kind: "transfer" as const,
    amountCents: input.amountCents,
    ...(fee ? { fee } : {}),
    paidOn: input.paidOn,
    note,
    status: "recorded" as const,
  };
  const lowest = lowestBalance(from, [...recorded, candidate], input.paidOn, today);
  if (lowest.cents < 0) throw new InputError(belowZero(from.name, lowest));

  const collection = await payments();
  const ref = await insertWithRef(collection, "PY-", 1001, (next) =>
    collection.insertOne({ ...candidate, ref: next, createdBy: actor.name, createdAt: new Date() }),
  );
  await logFinanceEvent(
    actor,
    "transfer.recorded",
    ref,
    `${formatMoney(input.amountCents)} from ${from.name} to ${to.name} on ${formatQuoteDay(input.paidOn)}${
      fee ? `, plus ${feeKindLabel(fee.kind).toLowerCase()} ${formatMoney(fee.cents)} from ${from.name}` : ""
    }`,
  );
  return ref;
}

/**
 * Voids a payment recorded by mistake. Kept, marked void, with the reason.
 * Refused when taking it back would leave an account below zero, which would
 * mean money already spent from it. The Accounts screen voids transfers and
 * adjustments; a bill or invoice voids its own payments, so each is undone
 * where the person can see what it settled.
 */
export async function voidPayment(
  ref: string,
  reason: string,
  actor: FinanceActor,
  kinds: PaymentDocument["kind"][] = ["transfer", "other"],
): Promise<PaymentDocument> {
  const why = reason.trim();
  if (why.length < 5) throw new InputError("Say why this is being voided.");
  const { accounts, recorded } = await readAll();
  const target = recorded.find((payment) => payment.ref === ref);
  if (!target) throw new InputError("That payment is already void or no longer on record.");
  if (!kinds.includes(target.kind)) {
    throw new InputError(
      target.kind === "transfer" || target.kind === "other"
        ? "Transfers and adjustments are voided from the account."
        : "Collections and bill payments are voided from the invoice or bill they settle.",
    );
  }

  const remaining = recorded.filter((payment) => payment.ref !== ref);
  const today = todayKey();
  for (const accountRef of [target.accountRef, target.toAccountRef]) {
    const account = accounts.find((entry) => entry.ref === accountRef);
    if (!account) continue;
    const lowest = lowestBalance(account, remaining, target.paidOn, today);
    // An account already below zero does not stop money being put back in it.
    if (lowest.cents < 0 && lowest.cents < lowestBalance(account, recorded, target.paidOn, today).cents) {
      throw new InputError(belowZero(account.name, lowest));
    }
  }

  const collection = await payments();
  const result = await collection.updateOne(
    { ref, status: "recorded" },
    { $set: { status: "void", voidReason: why, updatedBy: actor.name, updatedAt: new Date() } },
  );
  if (result.modifiedCount === 0) throw new InputError("That payment is already void.");
  await logFinanceEvent(actor, "payment.voided", ref, `${formatMoney(target.amountCents)} · ${why}`);
  return target;
}

/** Checks money can arrive in an account on a day: the account is in use and existed then. */
export async function assertCanPayIn(accountRef: string, paidOn: DateKey): Promise<MoneyAccount> {
  const account = await findAccount(accountRef);
  if (!account) throw new InputError("Choose the account it was paid into.");
  if (!account.active) throw new InputError(`${account.name} is no longer used.`);
  if (paidOn < account.openingDate) throw new InputError(notStartedText(account));
  return account;
}

/**
 * Checks money can leave an account on a day, before anything is written:
 * the account is in use, existed then, and stays at or above zero on that day
 * and every day after. `editing` is the payment this one replaces: it is taken
 * out first, and an account already below zero is only kept from going lower.
 */
export async function assertCanPayOut(accountRef: string, amountCents: number, paidOn: DateKey, editing?: string): Promise<MoneyAccount> {
  const { accounts, recorded } = await readAll();
  const old = editing ? recorded.find((payment) => payment.ref === editing) : undefined;
  const account = accounts.find((entry) => entry.ref === accountRef);
  if (!account) throw new InputError("Choose the account it was paid from.");
  if (!account.active && old?.accountRef !== accountRef) throw new InputError(`${account.name} is no longer used.`);
  if (paidOn < account.openingDate) throw new InputError(notStartedText(account));
  const candidate = {
    ref: "PENDING",
    accountRef,
    direction: "out" as const,
    kind: "bill" as const,
    amountCents,
    paidOn,
    note: "",
    status: "recorded" as const,
  };
  const today = todayKey();
  const from = old && old.paidOn < paidOn ? old.paidOn : paidOn;
  const lowest = lowestBalance(account, [...recorded.filter((payment) => payment !== old), candidate], from, today);
  if (lowest.cents < 0 && !(old && lowest.cents >= lowestBalance(account, recorded, from, today).cents)) {
    throw new InputError(belowZero(account.name, lowest));
  }
  return account;
}

export async function recordCount(
  accountRef: string,
  asOf: DateKey,
  countedCents: number,
  actor: FinanceActor,
): Promise<{ ref: string; differenceCents: number }> {
  const { accounts, recorded } = await readAll();
  const account = accounts.find((entry) => entry.ref === accountRef);
  if (!account) throw new InputError("That account is no longer on record.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf) || asOf > todayKey()) throw new InputError("Choose a day that has already come.");
  if (asOf < account.openingDate) throw new InputError(notStartedText(account));
  if (!isAmount(countedCents, true)) throw new InputError("Enter the counted or statement balance, zero or more.");

  const bookCents = figureOf(accountRows(account, recorded, asOf)).cents;
  const { differenceCents, status } = reconcile(bookCents, countedCents);
  const collection = await reconciliations();
  const ref = await insertWithRef(collection, "RC-", 1001, (next) =>
    collection.insertOne({
      ref: next,
      accountRef,
      asOf,
      countedCents,
      bookCents,
      differenceCents,
      status,
      createdBy: actor.name,
      createdAt: new Date(),
    }),
  );
  await logFinanceEvent(
    actor,
    "count.recorded",
    ref,
    `${account.name} on ${formatQuoteDay(asOf)}: counted ${formatMoney(countedCents)}, book ${formatMoney(bookCents)}`,
  );
  return { ref, differenceCents };
}

/**
 * An administrator explains an open difference. With `adjust`, the book is
 * brought to the count by an `other` payment for the difference on the count's
 * day, which moves the balance and is never income or expense. Without it the
 * explanation stands alone (a deposit still in transit, a payment recorded
 * since). Safe to repeat: an adjustment already made for this count is reused.
 */
export async function resolveCount(
  ref: string,
  resolution: string,
  adjust: boolean,
  actor: FinanceActor,
): Promise<void> {
  const text = resolution.trim();
  if (text.length < MIN_RESOLUTION) {
    throw new InputError(`Say what the difference was and why (at least ${MIN_RESOLUTION} characters).`);
  }
  const countCollection = await reconciliations();
  const count = await countCollection.findOne({ ref });
  if (!count) throw new InputError("That count is no longer on record.");
  if (count.status !== "open") throw new InputError("That count has no open difference.");

  if (adjust) {
    const { accounts, recorded } = await readAll();
    const account = accounts.find((entry) => entry.ref === count.accountRef);
    if (!account) throw new InputError("That account is no longer on record.");
    const already = recorded.find((payment) => payment.reconciliationRef === ref);
    if (!already) {
      const adjustment: Omit<PaymentDocument, "businessId" | "ref" | "createdAt" | "createdBy"> = {
        accountRef: account.ref,
        direction: count.differenceCents > 0 ? "in" : "out",
        kind: "other",
        amountCents: Math.abs(count.differenceCents),
        paidOn: count.asOf,
        reconciliationRef: ref,
        note: `Adjustment to count ${ref}`,
        status: "recorded",
      };
      const lowest = lowestBalance(account, [...recorded, { ...adjustment, ref: "PENDING" }], count.asOf, todayKey());
      if (lowest.cents < 0) throw new InputError(belowZero(account.name, lowest));
      const paymentCollection = await payments();
      const paymentRef = await insertWithRef(paymentCollection, "PY-", 1001, (next) =>
        paymentCollection.insertOne({ ...adjustment, ref: next, createdBy: actor.name, createdAt: new Date() }),
      );
      await logFinanceEvent(actor, "count.adjusted", paymentRef, `${account.name} ${formatSignedMoney(count.differenceCents)} to match ${ref}`);
    }
  }

  const result = await countCollection.updateOne(
    { ref, status: "open" },
    { $set: { status: "resolved", resolution: text, resolvedBy: actor.name, resolvedAt: new Date() } },
  );
  if (result.modifiedCount === 0) throw new InputError("Someone resolved this count a moment ago.");
  await logFinanceEvent(actor, "count.resolved", ref, adjust ? `Book adjusted. ${text}` : text);
}
