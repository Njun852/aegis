import "server-only";

import { manilaDateKey } from "@/lib/booking-slots";
import {
  MONEY_NATURES,
  changeSummary,
  feeKindLabel,
  fieldChanges,
  findDuplicates,
  moneyEntryProblem,
  moneyNatureLabel,
  paperFields,
  papersProblem,
} from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { paymentTypeProblem, tidyPaymentType } from "@/lib/payment-types";
import { formatQuoteDay } from "@/lib/quotations";
import { DuplicateError, logFinanceEvent, moneyAccounts, payments, recordAudit, toPaymentView, unconfirmed } from "./finance";
import { assertCanPayIn, assertCanPayOut, pettyCashVoucher } from "./finance-accounts";
import { createBill } from "./finance-bills";
import { checkFee } from "./finance-fees";
import { createInvoice } from "./finance-invoices";
import { InputError, insertWithRef } from "./refs";
import type { FinanceActor, MoneyEntryInput, PaymentDetail, PaymentDocument, PaymentPapers } from "@/types";

/**
 * Money In and Money Out entered on their own, without an invoice or bill
 * already on file. A sale is posted as an invoice collected the same day and
 * an expense as a bill paid the same day, so Income, Receivables, Payables
 * and the month-end reports treat them exactly like any other. Everything
 * else (owner's money, loans, other) is an `other` payment, which moves one
 * balance and is never income or expense.
 */

function todayKey(): string {
  return manilaDateKey(new Date());
}

/** Where the entry landed: the invoice, the bill or the payment, for the screen to open. */
export type MoneyEntryResult = { kind: "invoice" | "bill" | "payment"; ref: string };

export async function recordMoney(input: MoneyEntryInput, actor: FinanceActor): Promise<MoneyEntryResult> {
  const problem =
    moneyEntryProblem(input, todayKey()) ?? (input.direction === "in" ? paymentTypeProblem(input.paymentType) : null);
  if (problem) throw new InputError(problem);
  const nature = MONEY_NATURES.find((entry) => entry.key === input.nature)!;
  const description = input.description.trim();

  if (nature.key === "sale") {
    const ref = await createInvoice(
      {
        customerName: input.party,
        customerRef: null,
        jobOrderRef: null,
        number: input.reference,
        invoiceDate: input.paidOn,
        dueDate: input.paidOn,
        amountCents: input.amountCents,
        responsiblePerson: actor.name,
        remarks: description,
        nextFollowUpDate: null,
        collectedInto: { accountRef: input.accountRef, paidOn: input.paidOn, fee: input.fee, paymentType: input.paymentType },
        confirmedDuplicates: input.confirmedDuplicates,
      },
      actor,
    );
    return { kind: "invoice", ref };
  }
  if (nature.key === "expense") {
    const ref = await createBill(
      {
        payee: input.party,
        supplierRef: null,
        receiptRef: null,
        reference: input.reference,
        billDate: input.paidOn,
        dueDate: input.paidOn,
        amountCents: input.amountCents,
        category: input.category!,
        responsiblePerson: actor.name,
        remarks: description,
        paidFrom: { accountRef: input.accountRef, paidOn: input.paidOn, fee: input.fee, pcvNo: input.pcvNo },
        confirmedDuplicates: input.confirmedDuplicates,
      },
      actor,
    );
    return { kind: "bill", ref };
  }

  // Owner's money, a loan, other: one payment that moves one balance.
  const fee = await checkFee(input.fee, input.amountCents, input.direction);
  const account =
    input.direction === "in"
      ? await assertCanPayIn(input.accountRef, input.paidOn)
      : await assertCanPayOut(input.accountRef, input.amountCents + (fee?.cents ?? 0), input.paidOn);
  // Money out of petty cash carries its voucher; money in has none.
  const pcvNo = input.direction === "out" ? await pettyCashVoucher(account, input.pcvNo) : undefined;

  const collection = await payments();
  const party = input.party.trim();
  const reference = input.reference.trim();
  const live = await collection.find({ kind: "other", status: "recorded", nature: { $in: MONEY_NATURES.map((entry) => entry.key) } }).toArray();
  const matches = findDuplicates(
    { party, reference, dateKey: input.paidOn, amountCents: input.amountCents },
    live
      .filter((doc) => doc.direction === input.direction)
      .map((doc) => ({
        ref: doc.ref,
        party: doc.party ?? "",
        reference: doc.reference ?? "",
        dateKey: doc.paidOn,
        amountCents: doc.amountCents,
        label: [moneyNatureLabel(doc.nature!), doc.party, doc.reference, formatMoney(doc.amountCents), formatQuoteDay(doc.paidOn)].filter(Boolean).join(" · "),
      })),
  );
  if (unconfirmed(matches, input.confirmedDuplicates).length > 0) throw new DuplicateError(matches, "entry");

  const ref = await insertWithRef(collection, "PY-", 1001, (next) =>
    collection.insertOne({
      ref: next,
      accountRef: account.ref,
      direction: input.direction,
      kind: "other",
      amountCents: input.amountCents,
      ...(fee ? { fee } : {}),
      paidOn: input.paidOn,
      nature: nature.key,
      ...(party ? { party } : {}),
      ...(reference ? { reference } : {}),
      ...(pcvNo ? { pcvNo } : {}),
      ...(input.direction === "in" ? { paymentType: tidyPaymentType(input.paymentType) } : {}),
      note: description,
      status: "recorded",
      createdBy: actor.name,
      createdAt: new Date(),
    }),
  );
  await logFinanceEvent(
    actor,
    input.direction === "in" ? "money.in" : "money.out",
    ref,
    [
      `${nature.label}: ${formatMoney(input.amountCents)} ${input.direction === "in" ? "into" : "from"} ${account.name} on ${formatQuoteDay(input.paidOn)}`,
      party,
      pcvNo,
      input.direction === "in" && `by ${tidyPaymentType(input.paymentType)}`,
      reference && `ref. ${reference}`,
      fee && `${feeKindLabel(fee.kind).toLowerCase()} ${formatMoney(fee.cents)}`,
      matches.length > 0 && `saved past the duplicate warning for ${matches.map((match) => match.ref).join(", ")}`,
    ]
      .filter(Boolean)
      .join(", "),
  );
  return { kind: "payment", ref };
}

/**
 * The cheque and OR on a bill payment or a collection, filled in or corrected
 * after it was recorded: a supplier issues its OR when the cheque is picked
 * up, often days later. They move no money, so unlike the amount they can
 * change; each change goes into the history of the bill or invoice it settles.
 */
export async function setPaymentPapers(ref: string, input: PaymentPapers, actor: FinanceActor): Promise<void> {
  const problem = papersProblem(input, todayKey());
  if (problem) throw new InputError(problem);
  const collection = await payments();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError("That payment is no longer on record.");
  if (doc.status === "void") throw new InputError("A void payment cannot be changed.");
  if (doc.kind !== "bill" && doc.kind !== "collection") {
    throw new InputError("Cheque, OR and 2307 details are kept on bill payments and collections only.");
  }
  const next = paperFields(input);
  const day = (value: string | null | undefined) => (value ? formatQuoteDay(value) : "");
  const changes = fieldChanges([
    { field: "Cheque no.", from: doc.checkNo ?? "", to: next.checkNo ?? "" },
    { field: "Cheque date", from: day(doc.checkDate), to: day(next.checkDate) },
    { field: "OR no.", from: doc.orNo ?? "", to: next.orNo ?? "" },
    { field: "OR date", from: day(doc.orDate), to: day(next.orDate) },
    { field: "2307 tax withheld", from: doc.form2307Cents ? formatMoney(doc.form2307Cents) : "", to: next.form2307Cents ? formatMoney(next.form2307Cents) : "" },
    { field: "2307 date", from: day(doc.form2307Date), to: day(next.form2307Date) },
  ]);
  if (changes.length === 0) throw new InputError("Nothing was changed, so nothing was saved.");

  const cleared = (["checkNo", "checkDate", "orNo", "orDate", "form2307Cents", "form2307Date"] as const).filter((key) => !next[key]);
  await collection.updateOne(
    { ref, status: "recorded" },
    {
      ...(Object.keys(next).length ? { $set: next } : {}),
      ...(cleared.length ? { $unset: Object.fromEntries(cleared.map((key) => [key, ""])) } : {}),
    },
  );
  await logFinanceEvent(actor, "payment.papers", doc.billRef ?? doc.invoiceRef ?? ref, `${ref}: ${changeSummary(changes)}`, {
    changes,
    reason: "Cheque / OR / 2307 details of a recorded payment",
  });
}

/** One payment with both accounts' names and its audit line, for the payment drawer. */
export async function findPaymentDetail(ref: string): Promise<PaymentDetail | null> {
  const [paymentCollection, accountCollection] = await Promise.all([payments(), moneyAccounts()]);
  const [doc, accounts] = await Promise.all([paymentCollection.findOne({ ref }), accountCollection.find().toArray()]);
  if (!doc) return null;
  const names = new Map(accounts.map((account) => [account.ref, account.name]));
  return {
    ...toPaymentView(doc, names),
    toAccountName: doc.toAccountRef ? (names.get(doc.toAccountRef) ?? doc.toAccountRef) : null,
    audit: recordAudit(doc, paymentSource(doc)),
  };
}

function paymentSource(doc: PaymentDocument): string {
  if (doc.invoiceRef) return `Collection on invoice ${doc.invoiceRef}`;
  if (doc.billRef) return `Payment on bill ${doc.billRef}`;
  if (doc.reconciliationRef) return `Adjustment for count ${doc.reconciliationRef}`;
  if (doc.kind === "transfer") return "Transfer between accounts";
  return doc.nature ? `Money ${doc.direction} entry` : "Entered in Finance";
}
