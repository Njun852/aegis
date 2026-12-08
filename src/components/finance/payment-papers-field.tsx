"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { setPaymentPapersAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { NO_PAPERS, papersProblem } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { amountInput, formatQuoteDay } from "@/lib/quotations";
import type { Payment, PaymentPapers } from "@/types";

type PaperPick = "checkNo" | "checkDate" | "orNo" | "orDate" | "form2307Cents" | "form2307Date";

/** A recorded payment's cheque, OR and 2307, as the fields start from. */
export function papersOf(payment: Pick<Payment, PaperPick>): PaymentPapers {
  return {
    checkNo: payment.checkNo ?? "",
    checkDate: payment.checkDate ?? "",
    orNo: payment.orNo ?? "",
    orDate: payment.orDate ?? "",
    form2307: payment.form2307Cents ? amountInput(payment.form2307Cents) : "",
    form2307Date: payment.form2307Date ?? "",
  };
}

/**
 * The cheque, official receipt and BIR 2307 behind a payment: the CHECK #,
 * OR and 2307 columns of the AP and AR sheets. Each is optional; the 2307 is
 * kept for the record and does not change what is owed. `side` decides whose OR
 * it is: the supplier's on a bill payment, the shop's own on a collection.
 */
export function usePapers(
  today: string,
  side: "out" | "in",
  initial: PaymentPapers = NO_PAPERS,
): { papers: PaymentPapers; problem: string | null; fields: ReactNode; chequeFields: ReactNode; taxFields: ReactNode } {
  const [papers, setPapers] = useState<PaymentPapers>(initial);
  const set = (key: keyof PaymentPapers) => (event: { target: { value: string } }) =>
    setPapers((current) => ({ ...current, [key]: event.target.value }));

  const chequeFields = (
    <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
      <Field label="Cheque no." hint={side === "out" ? "Leave empty for cash or a transfer." : "When the customer paid by cheque."}>
        <input style={INPUT} value={papers.checkNo} maxLength={40} placeholder="536555" onChange={set("checkNo")} />
      </Field>
      <Field label="Cheque date" hint="May be post-dated.">
        <input style={INPUT} type="date" value={papers.checkDate} onChange={set("checkDate")} />
      </Field>
      <Field
        label="OR no."
        hint={
          side === "out"
            ? "The supplier's official receipt. Not picked up yet? Leave it empty and add it later on the payment."
            : "The official receipt you issued for it."
        }
      >
        <input style={INPUT} value={papers.orNo} maxLength={40} onChange={set("orNo")} />
      </Field>
      <Field label="OR date">
        <input style={INPUT} type="date" value={papers.orDate} max={today} onChange={set("orDate")} />
      </Field>
    </div>
  );

  const taxFields = (
    <fieldset
      className="flex flex-col gap-2.5"
      style={{ margin: 0, padding: "10px 12px 12px", border: "1px dashed var(--border-default)", borderRadius: 10 }}
    >
      <legend style={{ padding: "0 6px", fontSize: "12px", fontWeight: 700 }}>BIR 2307 · optional</legend>
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        <Field label="Tax withheld">
          <input style={INPUT} inputMode="decimal" value={papers.form2307} maxLength={20} placeholder="0.00" onChange={set("form2307")} />
        </Field>
        <Field label={side === "out" ? "Issued on" : "Received on"}>
          <input style={INPUT} type="date" value={papers.form2307Date} max={today} onChange={set("form2307Date")} />
        </Field>
      </div>
    </fieldset>
  );

  const fields = (
    <>
      {chequeFields}
      {taxFields}
    </>
  );

  return { papers, problem: papersProblem(papers, today), fields, chequeFields, taxFields };
}

/**
 * A bill payment's or collection's cheque and OR as one line, with a way to
 * fill them in later: a supplier's OR usually comes when the cheque is
 * picked up. Read-only on a void payment.
 */
export function PaymentPapersLine({
  payment,
  side,
  today,
}: {
  payment: Pick<Payment, "ref" | "status" | PaperPick>;
  side: "out" | "in";
  today: string;
}) {
  const [editing, setEditing] = useState(false);
  const day = (value?: string) => (value ? ` (${formatQuoteDay(value)})` : "");
  const parts = [
    payment.checkNo && `Cheque ${payment.checkNo}${day(payment.checkDate)}`,
    payment.orNo && `OR ${payment.orNo}${day(payment.orDate)}`,
    payment.form2307Cents && `2307 ${formatMoney(payment.form2307Cents)}${day(payment.form2307Date)}`,
  ].filter(Boolean);
  const awaitingOr = side === "out" && payment.status === "recorded" && Boolean(payment.checkNo) && !payment.orNo;

  if (editing) return <PapersEditor payment={payment} side={side} today={today} onDone={() => setEditing(false)} />;
  return (
    <span className="flex flex-wrap items-center gap-1.5" style={{ fontSize: "11.5px", color: "var(--text-secondary)", marginTop: 2 }}>
      <span>{parts.length ? parts.join(" · ") : "No cheque, OR or 2307"}</span>
      {awaitingOr && <span style={{ color: "var(--status-warning)", fontWeight: 600 }}>· OR not in yet</span>}
      {payment.status === "recorded" && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "var(--text-accent)", cursor: "pointer" }}
        >
          {parts.length ? "Edit" : "Add cheque / OR / 2307"}
        </button>
      )}
    </span>
  );
}

function PapersEditor({
  payment,
  side,
  today,
  onDone,
}: {
  payment: Pick<Payment, "ref" | PaperPick>;
  side: "out" | "in";
  today: string;
  onDone: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const paper = usePapers(today, side, papersOf(payment));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => {
    if (paper.problem) {
      setError(paper.problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await setPaymentPapersAction(payment.ref, paper.papers);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ tone: "success", title: `${payment.ref} updated`, description: "The change is in the record's history.", key: "finance-papers" });
      router.refresh();
      onDone();
    });
  };

  return (
    <div className="flex flex-col gap-2.5" style={{ marginTop: 8, padding: "10px 12px", border: "1px solid var(--border-default)", borderRadius: 10 }}>
      {error && <Notice tone="error">{error}</Notice>}
      {paper.fields}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onDone} disabled={pending}>
          Cancel
        </Button>
        <Button size="sm" icon="check" onClick={save} disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}

/**
 * A payment's 2307 in a sheet cell: the tax withheld and its date, or a
 * button to add it. Opens a small form that changes the 2307 only; the
 * cheque and OR are kept as they are.
 */
export function Form2307Cell({
  payment,
  side,
  today,
}: {
  payment: Pick<Payment, "ref" | "status" | PaperPick>;
  side: "out" | "in";
  today: string;
}) {
  const [open, setOpen] = useState(false);
  const editable = payment.status === "recorded";
  const button = {
    border: "none",
    background: "none",
    padding: 0,
    font: "inherit",
    fontSize: "11px",
    fontWeight: 600,
    color: "#1d4ed8",
    cursor: "pointer",
  } as const;
  return (
    <>
      {payment.form2307Cents ? (
        <span style={{ display: "block" }}>{formatMoney(payment.form2307Cents)}</span>
      ) : (
        !editable && <span>—</span>
      )}
      {payment.form2307Date && (
        <span style={{ display: "block", fontSize: "10.5px", color: "#6b6b6b" }}>
          {side === "out" ? "issued" : "received"} {formatQuoteDay(payment.form2307Date)}
        </span>
      )}
      {editable && (
        <button
          type="button"
          style={button}
          onClick={(event) => {
            event.stopPropagation();
            setOpen(true);
          }}
        >
          {payment.form2307Cents ? "Edit" : "+ Add 2307"}
        </button>
      )}
      {open && <Form2307Modal payment={payment} side={side} today={today} onClose={() => setOpen(false)} />}
    </>
  );
}

function Form2307Modal({
  payment,
  side,
  today,
  onClose,
}: {
  payment: Pick<Payment, "ref" | PaperPick>;
  side: "out" | "in";
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const paper = usePapers(today, side, papersOf(payment));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => {
    if (paper.problem) {
      setError(paper.problem);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await setPaymentPapersAction(payment.ref, paper.papers);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ tone: "success", title: `2307 saved on ${payment.ref}`, description: "The change is in the record's history.", key: "finance-2307" });
      router.refresh();
      onClose();
    });
  };

  // Out of the table cell it is opened from, so the cell's alignment does not reach it;
  // React still bubbles its clicks to the row, which would open the record, so they stop here.
  return createPortal(
    <div onClick={(event) => event.stopPropagation()} style={{ display: "contents" }}>
      <Modal
        title={`BIR 2307 for ${payment.ref}`}
        icon="paperclip"
        width={520}
        onClose={onClose}
        footer={
          <>
            <Button variant="ghost" onClick={onClose} disabled={pending}>
              Cancel
            </Button>
            <Button icon="check" onClick={save} disabled={pending}>
              {pending ? "Saving…" : "Save 2307"}
            </Button>
          </>
        }
      >
        {error && <Notice tone="error">{error}</Notice>}
        {paper.taxFields}
      </Modal>
    </div>,
    document.body,
  );
}
