"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition } from "react";
import { recordJobPurchaseAction, savePurchaseDetailsAction, saveStockPapersAction } from "@/app/actions/costing";
import { saveJobLineChecklistAction } from "@/app/actions/quotations";
import { Field, INPUT, Modal, Notice } from "@/components/forms/form-kit";
import { MatchList, matchKeys } from "@/components/forms/match-list";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { PO_NUMBER_MAX } from "@/lib/inventory";
import { discountInput, netCost } from "@/lib/purchasing";
import type { JobCostingRow, JobPurchase } from "@/types";

const MAX_SUPPLIER_MATCHES = 6;

/**
 * Asked when a part is ticked on the job order: who it was bought from, and
 * the PO and invoice it was bought on. Saving records the purchase and ticks
 * the part; closing leaves it unticked. With no supplier the part is only
 * ticked, and its cost is in Costing from that day (`countedRows`).
 *
 * The cost is never asked here: it is the quotation's. A part quoted without
 * one is sent back there for it.
 *
 * A part ticked again shows what was entered for it, to be changed or kept.
 *
 * A part from stock was bought already: its supplier, PO and invoice are kept
 * on the job order (starting on what its batch says), and nothing is recorded
 * as bought again.
 */
export function CheckModal({
  jobRef,
  quotationRef,
  row,
  purchase,
  suppliers,
  todayKey,
  finishedOn,
  onClose,
}: {
  jobRef: string;
  /** Where its cost is written. */
  quotationRef: string;
  row: JobCostingRow;
  /** What was entered for the part already. Null when it still has a quantity to be bought. */
  purchase: JobPurchase | null;
  /** Names of the suppliers on file. A new name is added when saved. */
  suppliers: string[];
  todayKey: string;
  /** The day of the sale, when the job is finished already: the part was used by then, so it is costed on that day. */
  finishedOn: string | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  // As it was when the dialog opened: one entered elsewhere meanwhile is never overwritten.
  const [entered] = useState(purchase);
  const [stock] = useState(!purchase && row.outstandingQty === 0 ? row.stock : null);
  const [supplier, setSupplier] = useState(entered?.supplierName ?? stock?.supplier ?? row.typedSupplier);
  const [poNumber, setPoNumber] = useState(entered ? entered.poNumber : stock?.poNumber || row.po);
  const [receiptNo, setReceiptNo] = useState(entered?.receiptNo ?? stock?.receiptNo ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const buying = !entered && !stock;
  const known =
    row.typedListCents === null
      ? { netCents: row.quotedUnitCents, less: row.quotedDiscount }
      : { netCents: netCost(row.typedListCents, row.typedDiscount), less: row.typedDiscount };
  const knownCents = known.netCents;
  const noCost = buying && knownCents === null;
  // Already used, or partly bought: only a purchase is left to enter.
  const supplierNeeded = !stock && (!buying || finishedOn !== null || row.suppliedQty > 0);

  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => {
    const term = supplier.trim().toLowerCase();
    if (!open || suppliers.some((name) => name.toLowerCase() === term)) return [];
    return suppliers.filter((name) => name.toLowerCase().includes(term)).slice(0, MAX_SUPPLIER_MATCHES);
  }, [open, supplier, suppliers]);
  const isNew = supplier.trim() !== "" && !suppliers.some((name) => name.toLowerCase() === supplier.trim().toLowerCase());
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (index: number) => {
    setSupplier(matches[index]);
    close();
  };
  const keys = matchKeys({ count: matches.length, active, setActive, onPick: pick, onClose: close });

  const saveStock = () => {
    setError(null);
    startTransition(async () => {
      const result = await saveStockPapersAction(jobRef, row.lineId as string, { supplierName: supplier, poNumber, receiptNo });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ tone: "success", title: `${row.description} checked`, key: "job-check" });
      router.refresh();
      onClose();
    });
  };

  /** No supplier to record: the part is ticked, at the cost it has. */
  const tickOnly = () => {
    startTransition(async () => {
      const result = await saveJobLineChecklistAction(jobRef, row.lineId as string, { checked: true, supplierName: "", cost: "" });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      toast({ tone: "success", title: `${row.description} checked`, key: "job-check" });
      router.refresh();
      onClose();
    });
  };

  const save = (confirmDuplicate = false) => {
    if (!supplier.trim()) {
      if (supplierNeeded || receiptNo.trim() || poNumber.trim() !== row.po) {
        setError("Say which supplier it was bought from.");
        return;
      }
      setError(null);
      tickOnly();
      return;
    }
    // A purchase of nothing would read as pure profit.
    if (buying && !knownCents) {
      setError(`Its cost is zero on ${quotationRef}. Correct it there, or leave the supplier blank.`);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = entered
        ? await savePurchaseDetailsAction(
            entered.receiptRef,
            entered.receiptLineId,
            { supplierName: supplier, poNumber, receiptNo },
            confirmDuplicate,
          )
        : await recordJobPurchaseAction(
            jobRef,
            {
              supplierName: supplier,
              poNumber,
              receiptNo,
              // Counted already: its invoice takes its place on the same day.
              date: row.counted?.on ?? finishedOn ?? todayKey,
              lines: [
                {
                  jobLineId: row.lineId,
                  description: row.description,
                  unit: row.unit,
                  qty: row.outstandingQty,
                  // With the discount behind it, when there is one.
                  ...(known.less
                    ? { listCents: known.less.listCents, less: discountInput(known.less) }
                    : { listCents: knownCents as number, less: "" }),
                },
              ],
            },
            confirmDuplicate,
          );
      if (!result.ok) {
        if ("duplicateOf" in result) {
          if (window.confirm(`${result.error} Is this more from the same invoice?`)) save(true);
          return;
        }
        setError(result.error);
        return;
      }
      toast({
        tone: "success",
        title: `${row.description} checked`,
        description: result.addedSupplier ? `${result.addedSupplier} was added to Suppliers.` : undefined,
        key: "job-check",
      });
      router.refresh();
      onClose();
    });
  };

  return (
    <Modal
      title={row.description}
      icon="package"
      width={460}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Close
          </Button>
          <Button icon="check" onClick={() => (stock ? saveStock() : save())} disabled={pending || noCost}>
            {pending ? "Saving…" : "Save and check"}
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {noCost && (
        <Notice tone="warning">
          This part has no cost yet. Add it on{" "}
          <Link href={`/quotations/${encodeURIComponent(quotationRef)}`} style={{ color: "var(--accent-primary)", fontWeight: 600 }}>
            {quotationRef}
          </Link>{" "}
          and save, then check the part here.
        </Notice>
      )}
      {/* Room for the suppliers listed under the box. */}
      <div className="flex flex-col gap-3" style={{ minHeight: 250 }}>
        <Field
          label="Supplier name"
          required={supplierNeeded}
          hint={
            stock
              ? "From stock: its cost stays what its batch cost."
              : isNew
                ? "New: added to Suppliers when saved."
                : supplierNeeded
                  ? undefined
                  : row.uncounted
                    ? "Leave blank if there is no supplier invoice. Its cost still goes into Costing once checked."
                    : "Leave blank if there is no supplier invoice."
          }
          className="relative"
        >
          <input
            style={INPUT}
            value={supplier}
            maxLength={120}
            autoComplete="off"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={listId}
            onChange={(event) => {
              setSupplier(event.target.value);
              setOpen(true);
              setActive(-1);
            }}
            onFocus={() => setOpen(true)}
            onBlur={close}
            onKeyDown={keys}
          />
          <MatchList
            id={listId}
            label="Suppliers on file"
            options={matches.map((name) => ({ key: name, icon: "truck", title: name }))}
            active={active}
            onHover={setActive}
            onPick={pick}
          />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="PO No.">
            <input style={INPUT} value={poNumber} maxLength={PO_NUMBER_MAX} placeholder="37345" onChange={(event) => setPoNumber(event.target.value)} />
          </Field>
          <Field label="Invoice No.">
            <input style={INPUT} value={receiptNo} maxLength={40} onChange={(event) => setReceiptNo(event.target.value)} />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
