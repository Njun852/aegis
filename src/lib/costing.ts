import { lineCost, stockStateOf, typedCost } from "@/lib/job-orders";
import { netCost } from "@/lib/purchasing";
import { descriptionKey, formatQuoteDay } from "@/lib/quotations";
import type {
  CostedJobLine,
  CostingRecord,
  CostingStatus,
  JobChoice,
  JobCosting,
  JobCostingRow,
  JobPurchase,
  PurchasePurpose,
  PurchaseUse,
} from "@/types";

/**
 * Pure costing rules: DR numbers as written on paper, what a purchase is for,
 * and a job order's parts bought against parts charged. The DR is the list of
 * parts charged to the customer, which in AEGIS is the job order's part
 * lines. Nothing here touches the database, so `scripts/costing-check.ts`
 * proves it.
 */

// ---- DR numbers ---------------------------------------------------------------------

export const DR_NO_MAX = 20;
export const MAX_DR_NOS = 10;

/**
 * DR numbers as people write them: "6842", "DR 6842", "3742 / 3743",
 * "5067-69". A range is spelled out, so searching 5068 finds it. Something
 * like "26-00113", whose second part is longer than the first, is one number.
 */
export function parseDrNos(text: string): string[] {
  const found: string[] = [];
  for (const piece of text.replace(/\s*-\s*/g, "-").split(/[\s,;/&]+/)) {
    const entry = piece
      .toUpperCase()
      .replace(/^DR(?:NO)?(?![A-Z])/, "")
      .replace(/^NO(?![A-Z])/, "")
      .replace(/^[.:#-]+|[.:#-]+$/g, "");
    if (!entry) continue;
    const range = /^(\d+)-(\d+)$/.exec(entry);
    if (range && range[2].length <= range[1].length) {
      const first = Number(range[1]);
      const last = Number(range[1].slice(0, range[1].length - range[2].length) + range[2]);
      if (last > first && last - first < MAX_DR_NOS) {
        for (let no = first; no <= last; no += 1) found.push(String(no).padStart(range[1].length, "0"));
        continue;
      }
    }
    found.push(entry);
  }
  return [...new Set(found)];
}

export function drNosProblem(drNos: string[]): string | null {
  if (drNos.length > MAX_DR_NOS) return `A job order holds ${MAX_DR_NOS} DR numbers at most.`;
  const long = drNos.find((no) => no.length > DR_NO_MAX);
  return long ? `“${long.slice(0, DR_NO_MAX)}…” is too long for a DR number.` : null;
}

// ---- What a purchase is for -----------------------------------------------------------

export const USE_LABEL: Record<PurchaseUse, string> = { stock: "Stock", job: "Job", shop: "Shop use" };

export const FOR_STOCK: PurchasePurpose = { use: "stock", jobOrderRef: null, jobLineId: null };

/** Purchases made before Costing were all for stock. */
export function purposeOf(line: { purpose?: PurchasePurpose | null }): PurchasePurpose {
  return line.purpose ?? FOR_STOCK;
}

/**
 * Whether a supplier receipt came from ticking parts on a job order: all of it
 * for a job, on no purchase order and never for the shelf. It is there for the
 * job's cost, so Payables neither lists it nor asks for a bill. Goods received
 * on Suppliers are still billed.
 */
export function enteredOnJobOrder(receipt: {
  purchaseOrderRef: string | null;
  stocked: boolean;
  lines: { purpose?: PurchasePurpose | null }[];
}): boolean {
  return !receipt.purchaseOrderRef && !receipt.stocked && receipt.lines.length > 0 && receipt.lines.every((line) => purposeOf(line).use === "job");
}

/** Only parts for the shelf go into Inventory. */
export function goesToStock(line: { purpose?: PurchasePurpose | null }): boolean {
  return purposeOf(line).use === "stock";
}

/** Drops whatever does not belong to the use: stock and the shop have no job. */
export function tidyPurpose(purpose: PurchasePurpose): PurchasePurpose {
  if (purpose.use !== "job") return { ...FOR_STOCK, use: purpose.use };
  return { use: "job", jobOrderRef: purpose.jobOrderRef, jobLineId: purpose.jobOrderRef ? purpose.jobLineId : null };
}

/** Why a purchase cannot be recorded as it stands, or null when it can. */
export function purposeProblem(purpose: PurchasePurpose | null | undefined): string | null {
  if (!purpose) return "say what it is for: a job, stock or the shop.";
  return purpose.use === "job" && !purpose.jobOrderRef ? "pick the job it is for." : null;
}

/** Part names that read the same: case, punctuation and plurals aside. */
function wordingKey(text: string): string {
  return descriptionKey(text)
    .split(" ")
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word))
    .join(" ");
}

/** The charged line a purchase reads the same as, or null: only a person says it is a differently worded one. */
export function matchJobLine(lines: JobChoice["lines"], description: string): string | null {
  const key = wordingKey(description);
  if (!key) return null;
  return lines.find((line) => wordingKey(line.description) === key)?.id ?? null;
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Job orders matching what was typed: a DR No., plate, customer, car or job number. */
export function searchJobs(jobs: JobChoice[], text: string): JobChoice[] {
  const term = text.trim().toLowerCase();
  if (!term) return jobs;
  const key = plain(term);
  // A DR No. typed whole is that job, ahead of one whose number only contains it.
  const exact = jobs.filter((job) => job.drNos.some((no) => no.toLowerCase() === term));
  const rest = jobs.filter(
    (job) =>
      !exact.includes(job) &&
      ((key !== "" && plain(job.plate).includes(key)) ||
        job.drNos.some((no) => no.toLowerCase().includes(term)) ||
        [job.ref, job.customer, job.makeModel].some((value) => value.toLowerCase().includes(term))),
  );
  return [...exact, ...rest];
}

// ---- Records ------------------------------------------------------------------------

/** As the sheet wrote it: "HILUX / LAA-1007", "STOCKING", "SHOP USE". */
export function vehicleLabel(record: Pick<CostingRecord, "use" | "plate" | "makeModel">): string {
  if (record.use === "stock") return "STOCKING";
  if (record.use === "shop") return "SHOP USE";
  return [record.makeModel, record.plate].filter(Boolean).join(" / ");
}

export type UseFilter = "all" | PurchaseUse | "no-dr";
export const USE_FILTERS: UseFilter[] = ["all", "job", "stock", "shop", "no-dr"];

/** A part bought for a job whose DR No. is not written yet. */
export function waitsForDr(record: Pick<CostingRecord, "use" | "drNos">): boolean {
  return record.use === "job" && record.drNos.length === 0;
}

export function filterRecords(records: CostingRecord[], options: { use: UseFilter; search: string }): CostingRecord[] {
  const term = options.search.trim().toLowerCase();
  const key = plain(term);
  return records.filter((record) => {
    if (options.use === "no-dr" ? !waitsForDr(record) : options.use !== "all" && record.use !== options.use) return false;
    if (!term) return true;
    return (
      (key !== "" && plain(record.plate).includes(key)) ||
      record.drNos.some((no) => no.toLowerCase().includes(term)) ||
      [
        record.poNumber,
        record.supplierName,
        record.receiptNo,
        record.description,
        record.chargeTo,
        record.jobOrderRef ?? "",
        record.receiptRef,
        vehicleLabel(record),
      ].some((value) => value.toLowerCase().includes(term))
    );
  });
}

/**
 * What the month's records come to by what they were for. There is no total
 * of everything: a part bought for stock and later used on a job is in both.
 */
export function recordTotals(records: CostingRecord[]): Record<PurchaseUse, number> {
  const totals = { job: 0, stock: 0, shop: 0 };
  for (const record of records) totals[record.use] += record.totalCents ?? 0;
  return totals;
}

export const SOURCE_LABEL: Record<CostingRecord["source"], string> = {
  invoice: "Invoice",
  stock: "From stock",
  quotation: "Quotation",
  typed: "Job order",
  checked: "Checked",
  used: "Job finished",
  quoted: "Quoted",
  none: "No cost yet",
  expense: "Expense",
};

/**
 * A job order's parts that have no supplier invoice of their own: taken from
 * stock, at what the batches cost, or not bought yet, at the quoted cost.
 * These are what puts a job order in Records the moment it is made. One at the
 * quoted cost moves to the day it was ticked, or the day the job was finished.
 */
export function recordsOfJob(job: JobCosting): CostingRecord[] {
  if (job.cancelled) return [];
  const base = {
    receiptRef: "",
    date: job.madeOn,
    day: job.day,
    supplierRef: "",
    receiptNo: "",
    discount: null,
    use: "job" as const,
    jobOrderRef: job.jobOrderRef,
    jobCancelled: false,
    plate: job.plate,
    makeModel: job.makeModel,
    chargeTo: job.customer,
    drNos: job.drNos,
  };
  return job.rows.flatMap((row): CostingRecord[] => {
    if (!row.lineId) return [];
    const line = { ...base, jobLineId: row.lineId, description: row.description, unit: row.unit };
    const out: CostingRecord[] = [];
    if (row.stock) {
      out.push({
        ...line,
        key: `${job.jobOrderRef}:${row.key}:stock`,
        source: "stock",
        poNumber: row.stock.poNumber || row.po,
        supplierName: row.stock.supplier,
        receiptNo: row.stock.receiptNo,
        qty: row.stock.qty,
        unitCostCents: Math.round(row.stock.cents / row.stock.qty),
        totalCents: row.stock.cents,
      });
    }
    if (row.outstandingQty > 0) {
      // Part of it was bought: the cost known is that part's, so the rest has none yet.
      const cost = row.suppliedQty === 0 ? row.cost : null;
      const counted = row.counted;
      out.push({
        ...line,
        ...(counted ? { date: counted.on, day: formatQuoteDay(counted.on) } : {}),
        key: `${job.jobOrderRef}:${row.key}:open`,
        source: !cost ? "none" : counted ? counted.by : cost.source !== "quoted" ? "typed" : row.po ? "quotation" : "quoted",
        poNumber: row.suppliedQty === 0 ? row.po : "",
        supplierName: row.typedSupplier,
        qty: row.outstandingQty,
        discount: !cost ? null : cost.source === "quoted" ? row.quotedDiscount : row.typedDiscount,
        unitCostCents: !cost
          ? null
          : cost.source !== "quoted" && row.typedListCents !== null
            ? netCost(row.typedListCents, row.typedDiscount)
            : Math.round(cost.cents / row.outstandingQty),
        totalCents: cost?.cents ?? null,
      });
    }
    return out;
  });
}

/** Parts charged, cost and profit over the jobs made in a month, before discounts. */
export function monthTotals(jobs: JobCosting[], month: string) {
  const made = jobs.filter((job) => !job.cancelled && job.madeOn.startsWith(month));
  const known = made.filter((job) => job.profitCents !== null);
  return {
    chargedCents: made.reduce((sum, job) => sum + job.chargedCents, 0),
    costCents: made.reduce((sum, job) => sum + job.costCents, 0),
    /** Over the jobs whose parts all have a cost. */
    profitCents: known.reduce((sum, job) => sum + (job.profitCents ?? 0), 0),
    estimated: known.some((job) => job.estimated),
    withoutCost: made.length - known.length,
  };
}

// ---- By job ---------------------------------------------------------------------------

export const STATUS_LABEL: Record<CostingStatus, string> = {
  matched: "Matched",
  quantity: "Qty differs",
  "no-purchase": "Not bought yet",
  "not-on-dr": "Not on DR",
};

export function costingStatus(chargedQty: number | null, suppliedQty: number): CostingStatus {
  if (chargedQty === null) return "not-on-dr";
  if (suppliedQty === 0) return "no-purchase";
  return Math.abs(suppliedQty - chargedQty) < 1e-9 ? "matched" : "quantity";
}

/**
 * A job order's rows, there from the moment it is made: each part charged
 * against what was bought or taken from stock for it, then what was bought
 * and charged on no line. Labor appears only when something was bought for
 * it, like work sent out to a machine shop.
 */
export function jobCostingRows(
  lines: CostedJobLine[],
  unmatched: JobPurchase[],
  batchOf: (batchRef: string) => { poNumber: string; supplier: string } | undefined = () => undefined,
): JobCostingRow[] {
  const rows: JobCostingRow[] = [];
  for (const line of lines) {
    const purchases = line.purchases ?? [];
    if (line.section !== "parts" && purchases.length === 0) continue;
    const held = line.stock && !line.stock.returnMoveRef ? line.stock : null;
    const drawn = held ? held.batches.map((batch) => batchOf(batch.batchRef)) : [];
    const each = (pick: (batch: { poNumber: string; supplier: string }) => string) =>
      [...new Set(drawn.map((batch) => (batch ? pick(batch) : "")).filter(Boolean))].join(", ");
    const cost = lineCost(line);
    const suppliedQty = purchases.reduce((sum, purchase) => sum + purchase.qty, 0) + (held?.quantity ?? 0);
    rows.push({
      key: line.id,
      lineId: line.id,
      description: line.description,
      unit: line.unit,
      chargedQty: line.qty,
      chargedCents: Math.round(line.qty * line.unitPriceCents),
      suppliedQty,
      cost,
      purchases,
      // Labor is charged by the job, not the piece, so work sent out for it is done once it is entered.
      outstandingQty: line.section === "parts" ? Math.max(0, Math.round((line.qty - suppliedQty) * 100) / 100) : 0,
      typedListCents: typedCost(line).listCents,
      typedDiscount: typedCost(line).discount,
      quotedUnitCents: line.quotedCostCents,
      quotedDiscount: line.quotedLess ?? null,
      typedSupplier: line.supplierName || line.quotedSupplier || "",
      po: line.po ?? "",
      stock: held
        ? {
            qty: held.quantity,
            cents: held.costCents,
            // What was written when it was ticked, else what its batches say.
            poNumber: line.stockPo || each((batch) => batch.poNumber),
            supplier: line.supplierName || each((batch) => batch.supplier),
            receiptNo: line.stockReceiptNo ?? "",
          }
        : null,
      // A PO No. on the quotation, or a cost typed on the job order, says it was bought, with nothing more to enter.
      status:
        line.section !== "parts" || (suppliedQty === 0 && (line.po || line.boughtCostCents != null))
          ? "matched"
          : costingStatus(line.qty, suppliedQty),
      // At its quoted cost, not one waiting for the shelf: that stock was counted when it was bought.
      uncounted:
        line.section === "parts" &&
        suppliedQty === 0 &&
        !line.po &&
        cost?.source === "quoted" &&
        stockStateOf(line) !== "waiting",
      checkedOn: line.checked ? (line.checkedOn ?? null) : null,
      counted: null,
    });
  }
  for (const purchase of unmatched) {
    rows.push({
      key: `${purchase.receiptRef}:${purchase.receiptLineId}`,
      lineId: null,
      description: purchase.description,
      unit: purchase.unit,
      chargedQty: null,
      chargedCents: null,
      suppliedQty: purchase.qty,
      cost: { cents: purchase.costCents, source: "bought" },
      purchases: [purchase],
      outstandingQty: 0,
      typedListCents: null,
      typedDiscount: null,
      quotedUnitCents: null,
      quotedDiscount: null,
      typedSupplier: "",
      po: "",
      stock: null,
      status: "not-on-dr",
      uncounted: false,
      checkedOn: null,
      counted: null,
    });
  }
  return rows;
}

/**
 * The rows with the parts nobody entered a purchase for counted as well: from
 * the day each was ticked, since the part is in hand even when the car is not
 * here yet, else from the day the job was finished, since it was used by then.
 * One ticked after the day of the sale was still used on that day.
 */
export function countedRows(rows: JobCostingRow[], finishedOn: string | null): JobCostingRow[] {
  return rows.map((row) => {
    const counted = row.uncounted ? countedDay(row.checkedOn, finishedOn) : null;
    return counted ? { ...row, counted, status: "matched" } : row;
  });
}

/** The day a part counts on and what made it count: ticked, else the job finished. Null while it is neither. */
export function countedDay(checkedOn: string | null, finishedOn: string | null): JobCostingRow["counted"] {
  if (checkedOn && (!finishedOn || checkedOn <= finishedOn)) return { on: checkedOn, by: "checked" };
  return finishedOn ? { on: finishedOn, by: "used" } : null;
}

export type JobStage = "fill" | "check" | "done";

/** Where a job stands: parts not bought yet, then anything that does not agree with the DR, then done. */
export function jobStage(job: { cancelled: boolean; rows: Pick<JobCostingRow, "status" | "outstandingQty">[] }): JobStage {
  if (job.cancelled) return "check";
  if (job.rows.some((row) => row.status === "no-purchase")) return "fill";
  return job.rows.some((row) => row.status !== "matched") ? "check" : "done";
}

export function jobCostingTotals(rows: JobCostingRow[]) {
  const costCents = rows.reduce((sum, row) => sum + (row.cost?.cents ?? 0), 0);
  const chargedCents = rows.reduce((sum, row) => sum + (row.chargedCents ?? 0), 0);
  return {
    costCents,
    chargedCents,
    // A part with no known cost would read as pure profit.
    profitCents: rows.length === 0 || rows.some((row) => !row.cost) ? null : chargedCents - costCents,
    estimated: rows.some((row) => row.cost?.source === "quoted" && !row.po && !row.counted),
  };
}

// ---- Months ---------------------------------------------------------------------------

export function isMonthKey(value: string): boolean {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
}

/** "2026-11" as "November 2026". */
export function monthLabel(month: string): string {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
