import "server-only";

import { formatStamp } from "@/lib/format";
import { drNosProblem, parseDrNos } from "@/lib/costing";
import { finishedRefusal, jobOrderCosting, lineCost, linesToTake, purchasesCost, saleRecorded, stockStateOf, typedCost, uncheckedParts, usedForLabel, type BookingJob } from "@/lib/job-orders";
import { discountLabel, lineTotal, netCost, readDiscount } from "@/lib/purchasing";
import { formatManilaStamp, formatPeso, priceItemKey } from "@/lib/quotations";
import { recordStockMove, returnJobStock } from "./inventory";
import { listJobPurchases, withPurchases } from "./job-purchases";
import { currentQuoteActor } from "./quotations";
import { InputError } from "./refs";
import { tenantScope } from "./tenant";
import type {
  CostedJobLine,
  JobChoice,
  JobOrder,
  JobOrderDocument,
  JobOrderEvent,
  JobOrderEventDocument,
  JobOrderEventKind,
  JobOrderLine,
  JobOrderLineView,
  JobOrderSummary,
  JobPartUse,
  JobPurchase,
  PriceItemUse,
  QuoteBillTo,
  QuoteLine,
  QuoteVehicle,
} from "@/types";

/**
 * Job orders: the work a customer approved, made from a quotation by
 * `convertToJobOrder` (`./quotations`) and never typed in from scratch.
 *
 * Making one records no sale. Finishing it (`./job-finish`, 1 Dec 2026) puts
 * its sale in Finance once, as an invoice collected the same day; the
 * dashboard's revenue stays the booking's, so neither counts it twice.
 *
 * It has no other progress of its own: it is the record of the agreed work,
 * and the booking moves itself. When
 * its quotation is changed afterwards, the job order follows it and its
 * history says what changed (`syncJobOrderWithQuotation`).
 *
 * Its parts do leave Inventory: each line linked to an Inventory item takes
 * its units when the job order is made, oldest batch first, and the cost of
 * those batches becomes the line's actual cost. Cancelling puts them back.
 */
const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");

/** A claim older than this is from a request that died; another may take over. */
export const STALE_CLAIM_MS = 2 * 60 * 1000;

function lineView(line: CostedJobLine): JobOrderLineView {
  const stockState = stockStateOf(line);
  const stock = line.stock ?? null;
  let stockNote: string | null = null;
  if (stock && stockState === "taken") stockNote = `${stock.moveRef} · ${formatStamp(stock.takenAt)}`;
  if (stock && stockState === "returned") stockNote = `Put back in stock · ${stock.returnMoveRef}`;
  return {
    id: line.id,
    section: line.section,
    description: line.description,
    qty: line.qty,
    unit: line.unit,
    unitPriceCents: line.unitPriceCents,
    quotedCostCents: line.quotedCostCents,
    sku: line.sku,
    stockState,
    actualCostCents: stock && stockState === "taken" ? stock.costCents : null,
    stockNote,
    // Only parts are ticked off (25 Nov 2026); a labor tick saved before then is not shown.
    checked: line.section === "parts" && (line.checked ?? false),
    supplierName: line.supplierName ?? "",
    supplierRef: line.supplierRef ?? null,
    boughtCostCents: line.boughtCostCents ?? null,
    boughtListCents: typedCost(line).listCents,
    boughtDiscount: typedCost(line).discount,
    po: line.po ?? "",
    stockPo: line.stockPo ?? "",
    stockReceiptNo: line.stockReceiptNo ?? "",
    quotedSupplier: line.quotedSupplier ?? "",
    purchases: line.purchases ?? [],
  };
}

function toJobOrder(doc: JobOrderDocument, purchases: JobPurchase[]): JobOrder {
  const bought = withPurchases(doc, purchases);
  const costing = jobOrderCosting(bought.lines, doc.discountCents, purchasesCost(bought.unmatched));
  const lines = bought.lines.map(lineView);
  return {
    ref: doc.ref,
    quotationRef: doc.quotationRef,
    quotationRevision: doc.quotationRevision,
    bookingRef: doc.bookingRef,
    status: doc.status,
    billTo: doc.billTo,
    vehicle: doc.vehicle,
    serviceAdvisor: doc.serviceAdvisor,
    technician: doc.technician,
    lines,
    discountCents: doc.discountCents,
    approvedTotalCents: doc.approvedTotalCents,
    approvedAt: formatManilaStamp(doc.approvedAt),
    approvedByCustomer: doc.approvedByCustomer,
    poNumber: doc.poNumber ?? null,
    drNos: doc.drNos ?? [],
    invoiceRef: doc.invoiceRef ?? null,
    unmatchedPurchases: bought.unmatched,
    quotedCostCents: costing.quoted.costCents,
    quotedMarginCents: costing.quoted.marginCents,
    quotedMarginPercent: costing.quoted.marginPercent,
    costedLines: costing.quoted.costedLines,
    actualCostCents: costing.actual.costCents,
    actualMarginCents: costing.actual.marginCents,
    actualMarginPercent: costing.actual.marginPercent,
    stockLines: costing.stockLines,
    waitingLines: lines.filter((line) => line.stockState === "waiting").length,
    photoRef: doc.photoRef ?? null,
    createdBy: doc.createdBy.name,
    created: formatStamp(doc.createdAt),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export async function listJobOrderSummaries(): Promise<JobOrderSummary[]> {
  const collection = await jobOrders();
  const docs = await collection.find().sort({ updatedAt: -1 }).toArray();
  return docs.map((doc) => ({
    ref: doc.ref,
    drNos: doc.drNos ?? [],
    quotationRef: doc.quotationRef,
    quotationRevision: doc.quotationRevision,
    bookingRef: doc.bookingRef,
    status: doc.status,
    customer: doc.billTo.name || doc.billTo.company,
    plate: doc.vehicle.plate,
    makeModel: doc.vehicle.makeModel,
    approvedTotalCents: doc.approvedTotalCents,
    created: formatStamp(doc.createdAt),
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  }));
}

export async function findJobOrder(ref: string): Promise<JobOrder | null> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  return doc ? toJobOrder(doc, (await listJobPurchases([ref])).get(ref) ?? []) : null;
}

/** Who a job is charged to, as the costing records name them: the company, else the person. */
export function chargeTo(billTo: Pick<QuoteBillTo, "name" | "company">): string {
  return billTo.company.trim() || billTo.name.trim();
}

export function toJobChoice(doc: JobOrderDocument): JobChoice {
  return {
    ref: doc.ref,
    drNos: doc.drNos ?? [],
    customer: chargeTo(doc.billTo),
    plate: doc.vehicle.plate,
    makeModel: doc.vehicle.makeModel,
    lines: doc.lines.map(({ id, section, description, qty, unit }) => ({ id, section, description, qty, unit })),
  };
}

/** Job orders a purchase can be for, newest first. Cancelled ones are left out: no work, so no parts. */
export async function listJobChoices(limit = 400): Promise<JobChoice[]> {
  const collection = await jobOrders();
  const docs = await collection.find({ status: { $ne: "Cancelled" } }).sort({ createdAt: -1 }).limit(limit).toArray();
  return docs.map(toJobChoice);
}

/**
 * Writes the paper DR numbers on a job order. A number already on another job
 * order comes back for the person to confirm, since one DR sometimes covers
 * two cars. None is added until every part is checked.
 */
export async function setJobDrNos(
  ref: string,
  drNos: string[],
  confirmed: boolean,
): Promise<{ takenBy: { drNo: string; jobRef: string } | null }> {
  const problem = drNosProblem(drNos);
  if (problem) throw new InputError(problem);
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  const before = doc.drNos ?? [];
  if (before.join() === drNos.join()) return { takenBy: null };
  if (saleRecorded(doc)) throw new InputError(finishedRefusal(doc));

  const added = drNos.filter((no) => !before.includes(no));
  const unchecked = added.length ? uncheckedParts(doc.lines) : [];
  if (unchecked.length) {
    throw new InputError(`Check every part first. Not checked yet: ${unchecked.map((line) => line.description).join(", ")}.`);
  }
  if (!confirmed && added.length) {
    const other = await collection.findOne({ ref: { $ne: ref }, status: { $ne: "Cancelled" }, drNos: { $in: added } });
    const drNo = added.find((no) => other?.drNos?.includes(no));
    if (other && drNo) return { takenBy: { drNo, jobRef: other.ref } };
  }
  await collection.updateOne({ ref }, { $set: { drNos, updatedAt: new Date() } });
  await logJobEvent(
    ref,
    "dr",
    drNos.length
      ? `DR No. ${drNos.join(", ")}${before.length ? `, was ${before.join(", ")}` : ""}.`
      : `DR No. ${before.join(", ")} removed.`,
  );
  return { takenBy: null };
}

/** Every job order made for one booking, cancelled ones included. */
export async function listJobsForBooking(bookingRef: string): Promise<BookingJob[]> {
  const collection = await jobOrders();
  const docs = await collection.find({ bookingRef }).sort({ createdAt: 1 }).toArray();
  return docs.map((doc) => ({ ref: doc.ref, status: doc.status }));
}

/** Job orders by booking ref, for the bookings screen. */
export async function listJobsByBooking(): Promise<Record<string, BookingJob[]>> {
  const collection = await jobOrders();
  const docs = await collection.find({ bookingRef: { $type: "string" } }).sort({ createdAt: 1 }).toArray();
  const byBooking: Record<string, BookingJob[]> = {};
  for (const doc of docs) (byBooking[doc.bookingRef as string] ??= []).push({ ref: doc.ref, status: doc.status });
  return byBooking;
}

// ---- Stock ------------------------------------------------------------------------

/**
 * Every part taken from stock for a job, newest first, with the customer and
 * car it went to: Inventory's "Used on jobs" list, the costing record of who
 * each unit was used for and what it cost.
 */
export async function listPartsUsedOnJobs(limit = 500): Promise<JobPartUse[]> {
  const collection = await jobOrders();
  const docs = await collection
    .find({ lines: { $elemMatch: { stock: { $type: "object" } } } })
    .sort({ updatedAt: -1 })
    .limit(limit)
    .toArray();
  const uses: JobPartUse[] = [];
  for (const doc of docs) {
    for (const line of doc.lines) {
      const stock = line.stock;
      if (!stock || !line.sku) continue;
      uses.push({
        moveRef: stock.moveRef,
        sku: line.sku,
        description: line.description,
        quantity: stock.quantity,
        unit: line.unit,
        costCents: stock.costCents,
        occurredAt: stock.takenAt.toISOString(),
        when: formatStamp(stock.takenAt),
        jobOrderRef: doc.ref,
        jobStatus: doc.status,
        customer: doc.billTo.name || doc.billTo.company,
        plate: doc.vehicle.plate,
        makeModel: doc.vehicle.makeModel,
        returned: Boolean(stock.returnMoveRef),
      });
    }
  }
  return uses.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
}

export interface StockTakeResult {
  taken: { description: string; quantity: number; unit: string; costCents: number }[];
  /** One sentence per part left waiting, saying why. */
  waiting: string[];
}

/** One line for a toast or the quotation's history. Null when nothing was linked to Inventory. */
export function stockTakeSummary(result: StockTakeResult): string | null {
  const parts: string[] = [];
  if (result.taken.length) {
    const cost = result.taken.reduce((sum, line) => sum + line.costCents, 0);
    const what = result.taken.map((line) => `${line.description} × ${line.quantity}`).join(", ");
    parts.push(`Taken from Inventory: ${what}, costing ${formatPeso(cost)}.`);
  }
  if (result.waiting.length) parts.push(`Not taken yet: ${result.waiting.join(" ")}`);
  return parts.length ? parts.join(" ") : null;
}

/**
 * Takes each waiting part line's units out of Inventory with a "Used on job
 * order" movement, oldest batch first, and records on the line which movement
 * and what it cost. A part short of stock stays waiting with the reason, and
 * can be taken later from the job order once the goods arrive.
 *
 * Each line is claimed on the job order before its stock moves, so a double
 * click, a retry or two people at once never take one line twice.
 */
export async function takeJobStock(ref: string): Promise<StockTakeResult> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${ref} was cancelled, so it takes no stock.`);

  // A part bought for the job is not waiting for the shelf.
  const bought = withPurchases(doc, (await listJobPurchases([ref])).get(ref));
  const { take, refused } = linesToTake(bought.lines);
  const result: StockTakeResult = { taken: [], waiting: [...refused] };

  for (const line of take) {
    const now = new Date();
    const claimed = await collection.updateOne(
      {
        ref,
        status: { $ne: "Cancelled" },
        lines: {
          $elemMatch: {
            id: line.id,
            stock: null,
            $or: [{ stockClaimAt: null }, { stockClaimAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }],
          },
        },
      },
      { $set: { "lines.$.stockClaimAt": now } },
    );
    if (claimed.matchedCount === 0) continue; // Taken, or being taken, by another request.

    try {
      const move = await recordStockMove({
        name: line.sku as string,
        kind: "out",
        quantity: line.qty,
        reason: "Used on job order",
        documentRef: ref,
        poNumber: "",
        party: usedForLabel(doc),
        unitAmountCents: 0,
      });
      await collection.updateOne(
        { ref, "lines.id": line.id },
        {
          $set: {
            "lines.$.stock": {
              moveRef: move.ref,
              quantity: move.quantity,
              costCents: move.costCents,
              batches: move.batches,
              takenAt: now,
              returnMoveRef: null,
            },
            "lines.$.stockClaimAt": null,
            updatedAt: now,
          },
        },
      );
      result.taken.push({ description: line.description, quantity: move.quantity, unit: line.unit, costCents: move.costCents });
    } catch (error) {
      await collection.updateOne({ ref, "lines.id": line.id }, { $set: { "lines.$.stockClaimAt": null } });
      const reason = error instanceof Error ? error.message : "Inventory could not be updated.";
      if (!(error instanceof Error)) console.error(`[job-orders] taking stock for ${ref} failed`, error);
      result.waiting.push(`${line.description}: ${reason}`);
    }
  }
  const summary = stockTakeSummary(result);
  if (summary) await logJobEvent(ref, "stock", summary);
  return result;
}


// ---- History ------------------------------------------------------------------------

const jobEvents = () => tenantScope<JobOrderEventDocument>("jobOrderEvents");

/** Adds a line to the job order's history, by the signed-in person. */
export async function logJobEvent(ref: string, kind: JobOrderEventKind, detail: string): Promise<void> {
  const actor = await currentQuoteActor();
  const collection = await jobEvents();
  await collection.insertOne({
    jobOrderRef: ref,
    kind,
    detail,
    by: { userId: actor.userId, name: actor.name },
    at: new Date(),
  } as JobOrderEventDocument);
}

/** The job order's history, newest first. */
export async function listJobOrderEvents(ref: string): Promise<JobOrderEvent[]> {
  const collection = await jobEvents();
  const docs = await collection.find({ jobOrderRef: ref }).sort({ at: -1 }).limit(200).toArray();
  return docs.map((doc) => ({ kind: doc.kind, detail: doc.detail, by: doc.by.name, at: formatStamp(doc.at) }));
}

// ---- Putting stock back -------------------------------------------------------------

/**
 * Puts back what one line took, into the batches it came from. The line is
 * claimed first, so a part is never put back twice. Returns the movement, or
 * null when there was nothing to put back; throws with the reason on failure.
 */
async function returnLineStock(doc: JobOrderDocument, line: JobOrderLine): Promise<string | null> {
  const collection = await jobOrders();
  const stock = line.stock;
  if (!stock || stock.returnMoveRef || !line.sku) return null;

  const claimed = await collection.updateOne(
    { ref: doc.ref, lines: { $elemMatch: { id: line.id, "stock.moveRef": stock.moveRef, "stock.returnMoveRef": null } } },
    { $set: { "lines.$.stock.returnMoveRef": "returning" } },
  );
  if (claimed.matchedCount === 0) return null;

  try {
    const moveRef = await returnJobStock({
      sku: line.sku,
      quantity: stock.quantity,
      costCents: stock.costCents,
      batches: stock.batches,
      jobOrderRef: doc.ref,
      party: usedForLabel(doc),
    });
    await collection.updateOne(
      { ref: doc.ref, "lines.id": line.id },
      { $set: { "lines.$.stock.returnMoveRef": moveRef, updatedAt: new Date() } },
    );
    return moveRef;
  } catch (error) {
    await collection.updateOne({ ref: doc.ref, "lines.id": line.id }, { $set: { "lines.$.stock.returnMoveRef": null } });
    console.error(`[job-orders] putting back stock for ${doc.ref} failed`, error);
    throw error;
  }
}

/**
 * Puts back every part a job order took and has not returned, into the
 * batches it came from. For a cancelled job order. Returns one sentence per
 * part that could not be put back.
 */
export async function returnJobOrderStock(ref: string): Promise<{ returned: number; failed: string[] }> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);

  let returned = 0;
  const failed: string[] = [];
  const back: string[] = [];
  for (const line of doc.lines) {
    try {
      if (await returnLineStock(doc, line)) {
        returned += 1;
        back.push(`${line.description} × ${line.stock?.quantity ?? line.qty}`);
      }
    } catch (error) {
      failed.push(`${line.description}: ${error instanceof Error ? error.message : "Inventory could not be updated."}`);
    }
  }
  if (back.length) await logJobEvent(ref, "stock", `Put back in Inventory: ${back.join(", ")}.`);
  return { returned, failed };
}

// ---- Cancelling ---------------------------------------------------------------------

/**
 * A job order is a record of the agreed work with no progress of its own
 * (20 Nov 2026): nothing to start or complete. Cancelling is the one change:
 * final, the parts it took go back into Inventory, and new work is a new
 * quotation. The booking is left as it is, for staff to move.
 */
export async function cancelJobOrder(ref: string): Promise<{ stockNote: string | null }> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${ref} was cancelled already.`);
  if (saleRecorded(doc)) throw new InputError(finishedRefusal(doc));

  // Not while another person is finishing it.
  const cancelled = await collection.updateOne(
    { ref, status: doc.status, invoiceRef: doc.invoiceRef ?? null },
    { $set: { status: "Cancelled", updatedAt: new Date() } },
  );
  if (cancelled.matchedCount === 0) throw new InputError(`${ref} was changed just now. Reload and try again.`);
  await logJobEvent(ref, "cancelled", `${ref} cancelled.`);

  const { returned, failed } = await returnJobOrderStock(ref);
  let stockNote: string | null = returned ? `${returned} ${returned === 1 ? "part" : "parts"} put back in Inventory.` : null;
  if (failed.length) stockNote = `${stockNote ?? ""} Not put back: ${failed.join(" ")}`.trim();
  return { stockNote };
}

// ---- Checklist ----------------------------------------------------------------------

export interface JobLineChecklistInput {
  checked: boolean;
  /** For parts only; ignored on labor. */
  supplierName: string;
  supplierRef: string | null;
  boughtCostCents: number | null;
}

/**
 * Ticks a line on the job order's checklist, and for a part records who it
 * was bought from and for what. The cost becomes the line's actual cost
 * unless the part was taken from Inventory. A change of supplier or cost goes
 * into the history; ticking alone does not, so the history stays readable.
 */
export async function saveJobLineChecklist(ref: string, lineId: string, input: JobLineChecklistInput): Promise<void> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${ref} was cancelled, so its checklist is closed.`);
  const line = doc.lines.find((entry) => entry.id === lineId);
  if (!line) throw new InputError("That line is no longer on the job order. Reload the page.");

  if (saleRecorded(doc) && line.checked && !input.checked) throw new InputError(`${ref} is finished, so its parts stay checked.`);

  const part = line.section === "parts";
  const supplierName = part ? input.supplierName.trim().slice(0, 120) : "";
  const supplierRef = part && supplierName ? input.supplierRef : null;
  const boughtCostCents = part ? input.boughtCostCents : null;
  if (boughtCostCents !== null && (!Number.isInteger(boughtCostCents) || boughtCostCents < 0)) {
    throw new InputError("Write the cost as an amount in pesos, like 1,250.00.");
  }

  await collection.updateOne(
    { ref, "lines.id": lineId },
    {
      $set: {
        "lines.$.checked": part && input.checked,
        "lines.$.supplierName": supplierName,
        "lines.$.supplierRef": supplierRef,
        "lines.$.boughtCostCents": boughtCostCents,
        // Written for the whole line here, so what each cost no longer stands.
        ...(boughtCostCents !== (line.boughtCostCents ?? null) ? { "lines.$.boughtUnit": null } : {}),
        updatedAt: new Date(),
      },
    },
  );

  const before = { name: line.supplierName ?? "", cost: line.boughtCostCents ?? null };
  if (before.name !== supplierName || before.cost !== boughtCostCents) {
    const from = supplierName ? `from ${supplierName}` : "supplier not given";
    const cost = boughtCostCents === null ? "cost not given" : `for ${formatPeso(boughtCostCents)}`;
    await logJobEvent(ref, "stock", `${line.description}: bought ${from}, ${cost}.`);
  }
}

export interface StockPapersInput {
  supplierName: string;
  supplierRef: string | null;
  poNumber: string;
  receiptNo: string;
}

/**
 * Ticks a part taken from Inventory and keeps the supplier, PO and invoice it
 * was bought on. It was bought when it came into stock, so nothing is
 * recorded as a purchase and its cost stays what its batches cost.
 */
export async function saveStockPapers(ref: string, lineId: string, input: StockPapersInput): Promise<void> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${ref} was cancelled, so its checklist is closed.`);
  const line = doc.lines.find((entry) => entry.id === lineId);
  if (!line || line.section !== "parts") throw new InputError("That part is no longer on the job order. Reload the page.");
  if (stockStateOf(line) !== "taken") throw new InputError(`${line.description} is no longer from stock. Reload the page.`);

  await collection.updateOne(
    { ref, "lines.id": lineId },
    {
      $set: {
        "lines.$.checked": true,
        "lines.$.supplierName": input.supplierName,
        "lines.$.supplierRef": input.supplierName ? input.supplierRef : null,
        "lines.$.stockPo": input.poNumber,
        "lines.$.stockReceiptNo": input.receiptNo,
        updatedAt: new Date(),
      },
    },
  );
  const changed =
    input.supplierName !== (line.supplierName ?? "") || input.poNumber !== (line.stockPo ?? "") || input.receiptNo !== (line.stockReceiptNo ?? "");
  if (!changed) return;
  const papers = [input.supplierName, input.poNumber && `PO ${input.poNumber}`, input.receiptNo && `invoice ${input.receiptNo}`].filter(Boolean);
  await logJobEvent(ref, "stock", `${line.description}, from stock: ${papers.length ? papers.join(", ") : "supplier, PO and invoice cleared"}.`);
}

/** Ticks or unticks parts, as their purchases are entered or removed. A line no longer there is passed over. */
export async function setJobLinesChecked(ref: string, lineIds: string[], checked: boolean): Promise<void> {
  if (lineIds.length === 0) return;
  const collection = await jobOrders();
  await collection.updateOne(
    { ref },
    { $set: { "lines.$[l].checked": checked, updatedAt: new Date() } },
    { arrayFilters: [{ "l.id": { $in: lineIds }, "l.section": "parts" }] },
  );
}

/**
 * What a part with no invoice of its own cost: each, and what was taken off
 * it. Null clears it, and the quoted cost stands again. A part from stock
 * costs what its batches cost, and one with an invoice is corrected there.
 */
export async function saveJobLineCost(ref: string, lineId: string, listCents: number | null, less: string): Promise<void> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${ref} was cancelled, so its costs are closed.`);
  const line = doc.lines.find((entry) => entry.id === lineId);
  if (!line || line.section !== "parts") throw new InputError("That part is no longer on the job order. Reload the page.");
  if (line.stock && !line.stock.returnMoveRef) throw new InputError(`${line.description} came from stock, so it costs what its batches cost.`);
  if (((await listJobPurchases([ref])).get(ref) ?? []).some((purchase) => purchase.jobLineId === lineId)) {
    throw new InputError(`${line.description} has an invoice entered. Reload to change its cost.`);
  }
  const discount = listCents === null ? null : readDiscount(listCents, less);
  if (discount === undefined) throw new InputError(`${line.description}: the discount must be an amount or a percentage below the price.`);
  const boughtCostCents = listCents === null ? null : lineTotal({ qty: line.qty, unitCostCents: netCost(listCents, discount) });

  await collection.updateOne(
    { ref, "lines.id": lineId },
    {
      $set: {
        "lines.$.boughtCostCents": boughtCostCents,
        "lines.$.boughtUnit": listCents === null ? null : { listCents, discount },
        updatedAt: new Date(),
      },
    },
  );
  await logJobEvent(
    ref,
    "purchase",
    boughtCostCents === null
      ? `${line.description}: cost cleared, back to the quoted cost.`
      : `${line.description}: cost ${formatPeso(boughtCostCents)}${discount ? ` (${discountLabel(discount)} each)` : ""}${
          line.boughtCostCents != null ? `, was ${formatPeso(line.boughtCostCents)}` : ""
        }.`,
  );
}

// ---- Following the quotation ----------------------------------------------------------

/** The quotation as it stands after a save, for its job order to follow. */
export interface QuotationForJob {
  ref: string;
  revision: number;
  billTo: QuoteBillTo;
  vehicle: QuoteVehicle;
  serviceAdvisor: string;
  technician: string;
  drNumber: string;
  lines: QuoteLine[];
  discountCents: number;
  approvedTotalCents: number;
}

function lineChanges(before: JobOrderLine, after: JobOrderLine): string | null {
  const parts: string[] = [];
  if (before.description !== after.description) parts.push(`now "${after.description}"`);
  if (before.qty !== after.qty) parts.push(`qty ${before.qty} → ${after.qty}`);
  if (before.unitPriceCents !== after.unitPriceCents) {
    parts.push(`price ${formatPeso(before.unitPriceCents)} → ${formatPeso(after.unitPriceCents)}`);
  }
  if ((before.sku ?? null) !== (after.sku ?? null)) parts.push(after.sku ? "linked to a different stock item" : "no longer linked to stock");
  return parts.length ? `${before.description}: ${parts.join(", ")}` : null;
}

/**
 * The quotation was changed after its job order was recorded: the job order
 * follows it (lines, discount, total, customer and car) and its history says
 * what changed. A part whose quantity or stock item changed, or that was
 * removed, goes back into Inventory first; then every linked part not yet
 * taken is taken, so stock and the job's actual cost stay true.
 */
export async function syncJobOrderWithQuotation(
  ref: string,
  quote: QuotationForJob,
  options: { inventory: boolean },
): Promise<{ summary: string | null; stockNote: string | null }> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${ref} was cancelled; it no longer follows ${quote.ref}.`);
  if (saleRecorded(doc)) throw new InputError(finishedRefusal(doc));

  const oldById = new Map(doc.lines.map((line) => [line.id, line]));
  const priced = quote.lines.filter((line) => line.unitPriceCents !== null);
  const next: JobOrderLine[] = [];
  const toReturn: JobOrderLine[] = [];
  const changes: string[] = [];

  for (const line of priced) {
    const built: JobOrderLine = {
      id: line.id,
      section: line.section,
      description: line.description,
      qty: line.qty,
      unit: line.unit,
      unitPriceCents: line.unitPriceCents ?? 0,
      quotedCostCents: line.costCents,
      po: (line.po ?? "").trim(),
      quotedSupplier: line.supplier?.trim() ?? "",
      sku: line.sku ?? null,
      stock: null,
    };
    const old = oldById.get(line.id);
    if (!old) {
      changes.push(`Added ${built.description} × ${built.qty} (${formatPeso(Math.round(built.qty * built.unitPriceCents))})`);
    } else {
      const changed = lineChanges(old, built);
      if (changed) changes.push(changed);
      // The checklist stays with the line: ticked, and where the part was bought and for what.
      built.checked = old.checked ?? false;
      built.supplierName = old.supplierName ?? "";
      built.supplierRef = old.supplierRef ?? null;
      built.stockPo = old.stockPo ?? "";
      built.stockReceiptNo = old.stockReceiptNo ?? "";
      built.boughtUnit = old.boughtUnit ?? null;
      // Typed for each, so it follows the quantity.
      built.boughtCostCents = old.boughtUnit
        ? lineTotal({ qty: built.qty, unitCostCents: netCost(old.boughtUnit.listCents, old.boughtUnit.discount) })
        : (old.boughtCostCents ?? null);
      const holding = old.stock && !old.stock.returnMoveRef;
      // The stock stays with the line while it still names the same units.
      if (holding && old.sku === built.sku && old.qty === built.qty) built.stock = old.stock;
      else if (holding) toReturn.push(old);
    }
    next.push(built);
  }
  for (const old of doc.lines) {
    if (next.some((line) => line.id === old.id)) continue;
    changes.push(`Removed ${old.description}`);
    if (old.stock && !old.stock.returnMoveRef) toReturn.push(old);
  }

  if (doc.discountCents !== quote.discountCents) {
    changes.push(`Discount ${formatPeso(doc.discountCents)} → ${formatPeso(quote.discountCents)}`);
  }
  if (usedForLabel(doc) !== usedForLabel(quote)) changes.push(`Customer and car now ${usedForLabel(quote) || "not given"}`);
  if (doc.approvedTotalCents !== quote.approvedTotalCents) {
    changes.push(`Total ${formatPeso(doc.approvedTotalCents)} → ${formatPeso(quote.approvedTotalCents)}`);
  }

  // A D.R. number changed on the quotation is the job's too; one written on the job order stays otherwise.
  const drNos = quote.drNumber !== (doc.quoteDrNumber ?? "") ? parseDrNos(quote.drNumber) : [];
  if (drNos.length && drNos.join() !== (doc.drNos ?? []).join()) changes.push(`DR No. ${drNos.join(", ")}`);

  // Back into Inventory before the lines that held them are replaced.
  const back: string[] = [];
  const failed: string[] = [];
  for (const old of toReturn) {
    try {
      if (await returnLineStock(doc, old)) back.push(`${old.description} × ${old.stock?.quantity ?? old.qty}`);
    } catch (error) {
      failed.push(`${old.description}: ${error instanceof Error ? error.message : "Inventory could not be updated."}`);
    }
  }
  if (failed.length) {
    throw new InputError(`The job order was not changed, because some parts could not go back into Inventory. ${failed.join(" ")}`);
  }

  await collection.updateOne(
    { ref },
    {
      $set: {
        lines: next,
        discountCents: quote.discountCents,
        approvedTotalCents: quote.approvedTotalCents,
        billTo: quote.billTo,
        vehicle: quote.vehicle,
        serviceAdvisor: quote.serviceAdvisor,
        technician: quote.technician,
        quotationRevision: quote.revision,
        quoteDrNumber: quote.drNumber,
        ...(drNos.length ? { drNos } : {}),
        updatedAt: new Date(),
      },
    },
  );

  const summary = changes.length ? `${quote.ref} rev ${quote.revision} saved. ${changes.join("; ")}.` : null;
  if (summary) await logJobEvent(ref, "quotation-changed", summary);
  if (back.length) await logJobEvent(ref, "stock", `Put back in Inventory: ${back.join(", ")}.`);

  const notes: string[] = [];
  if (back.length) notes.push(`Put back in Inventory: ${back.join(", ")}.`);
  if (options.inventory) {
    const taken = stockTakeSummary(await takeJobStock(ref));
    if (taken) notes.push(taken);
  }
  return { summary, stockNote: notes.length ? notes.join(" ") : null };
}

// ---- Price list: where each line was used ----------------------------------------

/**
 * Every job each price list line was used on, newest first, keyed by
 * `priceItemKey`: the customer and car, quantity, what it sold for and what
 * it cost (the stock it took, else its quoted cost). Cancelled job orders are
 * left out; their work did not happen.
 */
export async function listPriceItemUses(): Promise<Record<string, PriceItemUse[]>> {
  const collection = await jobOrders();
  const [docs, purchases] = await Promise.all([
    collection.find({ status: { $ne: "Cancelled" } }).sort({ createdAt: -1 }).limit(1000).toArray(),
    listJobPurchases(),
  ]);
  const uses: Record<string, PriceItemUse[]> = {};
  for (const doc of docs) {
    for (const line of withPurchases(doc, purchases.get(doc.ref)).lines) {
      const cost = lineCost(line);
      // The receipt says who it was bought from; the checklist only when there is none.
      const from = line.purchases?.at(-1);
      (uses[priceItemKey(line.section, line.description)] ??= []).push({
        jobOrderRef: doc.ref,
        when: formatStamp(doc.createdAt),
        at: doc.createdAt.toISOString(),
        customer: doc.billTo.name || doc.billTo.company,
        company: doc.billTo.name ? doc.billTo.company : "",
        phone: doc.billTo.phone,
        email: doc.billTo.email,
        customerRef: doc.billTo.customerRef ?? null,
        plate: doc.vehicle.plate,
        makeModel: doc.vehicle.makeModel,
        boughtFrom: from?.supplierName ?? line.supplierName ?? "",
        boughtFromRef: from ? from.supplierRef : (line.supplierRef ?? null),
        qty: line.qty,
        unit: line.unit,
        amountCents: Math.round(line.qty * line.unitPriceCents),
        costCents: cost?.cents ?? null,
        costSource: cost?.source ?? null,
      });
    }
  }
  return uses;
}
