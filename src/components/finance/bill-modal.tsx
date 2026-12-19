"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createBillAction, setClientDocTypeAction, updateBillAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { EXPENSE_CATEGORIES, MIN_CORRECTION_REASON, billInputProblem, termsDays } from "@/lib/finance";
import { addDaysToKey } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { amountInput, formatQuoteDay, parseAmount } from "@/lib/quotations";
import { bareDocNumber, clientKey, DOC_TYPE_LABEL, docTypeOf, sameName, type ClientDocType } from "@/lib/finance-clients";
import { useDocType } from "./doc-type-field";
import { defaultSection } from "@/lib/expenses";
import { DuplicateNotice } from "./duplicate-notice";
import { useExpensePlace } from "./expense-place";
import { useFee } from "./fee-fields";
import { usePcv } from "./pcv-field";
import { ScanBox, scanAmount, useAttachScan, type Scan } from "./scan-fill";
import { locked } from "./locked";
import type { BillSummary, DuplicateMatch, ExpenseCategory, FeeRule, MoneyAccountSummary, PayeeOption, UnbilledReceipt } from "@/types";

/**
 * Enters a bill, corrects one (`bill`), or makes one from a supplier receipt
 * (`receipt`), or starts one from a supplier's page (`company`). A bill already paid in full when it is entered, such as a cash
 * purchase, records the payment with it. A correction needs a reason; a new
 * bill that looks like one on record is held until the person says it is
 * different.
 */
export function BillModal({
  bill,
  receipt,
  company = null,
  payees,
  accounts,
  feeRules,
  docTypes,
  today,
  defaultPerson,
  onClose,
  onSaved,
}: {
  bill: BillSummary | null;
  receipt: UnbilledReceipt | null;
  /** The supplier whose page the new bill was started from. */
  company?: { name: string; ref: string | null } | null;
  payees: PayeeOption[];
  /** Active accounts, to pay from. */
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  /** Each supplier's one document (DR, CSI or SI), by client key; null where never set. */
  docTypes: Record<string, ClientDocType | null>;
  today: string;
  defaultPerson: string;
  onClose: () => void;
  onSaved: (ref: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [payee, setPayee] = useState(bill?.payee ?? receipt?.supplierName ?? company?.name ?? "");
  // The number without its kind; the kind is the supplier's one document.
  const [reference, setReference] = useState(bareDocNumber(bill?.reference ?? receipt?.receiptNo ?? ""));
  const firstReference = bill?.reference ?? receipt?.receiptNo ?? "";
  const [poNumber, setPoNumber] = useState(bill?.poNumber ?? receipt?.poNumber ?? "");
  const [category, setCategory] = useState<ExpenseCategory>(bill?.category ?? "parts");
  const [billDate, setBillDate] = useState(bill?.billDate ?? receipt?.receivedDate ?? today);
  const [dueDate, setDueDate] = useState(() => {
    if (bill) return bill.dueDate;
    if (receipt) return receipt.suggestedDueDate ?? "";
    const credit = company ? termsDays(payees.find((entry) => sameName(entry.name, company.name))?.terms ?? "") : null;
    return credit !== null ? addDaysToKey(today, credit) : "";
  });
  const [dueTouched, setDueTouched] = useState(Boolean(bill || receipt?.suggestedDueDate));
  const [amount, setAmount] = useState(bill ? amountInput(bill.amountCents) : receipt ? amountInput(receipt.totalCents) : "");
  const [person, setPerson] = useState(bill?.responsiblePerson ?? defaultPerson);
  const [remarks, setRemarks] = useState(bill?.remarks ?? "");
  const [paidNow, setPaidNow] = useState(false);
  const [paidFrom, setPaidFrom] = useState(accounts[0]?.ref ?? "");
  const [paidOn, setPaidOn] = useState(billDate);
  const [reason, setReason] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const attachScan = useAttachScan();
  const [pending, startTransition] = useTransition();
  const fee = useFee(feeRules, parseAmount(amount) || 0, "out");
  const pcv = usePcv(accounts.find((account) => account.ref === paidFrom), !bill && paidNow);

  const place = useExpensePlace({
    auto: defaultSection({ category, receiptRef: receipt?.ref ?? bill?.receiptRef, cash: pcv.isCash }),
    initial: bill,
    category,
    payee,
  });

  const supplier = payees.find((entry) => sameName(entry.name, payee)) ?? null;
  const supplierRef =
    receipt?.supplierRef ?? bill?.supplierRef ?? supplier?.ref ?? (company && sameName(company.name, payee) ? company.ref : null);
  const key = clientKey(supplierRef, payee);
  const doc = useDocType({
    known: payee.trim() ? (docTypes[key] ?? null) : null,
    initial: docTypeOf(firstReference),
    who: "supplier",
  });
  const terms = receipt?.terms ?? supplier?.terms ?? "";
  const days = termsDays(terms);
  const moneyLocked = Boolean(bill && bill.paidCents > 0);

  // Due date follows the bill date by the supplier's terms until a person sets it.
  const followTerms = (nextDate: string, nextTerms: string) => {
    const credit = termsDays(nextTerms);
    if (!dueTouched && credit !== null && /^\d{4}-\d{2}-\d{2}$/.test(nextDate)) setDueDate(addDaysToKey(nextDate, credit));
  };

  /** Puts what a scan read into the fields; anything it did not find is left as it was. */
  const fill = (next: Scan) => {
    const { read } = next;
    setScan(next);
    setDuplicates(null);
    if (read.party) setPayee(read.party);
    if (read.reference) {
      setReference(bareDocNumber(read.reference));
      const kind = docTypeOf(read.reference);
      if (kind) doc.choose(kind);
    }
    if (read.date) setBillDate(read.date);
    if (read.dueDate) {
      setDueDate(read.dueDate);
      setDueTouched(true);
    } else if (read.date) {
      followTerms(read.date, payees.find((entry) => sameName(entry.name, read.party))?.terms ?? "");
    }
    if (read.amountCents !== null) setAmount(scanAmount(read.amountCents));
    if (read.category) setCategory(read.category);
    if (read.description) setRemarks(read.description);
    if (read.paid) {
      setPaidNow(true);
      if (read.date) setPaidOn(read.date);
    }
  };

  const save = (confirmedDuplicates: string[] = []) => {
    const amountCents = parseAmount(amount);
    if (!amountCents) {
      setError("Enter the bill's amount, such as 4500 or 4,500.00.");
      return;
    }
    const type = doc.type;
    if (!type) {
      setError("Choose the document this supplier gives: DR, CSI or SI.");
      return;
    }
    const bare = bareDocNumber(reference);
    const input = {
      payee,
      supplierRef,
      receiptRef: receipt?.ref ?? null,
      moreReceiptRefs: receipt?.moreRefs ?? [],
      // Written with its kind, as "CSI 1136", so it reads the same anywhere it shows.
      reference: bare ? `${DOC_TYPE_LABEL[type]} ${bare}` : "",
      poNumber,
      billDate,
      dueDate,
      amountCents,
      category,
      section: place.section,
      line: place.line,
      responsiblePerson: person,
      remarks,
      paidFrom: !bill && paidNow ? { accountRef: paidFrom, paidOn, fee: fee.fee, pcvNo: pcv.pcvNo } : null,
      confirmedDuplicates,
    };
    const problem =
      billInputProblem(input, today) ??
      (input.paidFrom ? (pcv.problem ?? fee.problem) : null) ??
      (bill && reason.trim().length < MIN_CORRECTION_REASON ? "Say why this bill is being corrected." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = bill ? { ...(await updateBillAction(bill.ref, input, reason)), ref: bill.ref } : await createBillAction(input);
      if (!result.ok) {
        setDuplicates(result.duplicates ?? null);
        setError(result.duplicates ? null : result.error);
        toast({ tone: "error", title: "Bill not saved", description: result.error, key: "finance-bill" });
        return;
      }
      setDuplicates(null);
      if (doc.isNew) await setClientDocTypeAction("payables", key, type);
      const attached = bill ? "" : await attachScan(result.ref, scan?.file);
      toast({
        tone: "success",
        title: bill ? `${result.ref} corrected` : `Bill ${result.ref} added`,
        description: bill
          ? "The reason and the old and new values are in its history."
          : (input.paidFrom
              ? `${formatMoney(amountCents)} to ${payee.trim()}, recorded as paid.`
              : `${formatMoney(amountCents)} to ${payee.trim()}, due ${formatQuoteDay(dueDate)}.`) + attached,
        key: "finance-bill",
      });
      router.refresh();
      onSaved(result.ref);
    });
  };

  return (
    <Modal
      title={bill ? `Correct ${bill.ref}` : receipt ? (receipt.moreRefs?.length ? `Bill from ${receipt.supplierName}` : `Bill from ${receipt.ref}`) : company ? `New bill for ${company.name}` : "New bill"}
      icon="file-text"
      width={620}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button icon="check" onClick={() => save()} disabled={pending}>
            {pending ? "Saving…" : bill ? "Save correction" : "Add bill"}
          </Button>
        </>
      }
    >
      {!bill && !receipt && <ScanBox scan={scan} expect="out" onScan={fill} />}
      {error && <Notice tone="error">{error}</Notice>}
      {duplicates && (
        <DuplicateNotice
          matches={duplicates}
          href={(ref) => `/finance?tab=payables&bill=${encodeURIComponent(ref)}`}
          pending={pending}
          onSaveAnyway={() => save(duplicates.map((match) => match.ref))}
        />
      )}
      {receipt && (
        <Notice tone="info">
          {receipt.moreRefs?.length
            ? `${receipt.moreRefs.length + 1} purchases on one invoice, from ${formatQuoteDay(receipt.receivedDate)}, ${formatMoney(receipt.totalCents)} in all.`
            : `Goods received on ${formatQuoteDay(receipt.receivedDate)}, ${formatMoney(receipt.totalCents)}.`}{" "}
          {receipt.suggestedDueDate
            ? `Due date set from ${receipt.supplierName}'s terms (${receipt.terms}).`
            : `${receipt.supplierName} has no payment terms AEGIS can read; set the due date from their invoice.`}{" "}
          The costing sheet already counts their cost; this bill is what is owed for them.
        </Notice>
      )}
      {moneyLocked && (
        <Notice tone="info">Something has been paid on this bill, so its amount, date and category are fixed.</Notice>
      )}
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        <Field label="Supplier / payee" required hint={supplierRef && !receipt ? "Linked to the supplier record." : undefined}>
          <input
            style={locked(INPUT, Boolean(receipt))}
            value={payee}
            maxLength={120}
            list="finance-payees"
            disabled={Boolean(receipt)}
            placeholder="Davao Auto Parts, Davao Light, landlord…"
            onChange={(event) => {
              setPayee(event.target.value);
              const match = payees.find((entry) => entry.name.toLowerCase() === event.target.value.trim().toLowerCase());
              if (match) followTerms(billDate, match.terms);
            }}
          />
          <datalist id="finance-payees">
            {payees.map((entry) => (
              <option key={entry.ref} value={entry.name} />
            ))}
          </datalist>
        </Field>
        <div className="wide:col-span-2">{doc.field}</div>
        <Field
          label={doc.type ? `${DOC_TYPE_LABEL[doc.type]} no.` : "Document no."}
          hint={doc.type ? `The number on their ${DOC_TYPE_LABEL[doc.type]}.` : "Pick the document first."}
        >
          <input style={INPUT} value={reference} maxLength={80} placeholder="1136" onChange={(event) => setReference(event.target.value)} />
        </Field>
        <Field label="PO no." hint="The shop's PO it was ordered on.">
          <input style={INPUT} value={poNumber} maxLength={40} placeholder="35680" onChange={(event) => setPoNumber(event.target.value)} />
        </Field>
        <Field label="Category" required>
          <select style={locked(SELECT, moneyLocked)} value={category} disabled={moneyLocked} onChange={(event) => setCategory(event.target.value as ExpenseCategory)}>
            {EXPENSE_CATEGORIES.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </select>
        </Field>
        {place.fields}
        <Field label="Amount" required>
          <input style={locked(INPUT, moneyLocked)} inputMode="decimal" value={amount} disabled={moneyLocked} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Invoice date" required hint="The month of this date is the month the cost belongs to.">
          <input
            style={locked(INPUT, moneyLocked)}
            type="date"
            value={billDate}
            max={today}
            disabled={moneyLocked}
            onChange={(event) => {
              setBillDate(event.target.value);
              followTerms(event.target.value, terms);
              if (!paidNow) setPaidOn(event.target.value);
            }}
          />
        </Field>
        <Field label="Due date" required hint={days !== null && !dueTouched ? `From the terms: ${terms}.` : undefined}>
          <input
            style={INPUT}
            type="date"
            value={dueDate}
            min={billDate}
            onChange={(event) => {
              setDueDate(event.target.value);
              setDueTouched(true);
            }}
          />
        </Field>
        <Field label="Responsible person">
          <input style={INPUT} value={person} maxLength={80} onChange={(event) => setPerson(event.target.value)} />
        </Field>
      </div>
      <Field label="Remarks">
        <textarea rows={2} maxLength={600} style={{ ...INPUT, resize: "vertical" }} value={remarks} onChange={(event) => setRemarks(event.target.value)} />
      </Field>
      {!bill && (
        <div className="flex flex-col gap-3" style={{ padding: "10px 12px", border: "1px solid var(--border-default)", borderRadius: 12 }}>
          <label className="flex items-center gap-2" style={{ fontSize: "12.5px", fontWeight: 600 }}>
            <input
              type="checkbox"
              checked={paidNow}
              disabled={accounts.length === 0}
              onChange={(event) => {
                setPaidNow(event.target.checked);
                if (!dueTouched) setDueDate(billDate);
              }}
            />
            Already paid in full
            {accounts.length === 0 && <span style={{ fontWeight: 400, color: "var(--text-muted)" }}> (add an account first)</span>}
          </label>
          {paidNow && (
            <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
              <Field label="Paid from" required>
                <select style={SELECT} value={paidFrom} onChange={(event) => setPaidFrom(event.target.value)}>
                  {accounts.map((account) => (
                    <option key={account.ref} value={account.ref}>
                      {account.name} · {formatMoney(account.balanceCents)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Paid on" required>
                <input style={INPUT} type="date" value={paidOn} min={billDate} max={today} onChange={(event) => setPaidOn(event.target.value)} />
              </Field>
              {pcv.field}
            </div>
          )}
          {paidNow && fee.fields}
        </div>
      )}
      {bill && (
        <Field label="Reason for the correction" required hint="Kept in the bill's history with the old and new values.">
          <input style={INPUT} value={reason} maxLength={300} placeholder="Due date was misread from the supplier invoice" onChange={(event) => setReason(event.target.value)} />
        </Field>
      )}
    </Modal>
  );
}
