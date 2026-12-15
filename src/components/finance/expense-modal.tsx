"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createBillAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { categoryFor, expenseSection } from "@/lib/expenses";
import { NO_PAPERS, billInputProblem, expenseCategoryLabel, papersProblem } from "@/lib/finance";
import { monthLabel } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { parseAmount } from "@/lib/quotations";
import { DuplicateNotice } from "./duplicate-notice";
import { useExpensePlace } from "./expense-place";
import { useFee } from "./fee-fields";
import { usePcv } from "./pcv-field";
import { ScanBox, scanAmount, useAttachScan, type Scan } from "./scan-fill";
import type { DuplicateMatch, ExpenseSection, FeeRule, MoneyAccountSummary } from "@/types";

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
 * all read the one record.
 */
export function ExpenseModal({
  section: startSection,
  accounts,
  feeRules,
  today,
  startDate,
  userName,
  onClose,
}: {
  section: ExpenseSection;
  /** Active accounts. */
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  today: string;
  startDate: string;
  userName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(startDate);
  const [due, setDue] = useState(startDate);
  const [reference, setReference] = useState("");
  const [remarks, setRemarks] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [checkNo, setCheckNo] = useState("");
  const [checkDate, setCheckDate] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const attachScan = useAttachScan();
  const [pending, startTransition] = useTransition();

  const place = useExpensePlace({ auto: startSection, category: null, payee });
  const accountRef = chosen ?? usualAccount(accounts, place.section);
  const account = accounts.find((entry) => entry.ref === accountRef);
  const paying = accountRef !== UNPAID;
  const amountCents = parseAmount(amount) || 0;
  const category = categoryFor(place.section, place.line);
  const pcv = usePcv(account, paying);
  const fee = useFee(feeRules, amountCents, "out");
  // A voucher covers the cash box; only the others are charged a fee.
  const feeCharged = account?.type === "cash" ? null : fee.fee;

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

  const save = (confirmedDuplicates: string[] = []) => {
    const byCheck = account?.type === "bank";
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
      (place.line ? null : "Say what the expense is: pick a statement line or type one.") ??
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
      const attached = await attachScan(result.ref, scan?.file);
      toast({
        tone: "success",
        title: `Expense ${result.ref} added`,
        description:
          `${formatMoney(amountCents)} for ${place.line}, under ${expenseSection(place.section).label} in ${monthLabel(date.slice(0, 7))}.` +
          (paying ? ` Paid from ${account?.name}.` : " Waiting on Payables to be paid.") +
          attached,
        key: "finance-expense",
      });
      onClose();
      // Shown where it landed, which may be another section or month than the one open.
      router.push(`/finance?tab=expenses&section=${place.section}&month=${date.slice(0, 7)}`, { scroll: false });
    });
  };

  return (
    <Modal
      title="Add expense"
      icon="receipt"
      width={620}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button icon="check" onClick={() => save()} disabled={pending}>
            {pending ? "Saving…" : "Add expense"}
          </Button>
        </>
      }
    >
      <ScanBox scan={scan} expect="out" onScan={fill} />
      {error && <Notice tone="error">{error}</Notice>}
      {duplicates && (
        <DuplicateNotice
          matches={duplicates}
          href={(ref) => `/finance?tab=payables&bill=${encodeURIComponent(ref)}`}
          pending={pending}
          onSaveAnyway={() => save(duplicates.map((match) => match.ref))}
        />
      )}
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        {place.fields}
        <Field label="Amount" required>
          <input style={INPUT} inputMode="decimal" value={amount} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Date" required hint="The month of this date is the month it counts in.">
          <input style={INPUT} type="date" value={date} max={today} onChange={(event) => setDate(event.target.value)} />
        </Field>
        <Field label="Paid from" required>
          <select style={SELECT} value={accountRef} onChange={(event) => setChosen(event.target.value)}>
            {accounts.map((entry) => (
              <option key={entry.ref} value={entry.ref}>
                {entry.name} · {formatMoney(entry.balanceCents)}
              </option>
            ))}
            <option value={UNPAID}>Not paid yet</option>
          </select>
        </Field>
        {!paying && (
          <Field label="Due date" required>
            <input style={INPUT} type="date" value={due} min={date} onChange={(event) => setDue(event.target.value)} />
          </Field>
        )}
        {pcv.field}
        {paying && account?.type === "bank" && (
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
      {paying && account?.type !== "cash" && fee.fields}
      <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>Counts under {expenseCategoryLabel(category)} on the Income Report.</span>
    </Modal>
  );
}
