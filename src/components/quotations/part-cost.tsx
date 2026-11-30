"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveJobLineCostAction, savePurchaseCostAction } from "@/app/actions/costing";
import { LessInput } from "@/components/costing/less-input";
import { NUMBER_CELL } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { discountInput, lineTotal, netCost, readDiscount } from "@/lib/purchasing";
import { amountInput, formatAmount, formatPeso, parseAmount } from "@/lib/quotations";
import type { LineDiscount } from "@/types";

/** What is being costed: a part with no invoice yet, or one supplier's invoice line. */
export type PartCostTarget = { jobRef: string; lineId: string } | { receiptRef: string; receiptLineId: string };

/**
 * A part's cost on the job order: what each cost and what was taken off it,
 * a fixed amount or a percentage. Saves when the two boxes are left. Clearing
 * the cost of a part with no invoice goes back to the quoted cost.
 */
export function PartCost({
  target,
  description,
  qty,
  listCents,
  discount,
  quotedCents,
  locked,
}: {
  target: PartCostTarget;
  description: string;
  qty: number;
  /** Each, before any discount. Null while nothing was typed. */
  listCents: number | null;
  discount: LineDiscount | null;
  /** Each, as quoted: the hint in an empty box. */
  quotedCents: number | null;
  locked: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const savedCost = amountInput(listCents);
  const savedLess = discountInput(discount);
  const [cost, setCost] = useState(savedCost);
  const [less, setLess] = useState(savedLess);
  // What the server last said, so a change made elsewhere shows here.
  const [seen, setSeen] = useState(`${savedCost}|${savedLess}`);
  const [pending, startTransition] = useTransition();
  if (seen !== `${savedCost}|${savedLess}`) {
    setSeen(`${savedCost}|${savedLess}`);
    setCost(savedCost);
    setLess(savedLess);
  }

  const list = parseAmount(cost);
  const read = typeof list === "number" ? readDiscount(list, less) : null;
  const total = typeof list === "number" && read !== undefined ? lineTotal({ qty, unitCostCents: netCost(list, read) }) : null;

  const save = () => {
    if (list === undefined) {
      toast({ tone: "error", title: "Not saved", description: `${description}: write the cost as an amount, like 1,250.00.`, key: "part-cost" });
      return;
    }
    if (read === undefined) {
      toast({ tone: "error", title: "Not saved", description: `${description}: the discount must be below the price.`, key: "part-cost" });
      return;
    }
    if (amountInput(list) === savedCost && discountInput(read) === savedLess) return;
    startTransition(async () => {
      const result =
        "jobRef" in target
          ? await saveJobLineCostAction(target.jobRef, target.lineId, list, less)
          : await savePurchaseCostAction(target.receiptRef, target.receiptLineId, list, less);
      if (!result.ok) {
        toast({ tone: "error", title: "Not saved", description: result.error, key: "part-cost" });
        setCost(savedCost);
        setLess(savedLess);
        return;
      }
      toast({ tone: "success", title: `${description}: cost saved`, key: "part-cost" });
      router.refresh();
    });
  };

  return (
    <span
      className="flex flex-wrap items-center"
      style={{ gap: 6, marginTop: 6, opacity: pending ? 0.7 : 1 }}
      onBlur={(event) => {
        // Moving between the two boxes is not leaving.
        if (!event.currentTarget.contains(event.relatedTarget)) save();
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) event.target.blur();
        if (event.key === "Escape") {
          setCost(savedCost);
          setLess(savedLess);
        }
      }}
    >
      <input
        style={{ ...NUMBER_CELL, width: 104 }}
        inputMode="decimal"
        value={cost}
        disabled={locked}
        placeholder={quotedCents === null ? "Cost each" : formatAmount(quotedCents)}
        title={quotedCents === null ? "What each cost, before any discount" : `What each cost, before any discount. Quoted at ${formatAmount(quotedCents)}`}
        aria-label={`Cost of each ${description}`}
        onChange={(event) => setCost(event.target.value)}
      />
      <span style={{ width: 104 }}>
        <LessInput value={less} onChange={setLess} label={description} invalid={read === undefined} disabled={locked || cost.trim() === ""} />
      </span>
      {total !== null && (
        <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
          {read ? `${formatAmount(netCost(list as number, read))} each` : `× ${qty}`} = {formatPeso(total)}
        </span>
      )}
    </span>
  );
}
