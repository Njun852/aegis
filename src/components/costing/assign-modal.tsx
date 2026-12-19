"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { assignPurchaseAction, removePurchaseAction, savePurchaseCostAction } from "@/app/actions/costing";
import { Field, INPUT, Modal, Notice } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { matchJobLine, purposeProblem } from "@/lib/costing";
import { netCost } from "@/lib/purchasing";
import { amountInput, formatPeso, parseAmount } from "@/lib/quotations";
import { JobPicker, UseSelect } from "./purpose-picker";
import type { JobChoice, JobPurchase, PurchasePurpose } from "@/types";

/** A recorded purchase being corrected: its cost, its job, its DR line, or the whole entry. */
export interface AssignTarget {
  receiptRef: string;
  lineId: string;
  description: string;
  /** "2 PC from Sanden · PO 37345 · ₱1,300.00" */
  detail: string;
  /** What each cost, after any discount. */
  unitCents: number;
  purpose: PurchasePurpose;
}

export function targetOfPurchase(purchase: JobPurchase): AssignTarget {
  return {
    receiptRef: purchase.receiptRef,
    lineId: purchase.receiptLineId,
    description: purchase.description,
    detail: [
      `${purchase.qty} ${purchase.unit}`.trim() + ` from ${purchase.supplierName}`,
      purchase.poNumber && `PO ${purchase.poNumber}`,
      formatPeso(purchase.costCents),
    ]
      .filter(Boolean)
      .join(" · "),
    unitCents: netCost(purchase.listCents, purchase.discount),
    purpose: { use: "job", jobOrderRef: purchase.jobOrderRef, jobLineId: purchase.jobLineId },
  };
}

export function AssignModal({ target, jobs, onClose }: { target: AssignTarget; jobs: JobChoice[]; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const [purpose, setPurpose] = useState<PurchasePurpose>(() => {
    // Its line may have been added to the DR since it was bought.
    const job = jobs.find((entry) => entry.ref === target.purpose.jobOrderRef);
    return job && !target.purpose.jobLineId
      ? { ...target.purpose, jobLineId: matchJobLine(job.lines, target.description) }
      : target.purpose;
  });
  const [cost, setCost] = useState(amountInput(target.unitCents));
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => {
    const problem = purposeProblem(purpose);
    if (problem) {
      setError(`Not saved: ${problem}`);
      return;
    }
    const unitCents = parseAmount(cost);
    if (!unitCents) {
      setError("Write the cost as an amount above zero, like 1,250.00.");
      return;
    }
    startTransition(async () => {
      if (unitCents !== target.unitCents) {
        const costed = await savePurchaseCostAction(target.receiptRef, target.lineId, unitCents, "");
        if (!costed.ok) {
          setError(costed.error);
          return;
        }
      }
      const result = await assignPurchaseAction(target.receiptRef, target.lineId, purpose);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ tone: "success", title: `${target.description} saved`, key: "costing-assign" });
      router.refresh();
      onClose();
    });
  };

  const remove = () => {
    if (!window.confirm(`Remove ${target.description} (${target.detail})? You can then enter it again.`)) return;
    startTransition(async () => {
      const result = await removePurchaseAction(target.receiptRef, target.lineId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ tone: "success", title: `${target.description} removed`, key: "costing-assign" });
      router.refresh();
      onClose();
    });
  };

  return (
    <Modal
      title={target.description}
      icon="wrench"
      onClose={onClose}
      footer={
        <>
          <span style={{ marginRight: "auto" }}>
            <Button variant="ghost" icon="trash-2" onClick={remove} disabled={pending}>
              Remove entry
            </Button>
          </span>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Close
          </Button>
          <Button icon="check" onClick={save} disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <span style={{ fontSize: "12.5px", color: "var(--text-secondary)" }}>{target.detail}</span>
      {error && <Notice tone="error">{error}</Notice>}
      <Field label="Cost each">
        <input style={INPUT} inputMode="decimal" value={cost} disabled={pending} onChange={(event) => setCost(event.target.value)} />
      </Field>
      <Field label="What it is for">
        <UseSelect
          value={purpose}
          uses={["job", "shop"]}
          disabled={pending}
          onChange={(next) => {
            setPurpose(next);
            setError(null);
          }}
        />
      </Field>
      {purpose.use === "job" && (
        <div className="flex flex-col gap-1.5" style={{ minHeight: 260 }}>
          <span style={{ fontSize: "11.5px", fontWeight: 600 }}>Job, and the line it is charged as on the DR</span>
          <JobPicker value={purpose} jobs={jobs} description={target.description} disabled={pending} onChange={setPurpose} />
        </div>
      )}
    </Modal>
  );
}
