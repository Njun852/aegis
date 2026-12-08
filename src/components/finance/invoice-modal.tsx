"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createInvoiceAction, setClientDocTypeAction, updateInvoiceAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { MIN_CORRECTION_REASON, invoiceInputProblem } from "@/lib/finance";
import { addDaysToKey } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { paymentTypeForMethod } from "@/lib/payment-types";
import { amountInput, formatQuoteDay, parseAmount } from "@/lib/quotations";
import {
  bareDocNumber,
  clientKey,
  DOC_TYPE_LABEL,
  docTypeOf,
  nextDocNumber,
  sameName,
  storedDocNumber,
  type ClientDocType,
} from "@/lib/finance-clients";
import { useDocType } from "./doc-type-field";
import { DuplicateNotice } from "./duplicate-notice";
import { useFee } from "./fee-fields";
import { usePaymentType } from "./payment-type-field";
import { ScanBox, scanAmount, useAttachScan, type Scan } from "./scan-fill";
import { locked } from "./locked";
import type { CustomerOption, DuplicateMatch, FeeRule, InvoiceSummary, MoneyAccountSummary, UninvoicedJob } from "@/types";

const TERMS = [
  { label: "On receipt", days: 0 },
  { label: "15 days", days: 15 },
  { label: "30 days", days: 30 },
];

/**
 * Issues an invoice, corrects one (`invoice`), or invoices a completed job
 * order (`job`), or starts one from a customer's page (`company`). An invoice collected in full when it is issued, such as a
 * cash sale, records the collection with it. A correction needs a reason; a
 * new invoice that looks like one on record is held until the person says it
 * is different.
 */
export function InvoiceModal({
  invoice,
  job,
  company = null,
  customers,
  accounts,
  feeRules,
  numbers,
  docTypes,
  today,
  defaultPerson,
  onClose,
  onSaved,
}: {
  invoice: InvoiceSummary | null;
  job: UninvoicedJob | null;
  /** The customer whose page the new invoice was started from. */
  company?: { name: string; ref: string | null } | null;
  customers: CustomerOption[];
  /** Active accounts, to collect into. */
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  /** Every invoice number issued, for the next one in the customer's booklet. */
  numbers: string[];
  /** Each customer's one document (DR, CSI or SI), by client key. */
  docTypes: Record<string, ClientDocType | null>;
  today: string;
  defaultPerson: string;
  onClose: () => void;
  onSaved: (ref: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [customerName, setCustomerName] = useState(invoice?.customerName ?? job?.customerName ?? company?.name ?? "");
  // The number as typed, without its kind; until it is typed, the next one in the booklet is offered.
  const [number, setNumber] = useState(invoice ? bareDocNumber(invoice.number) : "");
  const [numberTouched, setNumberTouched] = useState(Boolean(invoice));
  const [drNumber] = useState(invoice?.drNumber ?? job?.drNumber ?? "");
  const [poNumber, setPoNumber] = useState(invoice?.poNumber ?? job?.poNumber ?? "");
  const [unit, setUnit] = useState(invoice?.unit ?? job?.unit ?? "");
  const [soaDate, setSoaDate] = useState(invoice?.soaDate ?? "");
  const [invoiceDate, setInvoiceDate] = useState(invoice?.invoiceDate ?? today);
  const [dueDate, setDueDate] = useState(invoice?.dueDate ?? "");
  const [amount, setAmount] = useState(invoice ? amountInput(invoice.amountCents) : job ? amountInput(job.approvedTotalCents) : "");
  const [person, setPerson] = useState(defaultPerson);
  const [remarks, setRemarks] = useState("");
  const [followUpOn, setFollowUpOn] = useState("");
  const [collectedNow, setCollectedNow] = useState(false);
  const [collectInto, setCollectInto] = useState(accounts[0]?.ref ?? "");
  const [collectedOn, setCollectedOn] = useState(today);
  const [reason, setReason] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan | null>(null);
  const attachScan = useAttachScan();
  const [pending, startTransition] = useTransition();
  const fee = useFee(feeRules, parseAmount(amount) || 0, "in");
  const payType = usePaymentType(accounts.find((account) => account.ref === collectInto));

  const moneyLocked = Boolean(invoice && invoice.collectedCents > 0);
  const customer = customers.find((entry) => sameName(entry.name, customerName)) ?? null;
  const customerRef =
    job?.customerRef ?? invoice?.customerRef ?? customer?.ref ?? (company && sameName(company.name, customerName) ? company.ref : null);
  const key = clientKey(customerRef, customerName);
  const doc = useDocType({
    known: customerName.trim() ? (docTypes[key] ?? null) : null,
    initial: invoice ? (docTypeOf(invoice.number) ?? "si") : null,
    who: "customer",
  });
  const shownNumber = numberTouched
    ? number
    : doc.type === "dr" && job?.drNumber
      ? job.drNumber
      : doc.type
        ? nextDocNumber(numbers, doc.type)
        : "";
  const typeNumber = (value: string) => {
    setNumber(value);
    setNumberTouched(true);
  };

  /** Puts what a scan read into the fields; anything it did not find is left as it was. */
  const fill = (next: Scan) => {
    const { read } = next;
    setScan(next);
    setDuplicates(null);
    if (read.party) setCustomerName(read.party);
    if (read.reference) {
      typeNumber(bareDocNumber(read.reference));
      const kind = docTypeOf(read.reference);
      if (kind) doc.choose(kind);
    }
    if (read.date) setInvoiceDate(read.date);
    if (read.dueDate) setDueDate(read.dueDate);
    if (read.amountCents !== null) setAmount(scanAmount(read.amountCents));
    if (read.description) setRemarks(read.description);
    if (read.paid) {
      setCollectedNow(true);
      payType.suggest(paymentTypeForMethod(read.paymentMethod));
      if (read.date) setCollectedOn(read.date);
    }
  };

  const save = (confirmedDuplicates: string[] = []) => {
    const amountCents = parseAmount(amount);
    if (!amountCents) {
      setError("Enter the invoice amount, such as 12500 or 12,500.00.");
      return;
    }
    const type = doc.type;
    if (!type) {
      setError("Choose the document this customer gets: DR, CSI or SI.");
      return;
    }
    const due = collectedNow && !dueDate ? invoiceDate : dueDate;
    // A correction keeps how the number was first written; a new one is written as its kind.
    const keepBare = invoice && !docTypeOf(invoice.number);
    const input = {
      customerName,
      customerRef,
      jobOrderRef: job?.ref ?? null,
      number: keepBare ? bareDocNumber(shownNumber) : storedDocNumber(type, shownNumber),
      invoiceDate,
      dueDate: due,
      amountCents,
      responsiblePerson: person,
      remarks,
      nextFollowUpDate: followUpOn || null,
      drNumber: type === "dr" ? bareDocNumber(shownNumber) : drNumber,
      poNumber,
      unit,
      soaDate: soaDate || null,
      collectedInto: !invoice && collectedNow ? { accountRef: collectInto, paidOn: collectedOn, fee: fee.fee, paymentType: payType.paymentType } : null,
      confirmedDuplicates,
    };
    const problem =
      invoiceInputProblem(input, today) ??
      (input.collectedInto ? (payType.problem ?? fee.problem) : null) ??
      (invoice && reason.trim().length < MIN_CORRECTION_REASON ? "Say why this invoice is being corrected." : null);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = invoice
        ? { ...(await updateInvoiceAction(invoice.ref, input, reason)), ref: invoice.ref }
        : await createInvoiceAction(input);
      if (!result.ok) {
        setDuplicates(result.duplicates ?? null);
        setError(result.duplicates ? null : result.error);
        toast({ tone: "error", title: "Invoice not saved", description: result.error, key: "finance-invoice" });
        return;
      }
      setDuplicates(null);
      if (doc.isNew) await setClientDocTypeAction("receivables", key, type);
      const attached = invoice ? "" : await attachScan(result.ref, scan?.file);
      toast({
        tone: "success",
        title: invoice ? `${result.ref} corrected` : `${DOC_TYPE_LABEL[type]} ${bareDocNumber(shownNumber)} issued`,
        description: invoice
          ? "The reason and the old and new values are in its history."
          : (input.collectedInto
              ? `${formatMoney(amountCents)} from ${customerName.trim()}, recorded as collected (${result.ref}).`
              : `${formatMoney(amountCents)} owed by ${customerName.trim()}, due ${formatQuoteDay(due)} (${result.ref}).`) + attached,
        key: "finance-invoice",
      });
      router.refresh();
      onSaved(result.ref);
    });
  };

  return (
    <Modal
      title={invoice ? `Correct invoice ${invoice.number}` : job ? `Invoice ${job.ref}` : company ? `New invoice for ${company.name}` : "New invoice"}
      icon="file-text"
      width={620}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button icon="check" onClick={() => save()} disabled={pending}>
            {pending ? "Saving…" : invoice ? "Save correction" : "Issue invoice"}
          </Button>
        </>
      }
    >
      {!invoice && !job && <ScanBox scan={scan} expect="in" onScan={fill} />}
      {error && <Notice tone="error">{error}</Notice>}
      {duplicates && (
        <DuplicateNotice
          matches={duplicates}
          href={(ref) => `/finance?tab=receivables&invoice=${encodeURIComponent(ref)}`}
          pending={pending}
          onSaveAnyway={() => save(duplicates.map((match) => match.ref))}
        />
      )}
      {job && (
        <Notice tone="info">
          Completed job {job.ref}
          {job.vehicle ? ` (${job.vehicle})` : ""}, approved by the customer at {formatMoney(job.approvedTotalCents)}.
        </Notice>
      )}
      {moneyLocked && <Notice tone="info">Something has been collected on this invoice, so its amount and date are fixed.</Notice>}
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        <Field label="Customer / company" required hint={customer && !job ? "Linked to the CRM customer." : undefined}>
          <input
            style={locked(INPUT, Boolean(job))}
            value={customerName}
            maxLength={120}
            list="finance-customers"
            disabled={Boolean(job)}
            onChange={(event) => setCustomerName(event.target.value)}
          />
          <datalist id="finance-customers">
            {customers.map((entry) => (
              <option key={entry.ref} value={entry.name} />
            ))}
          </datalist>
        </Field>
        <div className="wide:col-span-2">{doc.field}</div>
        <Field
          label={doc.type ? `${DOC_TYPE_LABEL[doc.type]} no.` : "Document no."}
          required
          hint={invoice ? undefined : doc.type ? "The next number in that booklet. Change it to match the printed one." : "Pick the document first."}
        >
          <input style={INPUT} value={shownNumber} maxLength={40} onChange={(event) => typeNumber(event.target.value)} />
        </Field>
        <Field label="Amount" required>
          <input style={locked(INPUT, moneyLocked)} inputMode="decimal" value={amount} disabled={moneyLocked} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Invoice date" required hint="The month of this date is the month the sale belongs to.">
          <input
            style={locked(INPUT, moneyLocked)}
            type="date"
            value={invoiceDate}
            max={today}
            disabled={moneyLocked}
            onChange={(event) => {
              setInvoiceDate(event.target.value);
              setCollectedOn(event.target.value);
            }}
          />
        </Field>
        <Field label="Customer PO no.">
          <input style={INPUT} value={poNumber} maxLength={40} onChange={(event) => setPoNumber(event.target.value)} />
        </Field>
        <Field label="Asset / unit" hint="Make and model / plate.">
          <input style={INPUT} value={unit} maxLength={120} placeholder="TOYOTA HILUX / LHB-907" onChange={(event) => setUnit(event.target.value)} />
        </Field>
        <Field label="SOA date" hint="When the statement of account went to the customer.">
          <input style={INPUT} type="date" value={soaDate} max={today} onChange={(event) => setSoaDate(event.target.value)} />
        </Field>
        <Field label="Due date" required className="wide:col-span-2">
          <div className="flex flex-wrap items-center gap-2">
            <input style={{ ...INPUT, maxWidth: 200 }} type="date" value={dueDate} min={invoiceDate} onChange={(event) => setDueDate(event.target.value)} />
            {TERMS.map((term) => (
              <Button key={term.label} size="sm" variant="ghost" onClick={() => setDueDate(addDaysToKey(invoiceDate, term.days))}>
                {term.label}
              </Button>
            ))}
          </div>
        </Field>
      </div>
      {!invoice && (
        <>
          <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
            <Field label="Responsible person" hint="Who collects it.">
              <input style={INPUT} value={person} maxLength={80} onChange={(event) => setPerson(event.target.value)} />
            </Field>
            <Field label="Next follow-up">
              <input style={INPUT} type="date" value={followUpOn} min={today} onChange={(event) => setFollowUpOn(event.target.value)} />
            </Field>
          </div>
          <Field label="Remarks">
            <textarea rows={2} maxLength={1000} style={{ ...INPUT, resize: "vertical" }} value={remarks} onChange={(event) => setRemarks(event.target.value)} />
          </Field>
          <div className="flex flex-col gap-3" style={{ padding: "10px 12px", border: "1px solid var(--border-default)", borderRadius: 12 }}>
            <label className="flex items-center gap-2" style={{ fontSize: "12.5px", fontWeight: 600 }}>
              <input type="checkbox" checked={collectedNow} disabled={accounts.length === 0} onChange={(event) => setCollectedNow(event.target.checked)} />
              Collected in full (cash sale)
              {accounts.length === 0 && <span style={{ fontWeight: 400, color: "var(--text-muted)" }}> (add an account first)</span>}
            </label>
            {collectedNow && (
              <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
                <Field label="Paid into" required>
                  <select style={SELECT} value={collectInto} onChange={(event) => setCollectInto(event.target.value)}>
                    {accounts.map((account) => (
                      <option key={account.ref} value={account.ref}>
                        {account.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="Collected on" required>
                  <input style={INPUT} type="date" value={collectedOn} min={invoiceDate} max={today} onChange={(event) => setCollectedOn(event.target.value)} />
                </Field>
              </div>
            )}
            {collectedNow && payType.field}
            {collectedNow && fee.fields}
          </div>
        </>
      )}
      {invoice && (
        <Field label="Reason for the correction" required hint="Kept in the invoice's history with the old and new values.">
          <input style={INPUT} value={reason} maxLength={300} placeholder="Wrong amount typed; printed invoice says 12,500" onChange={(event) => setReason(event.target.value)} />
        </Field>
      )}
    </Modal>
  );
}
