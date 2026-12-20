import type { BatchDraw, BatchSource, StockBatch, StockChoice, StockMoveReason, StockPick } from "@/types";

/**
 * Pure batch rules: which batches a stock out may draw from, what the stock on
 * hand is worth, what kind of batch a stock in opens. Nothing here touches the
 * database, so `scripts/supplier-check.ts` proves the arithmetic directly.
 */

export interface OpenBatch {
  ref: string;
  remaining: number;
  unitCostCents: number;
  /** How a person knows it: "PO 37321 · Sanden · Oct 02, 2026". */
  label: string;
}

type DrawPlan = { draws: BatchDraw[]; short: number; problem: null } | { draws: []; short: number; problem: string };

/**
 * Which batches `quantity` units come out of: the ones a person picked. With
 * a single batch on hand there is nothing to pick, so it is used; with more,
 * none is ever chosen for them, and `problem` says what to do. `short` is what
 * that single batch could not cover, which only happens when the batches have
 * drifted from the item's level; the caller costs that part at the average.
 */
export function planDraw(batches: OpenBatch[], quantity: number, picks?: StockPick[]): DrawPlan {
  const refuse = (problem: string): DrawPlan => ({ draws: [], short: quantity, problem });
  const open = batches.filter((batch) => batch.remaining > 0);

  if (!picks?.length) {
    if (open.length > 1) return refuse(`It is in stock from ${open.length} deliveries. Choose which one to use.`);
    const [only] = open;
    const take = only ? Math.min(only.remaining, quantity) : 0;
    return {
      draws: only ? [{ batchRef: only.ref, quantity: take, unitCostCents: only.unitCostCents }] : [],
      short: quantity - take,
      problem: null,
    };
  }

  const wanted = new Map<string, number>();
  for (const pick of picks) {
    if (!Number.isInteger(pick.quantity) || pick.quantity < 1) return refuse("Choose whole units of each delivery.");
    wanted.set(pick.batchRef, (wanted.get(pick.batchRef) ?? 0) + pick.quantity);
  }
  const draws: BatchDraw[] = [];
  for (const [ref, units] of wanted) {
    const batch = open.find((entry) => entry.ref === ref);
    if (!batch) return refuse("The stock chosen for it is used up. Choose another.");
    if (batch.remaining < units) return refuse(`Only ${batch.remaining} left of ${batch.label}, and it needs ${units}. Choose the stock again.`);
    draws.push({ batchRef: ref, quantity: units, unitCostCents: batch.unitCostCents });
  }
  const chosen = pickedUnits(draws);
  if (chosen !== quantity) return refuse(`${chosen} chosen, but it needs ${quantity}. Choose the stock again.`);
  return { draws, short: 0, problem: null };
}

/** Who a batch was bought from, or empty when nobody wrote it. */
function batchSupplier(batch: { supplier: string }): string {
  const supplier = batch.supplier.trim();
  return supplier === "Not recorded" ? "" : supplier;
}

/** How a batch is named wherever one is chosen: its PO, supplier and the day it came in. */
export function batchLabel(batch: { poNumber?: string; source: BatchSource; supplier: string; receivedDay: string }): string {
  return [
    batch.poNumber?.trim() ? `PO ${batch.poNumber.trim()}` : BATCH_SOURCE_LABELS[batch.source],
    batchSupplier(batch),
    batch.receivedDay,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** The batches of one item a person can choose from, newest first as Inventory lists its POs. */
export function stockChoices(batches: StockBatch[]): StockChoice[] {
  return batches
    .filter((batch) => batch.remaining > 0)
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt) || b.ref.localeCompare(a.ref, undefined, { numeric: true }))
    .map((batch) => ({
      batchRef: batch.ref,
      label: batchLabel(batch),
      supplier: batchSupplier(batch),
      left: batch.remaining,
      unitCostCents: batch.unitCostCents,
    }));
}

/**
 * Ticks or unticks a batch for a part needing `quantity` units. A batch gives
 * as much as is still needed; once the part is covered, ticking another
 * changes to it instead of adding to it.
 */
export function togglePick(picks: StockPick[], choice: StockChoice, quantity: number): StockPick[] {
  if (picks.some((pick) => pick.batchRef === choice.batchRef)) return picks.filter((pick) => pick.batchRef !== choice.batchRef);
  const needed = quantity - pickedUnits(picks);
  if (needed <= 0) return [{ batchRef: choice.batchRef, quantity: Math.min(choice.left, quantity) }];
  return [...picks, { batchRef: choice.batchRef, quantity: Math.min(choice.left, needed) }];
}

export function pickedUnits(picks: { quantity: number }[]): number {
  return picks.reduce((sum, pick) => sum + pick.quantity, 0);
}

/** The same batches for another quantity: the earlier ticked gives first, and one no longer needed is let go. */
export function repick(picks: StockPick[], choices: StockChoice[], quantity: number): StockPick[] {
  const next: StockPick[] = [];
  for (const pick of picks) {
    const needed = quantity - pickedUnits(next);
    const choice = choices.find((entry) => entry.batchRef === pick.batchRef);
    if (!choice || (next.length > 0 && needed <= 0)) continue;
    next.push({ batchRef: pick.batchRef, quantity: Math.min(choice.left, Math.max(0, needed)) });
  }
  return next;
}

/** What to start a part's picker on: the batch chosen when it was quoted, or the only one there is. Empty when a person has to choose. */
export function startingPicks(choices: StockChoice[], quantity: number, batchRef: string | null): StockPick[] {
  const start = choices.find((choice) => choice.batchRef === batchRef) ?? (choices.length === 1 && !batchRef ? choices[0] : null);
  return start ? togglePick([], start, quantity) : [];
}

export function drawCost(draws: BatchDraw[]): number {
  return draws.reduce((sum, draw) => sum + draw.quantity * draw.unitCostCents, 0);
}

/** What the stock on hand is worth and its average unit cost, over the open batches. */
export function batchValue(batches: Pick<OpenBatch, "remaining" | "unitCostCents">[]): {
  onHand: number;
  valueCents: number;
  averageCents: number | null;
} {
  let onHand = 0;
  let valueCents = 0;
  for (const batch of batches) {
    if (batch.remaining <= 0) continue;
    onHand += batch.remaining;
    valueCents += batch.remaining * batch.unitCostCents;
  }
  return { onHand, valueCents, averageCents: onHand > 0 ? Math.round(valueCents / onHand) : null };
}

const SOURCES: Partial<Record<StockMoveReason, BatchSource>> = {
  "Goods received": "goods-received",
  "Customer return": "customer-return",
  "Transfer in": "transfer-in",
  "Cycle count correction": "count-correction",
  "Returned from job order": "job-return",
};

export function batchSourceFor(reason: StockMoveReason): BatchSource {
  return SOURCES[reason] ?? "count-correction";
}

/**
 * The unit cost a new batch carries. Only goods received states what the
 * stock cost; a customer return's amount is the credit given (a price), and an
 * internal move has none, so those come in at the item's current average.
 */
export function incomingUnitCost(
  reason: StockMoveReason,
  unitAmountCents: number,
  currentAverageCents: number,
): number {
  return reason === "Goods received" && unitAmountCents > 0 ? unitAmountCents : currentAverageCents;
}

export const BATCH_SOURCE_LABELS: Record<BatchSource, string> = {
  opening: "Opening stock",
  "goods-received": "Goods received",
  "customer-return": "Customer return",
  "transfer-in": "Transfer in",
  "count-correction": "Count correction",
  "job-return": "Back from job order",
};
