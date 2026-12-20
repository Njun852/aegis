import type { BookingStatus, CostedJobLine, JobLineStockState, JobOrderLine, JobOrderStatus, JobPurchase, LineDiscount } from "@/types";

// ---- Checklist ----------------------------------------------------------------------

/** The parts not ticked yet. While there are any, the job order takes no DR No. Labor is never ticked. */
export function uncheckedParts<T extends Pick<JobOrderLine, "section" | "checked">>(lines: T[]): T[] {
  return lines.filter((line) => line.section === "parts" && !line.checked);
}

// ---- Stock and costing --------------------------------------------------------------

/** Who a job's parts were used for, as Inventory records it: "Juan Cruz · ABC 123". */
export function usedForLabel(job: { billTo: { name: string; company: string }; vehicle: { plate: string } }): string {
  return [job.billTo.name.trim() || job.billTo.company.trim(), job.vehicle.plate.trim()].filter(Boolean).join(" · ");
}

/**
 * A part line takes its stock from Inventory when the job order is made: the
 * customer has approved it, so the part is really going on the car. A
 * quotation never holds stock, since most are revised, declined or never
 * answered.
 */
export function stockStateOf(line: Pick<CostedJobLine, "section" | "sku" | "stock" | "purchases">): JobLineStockState {
  if (line.stock) return line.stock.returnMoveRef ? "returned" : "taken";
  // Bought for this job, so it waits for nothing from the shelf.
  if (line.purchases?.length) return "none";
  if (line.section !== "parts" || !line.sku) return "none";
  return "waiting";
}

/** Why a waiting line cannot be taken from stock as it stands, or null when it can. */
export function stockTakeRefusal(line: Pick<JobOrderLine, "qty" | "unit" | "description">): string | null {
  if (!Number.isInteger(line.qty) || line.qty < 1) {
    return `${line.description}: Inventory counts whole units, and this line is for ${line.qty} ${line.unit}. Take it from stock in Inventory.`;
  }
  return null;
}

/**
 * Whether the stock a line holds still stands after its quotation is saved.
 * Choosing another batch there changes it; leaving the choice alone, or
 * choosing the very batch it was taken from, does not.
 */
export function keepsStock(
  old: Pick<JobOrderLine, "sku" | "qty" | "batchRef" | "stock">,
  next: Pick<JobOrderLine, "sku" | "qty" | "batchRef">,
): boolean {
  if (!old.stock || old.sku !== next.sku || old.qty !== next.qty) return false;
  if (!next.batchRef || next.batchRef === old.batchRef) return true;
  return old.stock.batches.every((draw) => draw.batchRef === next.batchRef);
}

/** The lines a job order should take from stock now. */
export function linesToTake<T extends Pick<CostedJobLine, "section" | "sku" | "stock" | "purchases" | "qty" | "unit" | "description">>(
  lines: T[],
): { take: T[]; refused: string[] } {
  const take: T[] = [];
  const refused: string[] = [];
  for (const line of lines) {
    if (stockStateOf(line) !== "waiting") continue;
    const refusal = stockTakeRefusal(line);
    if (refusal) refused.push(refusal);
    else take.push(line);
  }
  return { take, refused };
}

/** A part's typed cost each, before any discount. Worked out from the line's total when only that was written. */
export function typedCost(line: Pick<JobOrderLine, "qty" | "boughtCostCents" | "boughtUnit">): { listCents: number | null; discount: LineDiscount | null } {
  if (line.boughtCostCents == null) return { listCents: null, discount: null };
  if (line.boughtUnit) return line.boughtUnit;
  return { listCents: line.qty > 0 ? Math.round(line.boughtCostCents / line.qty) : null, discount: null };
}

export function purchasesCost(purchases: Pick<JobPurchase, "costCents">[] | undefined): number {
  return (purchases ?? []).reduce((sum, purchase) => sum + purchase.costCents, 0);
}

/**
 * What a line actually cost and where that comes from: the stock it took, the
 * parts bought for it from suppliers (both, when it had both), else the cost
 * typed on the checklist, else its quoted cost. Null when none is known. The
 * job order, the price list and Costing all read this one rule.
 */
export function lineCost(
  line: Pick<CostedJobLine, "qty" | "quotedCostCents" | "stock" | "boughtCostCents" | "purchases">,
): { cents: number; source: "stock" | "bought" | "quoted" } | null {
  const held = line.stock && !line.stock.returnMoveRef ? line.stock : null;
  const bought = line.purchases?.length ? purchasesCost(line.purchases) : null;
  if (held) return { cents: held.costCents + (bought ?? 0), source: "stock" };
  if (bought !== null) return { cents: bought, source: "bought" };
  if (line.boughtCostCents != null) return { cents: line.boughtCostCents, source: "bought" };
  if (line.quotedCostCents !== null) return { cents: Math.round(line.qty * line.quotedCostCents), source: "quoted" };
  return null;
}

function marginOf(costCents: number, salesCents: number, costedLines: number, discountCents: number) {
  const discount = costedLines ? discountCents : 0;
  const marginCents = salesCents - costCents - discount;
  const base = salesCents - discount;
  return {
    costCents,
    marginCents,
    marginPercent: costedLines && base > 0 ? Math.round((marginCents / base) * 1000) / 10 : null,
    costedLines,
  };
}

/**
 * Quoted cost and margin over the lines that carry a cost, and the same with
 * each part taken from stock at what its batches actually cost, or bought at
 * the cost on its receipt or the checklist. A line with neither keeps its
 * quoted cost in the actual figure, so the two can be compared line for line.
 * `unmatchedCents` is what was bought for the job and charged on no line: it
 * was still spent, so it counts against the profit. Internal; never printed.
 */
export function jobOrderCosting(
  lines: Pick<CostedJobLine, "qty" | "unitPriceCents" | "quotedCostCents" | "stock" | "boughtCostCents" | "purchases">[],
  discountCents: number,
  unmatchedCents = 0,
) {
  let quotedCost = 0;
  let quotedSales = 0;
  let quotedLines = 0;
  let actualCost = 0;
  let actualSales = 0;
  let actualLines = 0;
  let stockLines = 0;

  for (const line of lines) {
    const sales = Math.round(line.qty * line.unitPriceCents);
    if (line.quotedCostCents !== null) {
      quotedCost += Math.round(line.qty * line.quotedCostCents);
      quotedSales += sales;
      quotedLines += 1;
    }
    const cost = lineCost(line);
    if (cost) {
      actualCost += cost.cents;
      actualSales += sales;
      actualLines += 1;
      if (cost.source === "stock") stockLines += 1;
    }
  }

  return {
    quoted: marginOf(quotedCost, quotedSales, quotedLines, discountCents),
    actual: marginOf(actualCost + unmatchedCents, actualSales, actualLines, discountCents),
    stockLines,
  };
}

/**
 * Bookings and job orders. A booking follows its work (`./booking-flow.ts`),
 * and staff may also move it by hand. Pure, so the drawer, the actions and
 * the check script agree.
 */

/** A job order as the booking side needs to see it. */
export interface BookingJob {
  ref: string;
  status: JobOrderStatus;
}

export function activeJobs<T extends { status: JobOrderStatus }>(jobs: T[]): T[] {
  return jobs.filter((job) => job.status !== "Cancelled");
}

function names(jobs: BookingJob[]): string {
  return jobs.map((job) => job.ref).join(", ");
}

/**
 * Why the booking side may not make this move while it has job orders, or
 * null when it may. Staff may Start and Complete a booking by hand; it only
 * may not be cancelled under a recorded job order, whose sale it carries.
 */
export function bookingMoveRefusal(next: BookingStatus, jobs: BookingJob[]): string | null {
  const active = activeJobs(jobs);
  if (active.length === 0 || next !== "Cancelled") return null;
  return `This booking has job order ${names(active)} recorded. Cancel the job order first.`;
}

// ---- Period filter ------------------------------------------------------------------

export type JobPeriod = "all" | "today" | "week" | "30d";

export const JOB_PERIODS: { key: JobPeriod; label: string }[] = [
  { key: "all", label: "All time" },
  { key: "today", label: "Today" },
  { key: "week", label: "This week" },
  { key: "30d", label: "Last 30 days" },
];

/** Manila is UTC+8 all year: the Philippines keeps no daylight saving. */
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * When a period starts, in Manila time: today from midnight, this week from
 * Monday midnight, the last 30 days from midnight 29 days ago (today and the
 * 29 before it). Null for all time.
 */
export function jobPeriodStart(period: JobPeriod, now: Date): Date | null {
  if (period === "all") return null;
  const local = now.getTime() + MANILA_OFFSET_MS;
  const midnight = local - (((local % DAY_MS) + DAY_MS) % DAY_MS);
  const daysBack =
    period === "today" ? 0 : period === "week" ? (new Date(midnight).getUTCDay() + 6) % 7 : 29;
  return new Date(midnight - daysBack * DAY_MS - MANILA_OFFSET_MS);
}

/** Whether a job order made at `createdAt` (ISO) falls in the period. */
export function inJobPeriod(createdAt: string, period: JobPeriod, now: Date): boolean {
  const start = jobPeriodStart(period, now);
  return start === null || Date.parse(createdAt) >= start.getTime();
}

/** What a job order shows: recorded, finished, or cancelled. Older ones stored Open or In progress. */
export function jobOrderLabel(status: JobOrderStatus): "Recorded" | "Finished" | "Cancelled" {
  if (status === "Cancelled") return "Cancelled";
  return status === "Completed" ? "Finished" : "Recorded";
}

// ---- Finishing ----------------------------------------------------------------------

/**
 * Finished with its sale in Finance, so what the sale was made from (the
 * lines, the total, the DR No.) no longer changes. Voiding the sale there
 * opens the job order again.
 */
export function saleRecorded(job: { status: JobOrderStatus; invoiceRef: string | null }): boolean {
  return job.status === "Completed" && Boolean(job.invoiceRef);
}

/** Why a finished job order is not changed, and what opens it again. */
export function finishedRefusal(job: { ref: string; invoiceRef: string | null }): string {
  return `${job.ref} is finished and its sale is in Finance as ${job.invoiceRef}. Void the sale there first.`;
}

/** Why a job order cannot be finished as it stands, or null when it can. */
export function finishProblem(job: {
  ref: string;
  status: JobOrderStatus;
  invoiceRef: string | null;
  approvedTotalCents: number;
  lines: Pick<JobOrderLine, "section" | "checked">[];
}): string | null {
  if (job.status === "Cancelled") return `${job.ref} was cancelled.`;
  if (job.invoiceRef) return `${job.ref} already has its sale in Finance: ${job.invoiceRef}.`;
  const left = uncheckedParts(job.lines).length;
  if (left) return `Check every part first: ${left} left.`;
  if (job.approvedTotalCents <= 0) return `${job.ref} has no amount to record as a sale.`;
  return null;
}

/** The longest list of DR numbers written out in a sale's number; more are counted ("DR 5067 +6"). */
const SALE_DR_MAX = 20;

/**
 * The number a finished job's sale carries in Finance: "DR 6842". Each is
 * used once there, so a DR covering two cars, or one whose sale was voided,
 * also says the job order.
 */
export function saleNumber(drNos: string[], jobRef: string, used: string[]): string {
  const all = drNos.join(", ");
  const plain = `DR ${all.length <= SALE_DR_MAX ? all : `${drNos[0].slice(0, 12)} +${drNos.length - 1}`}`;
  const taken = new Set(used.map((number) => number.trim().toLowerCase()));
  if (!taken.has(plain.toLowerCase())) return plain;
  for (let copy = 1; ; copy += 1) {
    const number = `${plain} ${jobRef}${copy > 1 ? ` (${copy})` : ""}`;
    if (!taken.has(number.toLowerCase())) return number;
  }
}

/** Where a finished job is paid by default: the Daily Sales account when there is one, else the first. */
export function defaultPayAccount<T extends { name: string }>(accounts: T[]): T | undefined {
  return accounts.find((account) => /daily\s*sales/i.test(account.name)) ?? accounts[0];
}
