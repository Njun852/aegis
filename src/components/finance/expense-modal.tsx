"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { createBillAction, updateExpenseAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { categoryFor, editedCategory, expenseSection } from "@/lib/expenses";
import { MIN_CORRECTION_REASON, NO_PAPERS, billInputProblem, expenseCategoryLabel, papersProblem } from "@/lib/finance";
import { monthLabel } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { amountInput, parseAmount } from "@/lib/quotations";
import { DuplicateNotice } from "./duplicate-notice";
import { useExpensePlace } from "./expense-place";
import { useFee } from "./fee-fields";
import { locked } from "./locked";
import { usePcv } from "./pcv-field";
import { useProofs } from "./proof-field";
import { ScanBox, scanAmount, useAttachScan, type Scan } from "./scan-fill";
import type { BillSummary, DuplicateMatch, ExpenseSection, FeeRule, MoneyAccountSummary } from "@/types";

/** "Paid from" when nothing has been paid yet: the expense waits on Payables. */
const UNPAID = "";

/** The account a section is usually paid from: the cash box, a bank for a check, else the first. */
function usualAccount(accounts: MoneyAccountSummary[], section: ExpenseSection): string {
  const cash = accounts.find((entry) => entry.type === "cash" && /petty/i.test(entry.name)) ?? accounts.find((entry) => entry.type === "cash");
  const bank = accounts.find((entry) => entry.type === "bank");
  const pick = section === "petty-cash" ? cash : section === "check" || section === "owner" || section === "taxes" ? bank : undefined;
  return (pick ?? accounts[0])?.ref ?? UNPAID;
}

/**
 * One expense, entered from the Expenses tab as a line of the statement: what
 * it is, how much, when, and what paid it. It is saved as a bill, paid on the
 * spot or left on Payables, so Income, the statement and the petty cash sheet
 * all read the one record. Its proof, photos or PDFs, is attached as it is
 * saved.
 *
 * With `expense` it edits one instead. When one payment settled it in full,
 * the amount, date, account and voucher are here too and the payment changes
 * with them; that takes `canMoveMoney`. The reason and the old and new values
 * go into its history.
 */
export function ExpenseModal({
  section: startSection,
  expense = null,
  canMoveMoney = true,
  accounts,
  feeRules,
  today,
  startDate,
  userName,
  onClose,
}: {
  section: ExpenseSection;
  /** The one being edited. */
  expense?: BillSummary | null;
  /** Whether the amount, date and account of one already paid can change. */
  canMoveMoney?: boolean;
  /** Active accounts, and the one that paid the expense being edited. */
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  today: string;
  startDate: string;
  userName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const toast = useToast();
  // What was paid on the one being edited: `paid` when one payment covers it all, and so follows the edit.
  const payments = expense?.payments.filter((payment) => payment.status === "recorded") ?? [];
  const paid = expense && payments.length === 1 && payments[0].amountCents === expense.amountCents ? payments[0] : null;
  const moneyLocked = payments.length > 0 && !canMoveMoney;
  // Snacks with nobody named was saved under its line; the field shows only a name.
  const [payee, setPayee] = useState(expense && expense.payee !== expense.line ? expense.payee : "");
  const [amount, setAmount] = useState(expense ? amountInput(expense.amountCents) : "");
  const [date, setDate] = useState(startDate);
  const [due, setDue] = useState(expense?.dueDate ?? startDate);
  // Only when it was not the expense's own day; otherwise it follows the date.
  const [paidOn, setPaidOn] = useState(paid && paid.paidOn !== expense?.billDate ? paid.paidOn : null);
  const [reference, setReference] = useState(expense && !(paid?.pcvNo && paid.pcvNo === expense.reference) ? expense.reference : "");
  const [remarks, setRemarks] = useState(expense?.remarks ?? "");
  const [chosen, setChosen] = useState<string | null>(paid?.accountRef ?? null);
  const [checkNo, setCheckNo] = useState(paid?.checkNo ?? "");
  const [checkDate, setCheckDate] = useState(paid?.checkDate ?? "");
  const [reason, setReason] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const attachScan = useAttachScan();
  const proofs = useProofs();
  const [pending, startTransition] = useTransition();

  const place = useExpensePlace({ auto: startSection, initial: expense, category: expense?.category ?? null, payee: payee || (expense?.payee ?? "") });
  const accountRef = chosen ?? usualAccount(accounts, place.section);
  const account = accounts.find((entry) => entry.ref === accountRef);
  const paying = expense ? paid !== null : accountRef !== UNPAID;
  const amountCents = parseAmount(amount) || 0;
  const category = expense ? editedCategory(expense, place.section, place.line) : categoryFor(place.section, place.line);
  const wasCash = paid !== null && accounts.find((entry) => entry.ref === paid.accountRef)?.type === "cash";
  const pcv = usePcv(account, paying, wasCash ? (paid.pcvNo ?? "") : undefined);
  // Petty cash paid before vouchers were kept has none to give.
  const pcvProblem = wasCash && !paid.pcvNo && !pcv.pcvNo && paid.accountRef === accountRef ? null : pcv.problem;
  const fee = useFee(feeRules, amountCents, "out", paid?.fee ?? null);
  // A voucher covers the cash box; only the others are charged a fee.
  const feeCharged = account?.type === "cash" ? null : fee.fee;
  const byCheck = paying && (account?.type === "bank" || (account?.type !== "cash" && Boolean(paid?.checkNo)));

  const fill = (next: Scan) => {
    const { read } = next;
    setScan(next);
    setDuplicates(null);
    if (read.party) setPayee(read.party);
    if (read.reference) setReference(read.reference);
    if (read.date) setDate(read.date);
    if (read.amountCents !== null) setAmount(scanAmount(read.amountCents));
    if (read.description) setRemarks(read.description);
  };

  const saveEdit = (record: BillSummary) => {
    const owed = record.outstandingCents > 0;
    // Its due date matters only while it is owed; paid, it stays on or after the date.
    const dueDate = owed ? due : record.dueDate === record.billDate || record.dueDate < date ? date : record.dueDate;
    const input = {
      payee: payee.trim() || place.line || record.payee,
      reference,
      billDate: date,
      dueDate,
      amountCents,
      section: place.section,
      line: place.line,
      remarks,
      payment: paid && {
        accountRef,
        paidOn: paidOn ?? date,
        fee: feeCharged,
        pcvNo: pcv.pcvNo,
        checkNo: byCheck ? checkNo : "",
        checkDate: byCheck ? checkDate : "",
      },
    };
    const problem =
      billInputProblem({ ...input, category }, today) ??
      (paid ? (pcvProblem ?? papersProblem({ ...NO_PAPERS, checkNo: input.payment!.checkNo, checkDate: input.payment!.checkDate }, today) ?? (feeCharged ? fee.problem : null)) : null) ??
      (reason.trim().length < MIN_CORRECTION_REASON ? "Say why this expense is being changed." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await updateExpenseAction(record.ref, input, reason);
      if (!result.ok) {
        setError(result.error);
        toast({ tone: "error", title: "Expense not changed", description: result.error, key: "finance-expense" });
        return;
      }
      toast({ tone: "success", title: `Expense ${record.ref} changed`, description: "The reason and the old and new values are in its history.", key: "finance-expense" });
      onClose();
      router.refresh();
    });
  };

  const save = (confirmedDuplicates: string[] = []) => {
    if (expense) return saveEdit(expense);
    const papers = { ...NO_PAPERS, checkNo: byCheck ? checkNo : "", checkDate: byCheck ? checkDate : "" };
    const input = {
      // Snacks or a fare has nobody to name: it goes by its line.
      payee: payee.trim() || place.line,
      supplierRef: null,
      receiptRef: null,
      reference,
      billDate: date,
      dueDate: paying ? date : due,
      amountCents,
      category,
      section: place.section,
      line: place.line,
      responsiblePerson: userName,
      remarks,
      paidFrom: paying ? { accountRef, paidOn: date, fee: feeCharged, pcvNo: pcv.pcvNo, papers } : null,
      confirmedDuplicates,
    };
    const problem =
      (place.line ? null : "Say what the expense is, such as Salaries & wages.") ??
      billInputProblem(input, today) ??
      (paying ? (pcv.problem ?? papersProblem(papers, today) ?? (feeCharged ? fee.problem : null)) : null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await createBillAction(input);
      if (!result.ok) {
        setDuplicates(result.duplicates ?? null);
        setError(result.duplicates ? null : result.error);
        toast({ tone: "error", title: "Expense not saved", description: result.error, key: "finance-expense" });
        return;
      }
      const attached = (await attachScan(result.ref, scan?.file)) + (await proofs.attachProofs(result.ref, scan?.file));
      toast({
        tone: "success",
        title: `Expense ${result.ref} added`,
        description:
          `${formatMoney(amountCents)} for ${place.line}, under ${expenseSection(place.section).heading} in ${monthLabel(date.slice(0, 7))}.` +
          (paying ? ` Paid from ${account?.name}.` : " Waiting on Payables to be paid.") +
          attached,
        key: "finance-expense",
      });
      onClose();
      // Shown where it landed, which may be another section or month than the one open. Days picked that include it stay picked.
      const [from, to] = [params.get("from"), params.get("to")];
      const days = from && to && from <= date && date <= to ? `from=${from}&to=${to}` : `month=${date.slice(0, 7)}`;
      router.push(`/finance?tab=expenses&section=${place.section}&${days}`, { scroll: false });
    });
  };

  return (
    <Modal
      title={expense ? `Edit ${expense.ref}` : "Add expense"}
      icon="receipt"
      width={620}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button icon="check" onClick={() => save()} disabled={pending || proofs.busy}>
            {pending ? "Saving…" : expense ? "Save changes" : "Add expense"}
          </Button>
        </>
      }
    >
      {!expense && <ScanBox scan={scan} expect="out" onScan={fill} />}
      {error && <Notice tone="error">{error}</Notice>}
      {moneyLocked && (
        <Notice tone="info">This is already paid, so only an owner, accounting or an administrator can change its amount, date or account.</Notice>
      )}
      {!moneyLocked && payments.length > 0 && !paid && (
        <Notice tone="info">
          {formatMoney(expense?.paidCents ?? 0)} was paid on this in part. Those payments stay as they are; the amount cannot go below them, nor the date after them.
        </Notice>
      )}
      {duplicates && (
        <DuplicateNotice
          matches={duplicates}
          href={(ref) => `/finance?tab=expenses&entry=${encodeURIComponent(ref)}`}
          pending={pending}
          onSaveAnyway={() => save(duplicates.map((match) => match.ref))}
        />
      )}
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        {place.fields}
        <Field label="Amount" required>
          <input style={locked(INPUT, moneyLocked)} disabled={moneyLocked} inputMode="decimal" value={amount} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Date" required hint="The month of this date is the month it counts in.">
          <input style={locked(INPUT, moneyLocked)} disabled={moneyLocked} type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
        </Field>
        {(!expense || paid) && (
          <Field label="Paid from" required>
            <select style={locked(SELECT, moneyLocked)} disabled={moneyLocked} value={accountRef} onChange={(event) => setChosen(event.target.value)}>
              {accounts.map((entry) => (
                <option key={entry.ref} value={entry.ref}>
                  {entry.name} · {formatMoney(entry.balanceCents)}
                </option>
              ))}
              {!expense && <option value={UNPAID}>Not paid yet</option>}
            </select>
          </Field>
        )}
        {paidOn !== null && (
          <Field label="Paid on" required>
            <input style={locked(INPUT, moneyLocked)} disabled={moneyLocked} type="date" value={paidOn} min={date} max={today} onChange={(event) => setPaidOn(event.target.value)} />
          </Field>
        )}
        {(expense ? expense.outstandingCents > 0 : !paying) && (
          <Field label="Due date" required>
            <input style={INPUT} type="date" value={due} min={date} onChange={(event) => setDue(event.target.value)} />
          </Field>
        )}
        {pcv.field}
        {byCheck && (
          <>
            <Field label="Check no." optional>
              <input style={INPUT} value={checkNo} maxLength={40} placeholder="536555" onChange={(event) => setCheckNo(event.target.value)} />
            </Field>
            <Field label="Check date" optional>
              <input style={INPUT} type="date" value={checkDate} onChange={(event) => setCheckDate(event.target.value)} />
            </Field>
          </>
        )}
        <Field label="Paid to" optional hint="The person, shop or bank.">
          <input style={INPUT} value={payee} maxLength={120} onChange={(event) => setPayee(event.target.value)} />
        </Field>
        <Field label="Receipt / reference no." optional>
          <input style={INPUT} value={reference} maxLength={80} onChange={(event) => setReference(event.target.value)} />
        </Field>
      </div>
      <Field label="Particulars" optional>
        <textarea rows={2} maxLength={600} style={{ ...INPUT, resize: "vertical" }} value={remarks} onChange={(event) => setRemarks(event.target.value)} />
      </Field>
      {paying && account?.type !== "cash" && !moneyLocked && fee.fields}
      {expense ? (
        <Field label="Reason for the change" required hint="Kept in the expense's history with the old and new values.">
          <input style={INPUT} value={reason} maxLength={300} placeholder="Wrong amount typed from the voucher" onChange={(event) => setReason(event.target.value)} />
        </Field>
      ) : (
        proofs.field
      )}
      <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>Counts under {expenseCategoryLabel(category)} on the Income Report.</span>
    </Modal>
  );
}
