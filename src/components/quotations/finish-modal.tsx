"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { finishJobOrderAction } from "@/app/actions/job-finish";
import { DuplicateNotice } from "@/components/finance/duplicate-notice";
import { useFee } from "@/components/finance/fee-fields";
import { usePaymentType } from "@/components/finance/payment-type-field";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { parseDrNos } from "@/lib/costing";
import { addDaysToKey } from "@/lib/finance-periods";
import { defaultPayAccount } from "@/lib/job-orders";
import { formatPeso } from "@/lib/quotations";
import type { DuplicateMatch, FeeRule, JobOrder, JobPayAccount } from "@/types";

/**
 * Finishes a job order: its DR No., which can be changed here, and how it was
 * paid, as Money In asks it, or that it was charged. Saving records the
 * approved total as a sale in Finance, in the Daily Sales account unless
 * another is picked; a charged one waits in Receivables.
 */
export function FinishModal({
  jobOrder,
  accounts,
  feeRules,
  today,
  costingEnabled,
  onClose,
}: {
  jobOrder: JobOrder;
  /** Accounts in use, to be paid into. */
  accounts: JobPayAccount[];
  feeRules: FeeRule[];
  today: string;
  /** Finishing then puts the parts used in Costing. */
  costingEnabled: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [drNo, setDrNo] = useState(jobOrder.drNos.join(", "));
  const [accountRef, setAccountRef] = useState(defaultPayAccount(accounts)?.ref ?? "");
  const [saleDate, setSaleDate] = useState(today);
  const [charged, setCharged] = useState(false);
  const [dueDate, setDueDate] = useState(addDaysToKey(today, 30));
  const [remarks, setRemarks] = useState("");
  const [duplicates, setDuplicates] = useState<DuplicateMatch[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const account = accounts.find((entry) => entry.ref === accountRef);
  const amountCents = jobOrder.approvedTotalCents;
  const payType = usePaymentType(account);
  const fee = useFee(feeRules, amountCents, "in");

  const save = (confirmedDuplicates: string[] = [], drConfirmed = false) => {
    const problem =
      (parseDrNos(drNo).length === 0 ? "Enter the DR No." : null) ??
      (!saleDate || saleDate > today ? "Choose the day of the sale, today or earlier." : null) ??
      (charged
        ? !dueDate || dueDate < saleDate
          ? "Choose a due date on or after the sale."
          : null
        : ((!accountRef ? "Choose the account it was paid into." : null) ?? payType.problem ?? fee.problem));
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await finishJobOrderAction(
        jobOrder.ref,
        {
          drNo,
          saleDate,
          paid: charged ? null : { accountRef, fee: fee.fee, paymentType: payType.paymentType },
          dueDate,
          remarks,
          confirmedDuplicates,
        },
        drConfirmed,
      );
      if (!result.ok) {
        if (result.takenBy) {
          if (window.confirm(`${result.error} Put it on ${jobOrder.ref} too?`)) save(confirmedDuplicates, true);
          return;
        }
        setDuplicates(result.duplicates ?? null);
        setError(result.duplicates ? null : result.error);
        return;
      }
      toast({
        tone: "success",
        title: `${jobOrder.ref} finished`,
        description: `${formatPeso(result.amountCents)} recorded as a sale, ${result.accountName ? `paid into ${result.accountName}` : "on A/R, owed in Receivables"} (${result.invoiceRef}, No. ${result.number}).${result.serviceNote ? ` ${result.serviceNote}` : ""}${result.bookingNote ? ` ${result.bookingNote}` : ""}`,
        key: "job-finish",
        durationMs: 9000,
      });
      router.refresh();
      onClose();
    });
  };

  // What finishing cannot put in Costing, said while it can still be put right.
  const parts = jobOrder.lines.filter((line) => line.section === "parts" && line.purchases.length === 0 && line.boughtCostCents === null);
  const onShelf = parts.filter((line) => line.stockState === "waiting").map((line) => line.description);
  const noCost = parts.filter((line) => line.stockState === "none" && line.quotedCostCents === null).map((line) => line.description);

  const figures = [
    { label: "Sale", value: formatPeso(amountCents) },
    { label: "Cost", value: formatPeso(jobOrder.actualCostCents) },
    { label: "Profit", value: formatPeso(amountCents - jobOrder.actualCostCents) },
  ];

  return (
    <Modal
      title={`Finish ${jobOrder.ref}`}
      icon="check-circle-2"
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Close
          </Button>
          <Button icon="check" onClick={() => save()} disabled={pending || (!charged && accounts.length === 0)}>
            {pending ? "Finishing…" : "Finish job order"}
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {duplicates && (
        <DuplicateNotice
          matches={duplicates}
          href={(ref) => `/finance?tab=receivables&invoice=${encodeURIComponent(ref)}`}
          pending={pending}
          onSaveAnyway={() => save(duplicates.map((match) => match.ref), true)}
        />
      )}
      {!charged && accounts.length === 0 && <Notice tone="warning">Add the account it is paid into in Finance, on the Accounts tab, first.</Notice>}
      <div className="grid grid-cols-3 gap-2" style={{ fontVariantNumeric: "tabular-nums" }}>
        {figures.map((figure) => (
          <span key={figure.label} className="flex flex-col">
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{figure.label}</span>
            <span style={{ fontSize: "15px", fontWeight: 700 }}>{figure.value}</span>
          </span>
        ))}
      </div>
      <span style={{ fontSize: "11.5px", color: "var(--text-muted)", textWrap: "pretty" }}>
        {costingEnabled
          ? "The sale goes into Finance, and every part used goes into Costing at its cost here."
          : "The sale goes into Finance. The cost is every cost known on this job order; work with no cost counts as all profit."}
      </span>
      {costingEnabled && noCost.length > 0 && (
        <Notice tone="warning">No cost for {noCost.join(", ")}, so it counts as all profit. Add it on {jobOrder.quotationRef} before finishing.</Notice>
      )}
      {costingEnabled && onShelf.length > 0 && (
        <Notice tone="warning">Not taken from stock yet, so not costed: {onShelf.join(", ")}. Take it from stock first.</Notice>
      )}
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        <Field label="DR No." required hint="Change it here if the paper DR says another.">
          <input
            style={INPUT}
            value={drNo}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => {
              setDrNo(event.target.value);
              setDuplicates(null);
            }}
          />
        </Field>
        <Field label="Date" required>
          <input style={INPUT} type="date" value={saleDate} max={today} onChange={(event) => setSaleDate(event.target.value)} />
        </Field>
      </div>
      {/* Cash lands in Daily Sales' Cash column, A/R in its A/R column. */}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Cash or A/R">
        <Button variant={charged ? "secondary" : "primary"} onClick={() => setCharged(false)}>
          Cash
        </Button>
        <Button variant={charged ? "primary" : "secondary"} onClick={() => setCharged(true)}>
          A/R
        </Button>
      </div>
      {charged ? (
        <Field label="Due date" required hint="Owed by the customer in Receivables until it is collected there.">
          <input style={INPUT} type="date" value={dueDate} min={saleDate} onChange={(event) => setDueDate(event.target.value)} />
        </Field>
      ) : (
        <>
          <Field label="Into" required>
            <select style={SELECT} value={accountRef} onChange={(event) => setAccountRef(event.target.value)}>
              {accounts.map((entry) => (
                <option key={entry.ref} value={entry.ref}>
                  {entry.name}
                </option>
              ))}
            </select>
          </Field>
          {payType.field}
          {fee.fields}
        </>
      )}
      <Field label="Remarks" hint="Shown in red on Daily Sales, such as CASH=1655 or FACEBOOK.">
        <input style={INPUT} value={remarks} maxLength={80} onChange={(event) => setRemarks(event.target.value)} />
      </Field>
    </Modal>
  );
}
