"use client";

import { useState, useTransition } from "react";
import { setReceiptNoBillAction } from "@/app/actions/finance";
import { INPUT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { NO_BILL_REASON_MAX, NO_BILL_REASON_MIN, NO_BILL_REASONS } from "@/lib/finance";

/**
 * Says why a posted supplier receipt needs no bill: a usual reason with a tap,
 * or one typed. Saving takes it off the list of receipts waiting for a bill.
 */
export function NoBillForm({ receiptRef, onDone, onCancel }: { receiptRef: string; onDone: () => void; onCancel: () => void }) {
  const toast = useToast();
  const [reason, setReason] = useState("");
  const [saving, startSaving] = useTransition();
  const why = reason.trim();
  const valid = why.length >= NO_BILL_REASON_MIN && why.length <= NO_BILL_REASON_MAX;

  const save = () =>
    startSaving(async () => {
      const result = await setReceiptNoBillAction(receiptRef, why);
      if (!result.ok) {
        toast({ tone: "error", title: "Not saved", description: result.error, key: `no-bill-${receiptRef}` });
        return;
      }
      toast({ tone: "success", title: `${receiptRef} needs no bill`, description: why, key: `no-bill-${receiptRef}` });
      onDone();
    });

  return (
    <div className="flex flex-col gap-2" style={{ padding: "10px 12px", background: "var(--gray-25)", borderBottom: "1px solid var(--gray-50)" }}>
      <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>Why does {receiptRef} need no bill?</span>
      <div className="flex flex-wrap gap-1.5">
        {NO_BILL_REASONS.map((option) => (
          <Button key={option} size="sm" variant={reason === option ? "primary" : "secondary"} onClick={() => setReason(option)}>
            {option}
          </Button>
        ))}
      </div>
      <input
        style={INPUT}
        value={reason}
        maxLength={NO_BILL_REASON_MAX}
        placeholder="Or say why, e.g. paid with OR 1234 on the day"
        onChange={(event) => setReason(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </Button>
        <Button size="sm" onClick={save} disabled={!valid || saving}>
          {saving ? "Saving…" : "No bill needed"}
        </Button>
      </div>
    </div>
  );
}

/** On a receipt marked as needing no bill: the reason, and a way back. */
export function NoBillNote({
  receiptRef,
  noBill,
  canChange,
}: {
  receiptRef: string;
  noBill: { reason: string; by: string; at: string };
  canChange: boolean;
}) {
  const toast = useToast();
  const [saving, startSaving] = useTransition();
  const day = new Date(noBill.at).toLocaleDateString("en-US", { timeZone: "Asia/Manila", month: "short", day: "2-digit", year: "numeric" });

  const undo = () =>
    startSaving(async () => {
      const result = await setReceiptNoBillAction(receiptRef, null);
      if (!result.ok) toast({ tone: "error", title: "Not changed", description: result.error, key: `no-bill-${receiptRef}` });
      else toast({ tone: "success", title: `${receiptRef} is waiting for a bill again`, key: `no-bill-${receiptRef}` });
    });

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2"
      style={{ padding: "9px 12px", borderRadius: 10, background: "var(--gray-25)", border: "1px solid var(--border-subtle)", fontSize: "12px" }}
    >
      <span>
        <strong>No bill needed:</strong> {noBill.reason}
        <span style={{ color: "var(--text-muted)" }}>
          {" "}
          · {noBill.by}, {day}
        </span>
      </span>
      {canChange && (
        <Button size="sm" variant="secondary" onClick={undo} disabled={saving}>
          {saving ? "Saving…" : "Needs a bill after all"}
        </Button>
      )}
    </div>
  );
}
