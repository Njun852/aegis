"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { setPaymentPapersAction } from "@/app/actions/finance";
import { Field, INPUT, Notice } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { NO_PAPERS, papersProblem } from "@/lib/finance";
import { formatQuoteDay } from "@/lib/quotations";
import type { Payment, PaymentPapers } from "@/types";

/** A recorded payment's cheque and OR, as the fields start from. */
export function papersOf(payment: Pick<Payment, "checkNo" | "checkDate" | "orNo" | "orDate">): PaymentPapers {
  return {
    checkNo: payment.checkNo ?? "",
    checkDate: payment.checkDate ?? "",
    orNo: payment.orNo ?? "",
    orDate: payment.orDate ?? "",
  };
}

/**
 * The cheque and official receipt behind a payment: the CHECK # and OR
 * columns of the AP and AR sheets. Each is optional. `side` decides whose OR
 * it is: the supplier's on a bill payment, the shop's own on a collection.
 */
export function usePapers(
  today: string,
  side: "out" | "in",
  initial: PaymentPapers = NO_PAPERS,
): { papers: PaymentPapers; problem: string | null; fields: ReactNode } {
  const [papers, setPapers] = useState<PaymentPapers>(initial);
  const set = (key: keyof PaymentPapers) => (event: { target: { value: string } }) =>
    setPapers((current) => ({ ...current, [key]: event.target.value }));

  const fields = (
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

  return { papers, problem: papersProblem(papers, today), fields };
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
  payment: Pick<Payment, "ref" | "status" | "checkNo" | "checkDate" | "orNo" | "orDate">;
  side: "out" | "in";
  today: string;
}) {
  const [editing, setEditing] = useState(false);
  const day = (value?: string) => (value ? ` (${formatQuoteDay(value)})` : "");
  const parts = [
    payment.checkNo && `Cheque ${payment.checkNo}${day(payment.checkDate)}`,
    payment.orNo && `OR ${payment.orNo}${day(payment.orDate)}`,
  ].filter(Boolean);
  const awaitingOr = side === "out" && payment.status === "recorded" && Boolean(payment.checkNo) && !payment.orNo;

  if (editing) return <PapersEditor payment={payment} side={side} today={today} onDone={() => setEditing(false)} />;
  return (
    <span className="flex flex-wrap items-center gap-1.5" style={{ fontSize: "11.5px", color: "var(--text-secondary)", marginTop: 2 }}>
      <span>{parts.length ? parts.join(" · ") : "No cheque or OR"}</span>
      {awaitingOr && <span style={{ color: "var(--status-warning)", fontWeight: 600 }}>· OR not in yet</span>}
      {payment.status === "recorded" && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "var(--text-accent)", cursor: "pointer" }}
        >
          {parts.length ? "Edit" : "Add cheque / OR"}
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
  payment: Pick<Payment, "ref" | "checkNo" | "checkDate" | "orNo" | "orDate">;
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
