"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { collectInvoiceAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { amountInput, parseAmount } from "@/lib/quotations";
import { useFee } from "./fee-fields";
import { usePapers } from "./payment-papers-field";
import { usePaymentType } from "./payment-type-field";
import type { FeeRule, InvoiceSummary, MoneyAccountSummary } from "@/types";

/**
 * Money a customer paid on an invoice, in full or in part, into one of the
 * business's accounts. A card's MDR or an e-wallet fee is taken before the
 * money arrives: the invoice is settled by the gross, the account receives
 * the net.
 */
export function CollectModal({
  invoice,
  accounts,
  feeRules,
  today,
  onClose,
}: {
  invoice: InvoiceSummary;
  /** Active accounts. */
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [accountRef, setAccountRef] = useState(accounts[0]?.ref ?? "");
  const [amount, setAmount] = useState(amountInput(invoice.outstandingCents));
  const [paidOn, setPaidOn] = useState(today);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fee = useFee(feeRules, parseAmount(amount) || 0, "in");
  const payType = usePaymentType(accounts.find((account) => account.ref === accountRef));
  const paper = usePapers(today, "in");

  const save = () => {
    const amountCents = parseAmount(amount);
    if (!amountCents) {
      setError("Enter the amount collected.");
      return;
    }
    if (amountCents > invoice.outstandingCents) {
      setError(`That is more than the ${formatMoney(invoice.outstandingCents)} still owed.`);
      return;
    }
    if (payType.problem) {
      setError(payType.problem);
      return;
    }
    if (fee.problem ?? paper.problem) {
      setError(fee.problem ?? paper.problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await collectInvoiceAction(invoice.ref, { accountRef, amountCents, fee: fee.fee, paidOn, paymentType: payType.paymentType, note, papers: paper.papers });
      if (!result.ok) {
        setError(result.error);
        toast({ tone: "error", title: "Collection not recorded", description: result.error, key: "finance-collect" });
        return;
      }
      const left = invoice.outstandingCents - amountCents;
      toast({
        tone: "success",
        title: left === 0 ? `Invoice ${invoice.number} collected in full` : `${formatMoney(amountCents)} collected on invoice ${invoice.number}`,
        description: [
          fee.fee && `${formatMoney(amountCents - fee.fee.cents)} deposited after the ${formatMoney(fee.fee.cents)} fee.`,
          left === 0 ? `Recorded as ${result.ref}.` : `${formatMoney(left)} still owed. Recorded as ${result.ref}.`,
        ]
          .filter(Boolean)
          .join(" "),
        key: "finance-collect",
      });
      router.refresh();
      onClose();
    });
  };

  return (
    <Modal
      title={`Collect from ${invoice.customerName}`}
      icon="wallet"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button icon="check" onClick={save} disabled={pending || !accountRef}>
            {pending ? "Recording…" : "Record collection"}
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {accounts.length === 0 && <Notice tone="warning">Add the account the money went into on the Accounts tab first.</Notice>}
      <div style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>
        Invoice {invoice.number} · {formatMoney(invoice.outstandingCents)} still owed of {formatMoney(invoice.amountCents)}
      </div>
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        <Field label="Paid into" required>
          <select style={SELECT} value={accountRef} onChange={(event) => setAccountRef(event.target.value)}>
            {accounts.map((account) => (
              <option key={account.ref} value={account.ref}>
                {account.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Amount" required hint="Less than the full amount records a part payment.">
          <input style={INPUT} inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} />
        </Field>
        <Field label="Collected on" required>
          <input style={INPUT} type="date" value={paidOn} min={invoice.invoiceDate} max={today} onChange={(event) => setPaidOn(event.target.value)} />
        </Field>
        <Field label="Note" hint="GCash or transfer reference, who paid.">
          <input style={INPUT} value={note} maxLength={200} onChange={(event) => setNote(event.target.value)} />
        </Field>
      </div>
      {paper.fields}
      {payType.field}
      {fee.fields}
    </Modal>
  );
}
