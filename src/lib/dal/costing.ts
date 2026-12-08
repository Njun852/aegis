import "server-only";

import { isMonthKey, jobCostingRows, jobCostingTotals, matchJobLine, purposeOf, recordsOfJob, tidyPurpose } from "@/lib/costing";
import { isPurchase, type SheetLayout } from "@/lib/costing-sheets";
import { lineTotal, netCost, readDiscount } from "@/lib/purchasing";
import { formatQuoteDay, manilaDateKey, newLineId } from "@/lib/quotations";
import { chargeTo, logJobEvent, setJobLinesChecked, toJobChoice } from "./job-orders";
import { assertPurposes, listJobPurchases, purchaseWording, withPurchases } from "./job-purchases";
import { receiveGoods } from "./purchasing";
import { InputError } from "./refs";
import { ensureSupplier } from "./suppliers";
import { tenantScope } from "./tenant";
import type {
  BookingDocument,
  CostingData,
  CostingRecord,
  CostingSheet,
  DateKey,
  InventoryItemDocument,
  JobCosting,
  JobOrderDocument,
  JobPurchaseInput,
  PurchasePurpose,
  ReceiptDocument,
  StockBatchDocument,
  StockMoveDocument,
  StockSheetRow,
  SupplierDocument,
  VehicleDocument,
} from "@/types";

/**
 * Costing: every part on a job order or bought, whose car it was for, what
 * it cost and whether it was charged. It is only read: charges and quoted
 * costs are the job orders' lines, and purchases, entered on the job order or
 * a purchase order, are the receipts' lines.
 */
const receipts = () => tenantScope<ReceiptDocument>("receipts");
const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");
const suppliers = () => tenantScope<SupplierDocument>("suppliers");
const batches = () => tenantScope<StockBatchDocument>("stockBatches");
const moves = () => tenantScope<StockMoveDocument>("stockMoves");
const items = () => tenantScope<InventoryItemDocument>("inventoryItems");

function toRecords(
  docs: ReceiptDocument[],
  names: Map<string, string>,
  jobs: Map<string, JobOrderDocument>,
): CostingRecord[] {
  return docs.flatMap((doc) =>
    doc.lines
      // A line not posted yet is not bought yet.
      .filter((line) => line.moveRef)
      .map((line): CostingRecord => {
        const purpose = purposeOf(line);
        const job = purpose.jobOrderRef ? (jobs.get(purpose.jobOrderRef) ?? null) : null;
        // A line imported from the old sheet has no job order: the sheet's own columns stand in.
        const sheet = job ? null : (line.sheet ?? null);
        return {
          key: `${doc.ref}:${line.id}`,
          receiptRef: doc.ref,
          source: "invoice",
          date: doc.receivedDate,
          day: formatQuoteDay(doc.receivedDate),
          poNumber: doc.poNumber ?? "",
          supplierRef: doc.supplierRef,
          supplierName: names.get(doc.supplierRef) ?? doc.supplierRef,
          receiptNo: doc.receiptNo,
          description: line.description,
          qty: line.qty,
          unit: line.unit,
          unitCostCents: line.unitCostCents,
          discount: line.discount ?? null,
          totalCents: lineTotal(line),
          use: purpose.use,
          jobOrderRef: purpose.jobOrderRef,
          jobLineId: job?.lines.some((entry) => entry.id === purpose.jobLineId) ? purpose.jobLineId : null,
          jobCancelled: job?.status === "Cancelled",
          plate: job?.vehicle.plate ?? "",
          makeModel: job?.vehicle.makeModel ?? sheet?.vehicle ?? "",
          chargeTo: job ? chargeTo(job.billTo) : (sheet?.chargeTo ?? ""),
          drNos: job?.drNos ?? sheet?.drNos ?? [],
        };
      }),
  );
}

/** Purchases over a range of days in the old sheet's order: newest day first, each receipt's lines together. */
async function loadRecords(from: DateKey, to: DateKey): Promise<{ records: CostingRecord[]; jobs: Map<string, JobOrderDocument> }> {
  const [receiptCollection, supplierCollection, jobCollection] = await Promise.all([receipts(), suppliers(), jobOrders()]);
  const [docs, supplierDocs] = await Promise.all([
    receiptCollection
      .find({ receivedDate: { $gte: from, $lte: to } })
      .sort({ receivedDate: -1, createdAt: -1 })
      .toArray(),
    supplierCollection.find({}).project<{ ref: string; name: string }>({ ref: 1, name: 1 }).toArray(),
  ]);
  const refs = new Set(docs.flatMap((doc) => doc.lines.map((line) => purposeOf(line).jobOrderRef)).filter((ref) => ref !== null));
  const jobDocs = refs.size ? await jobCollection.find({ ref: { $in: [...refs] } }).toArray() : [];
  const jobs = new Map(jobDocs.map((doc) => [doc.ref, doc]));
  return { records: toRecords(docs, new Map(supplierDocs.map((doc) => [doc.ref, doc.name])), jobs), jobs };
}

/** One month's records, for the Excel export. */
export async function listCostingRecords(month: string): Promise<CostingRecord[]> {
  return (await loadCosting(month)).records;
}

/** Months with a purchase or a job order, newest first, and always this one. */
async function listMonths(now: Date): Promise<string[]> {
  const [receiptCollection, jobCollection] = await Promise.all([receipts(), jobOrders()]);
  const [bought, made] = await Promise.all([
    receiptCollection.aggregate([{ $group: { _id: { $substrBytes: ["$receivedDate", 0, 7] } } }]).toArray(),
    jobCollection
      .aggregate([{ $group: { _id: { $dateToString: { date: "$createdAt", format: "%Y-%m", timezone: "+08:00" } } } }])
      .toArray(),
  ]);
  const months = [...bought, ...made].map((row) => String(row._id)).filter(isMonthKey);
  return [...new Set([manilaDateKey(now).slice(0, 7), ...months])].sort().reverse();
}

/** From midnight in Manila on the first day to midnight after the last. */
function dayBounds(from: DateKey, to: DateKey): { $gte: Date; $lt: Date } {
  return {
    $gte: new Date(`${from}T00:00:00+08:00`),
    $lt: new Date(new Date(`${to}T00:00:00+08:00`).getTime() + 86_400_000),
  };
}

/** A month's first and last day. */
function monthDays(month: string): { from: DateKey; to: DateKey } {
  const [year, number] = month.split("-").map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) };
}

/**
 * One month of costing: its purchases, and the job orders made in it or
 * bought for in it, each with everything bought for it in any month.
 */
export async function loadCosting(wanted: string | null, now = new Date()): Promise<CostingData> {
  const month = wanted && isMonthKey(wanted) ? wanted : manilaDateKey(now).slice(0, 7);
  const { from, to } = monthDays(month);
  const [{ records, jobs }, months] = await Promise.all([loadParts(from, to), listMonths(now)]);
  return { month, months: months.includes(month) ? months : [...months, month].sort().reverse(), records, jobs };
}

/** Every part bought, or on a job order made, over a range of days, and those jobs. */
async function loadParts(from: DateKey, to: DateKey): Promise<{ records: CostingRecord[]; jobs: JobCosting[] }> {
  const jobCollection = await jobOrders();
  const [{ records: bought, jobs: boughtFor }, made] = await Promise.all([
    loadRecords(from, to),
    jobCollection.find({ createdAt: dayBounds(from, to) }).toArray(),
  ]);

  const docs = new Map([...boughtFor, ...made.map((doc) => [doc.ref, doc] as const)]);
  const jobs = (await costJobs([...docs.values()].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())))
    // A job of labor alone has no parts to check, and a cancelled one only matters if something was bought for it.
    .filter((job) => job.rows.length > 0 && (!job.cancelled || job.rows.some((row) => row.purchases.length > 0)));

  // A job's parts with no invoice of their own sit on the day it was made; its purchases on the day of each.
  const open = jobs.filter((job) => job.madeOn >= from && job.madeOn <= to).flatMap(recordsOfJob);
  return { records: [...open, ...bought].sort((a, b) => b.date.localeCompare(a.date)), jobs };
}

/**
 * One of the shop's two sheets over a range of days, for the screen and the
 * exports alike. Only the sheet asked for is read.
 */
export async function loadCostingSheet(layout: SheetLayout, from: DateKey, to: DateKey): Promise<CostingSheet> {
  if (layout === "inventory") return { layout, from, to, stock: await loadStockRows(from, to), purchases: [] };
  const { records } = await loadParts(from, to);
  return { layout, from, to, stock: [], purchases: records.filter(isPurchase) };
}

/**
 * Stock in and out in the order it happened, as the paper sheet is filled.
 * The plate comes from the job order the movement names, or the car of the
 * booking typed on it; the in-charge from the job order's technician. What is
 * recorded nowhere stays blank.
 */
async function loadStockRows(from: DateKey, to: DateKey): Promise<StockSheetRow[]> {
  const [moveCollection, itemCollection, jobCollection] = await Promise.all([moves(), items(), jobOrders()]);
  const docs = await moveCollection.find({ occurredAt: dayBounds(from, to) }).sort({ occurredAt: 1, createdAt: 1 }).toArray();
  if (docs.length === 0) return [];
  // Typed by hand on a movement for a booking, so its case and spaces are not relied on.
  const named = (doc: StockMoveDocument) => doc.documentRef.trim().toUpperCase();
  const refs = [...new Set(docs.map(named).filter(Boolean))];
  const [itemDocs, jobDocs, plates] = await Promise.all([
    itemCollection.find({ sku: { $in: [...new Set(docs.map((doc) => doc.sku))] } }).toArray(),
    jobCollection.find({ ref: { $in: refs } }).toArray(),
    platesOfBookings(refs.filter((ref) => ref.startsWith("BK-"))),
  ]);
  const itemBySku = new Map(itemDocs.map((doc) => [doc.sku, doc]));
  const jobByRef = new Map(jobDocs.map((doc) => [doc.ref, doc]));

  return docs.map((doc) => {
    const item = itemBySku.get(doc.sku);
    const job = jobByRef.get(named(doc));
    const billedTo = doc.reason === "Picked for booking" ? doc.party.trim() : "";
    return {
      ref: doc.ref,
      kind: doc.kind,
      date: manilaDateKey(doc.occurredAt),
      part: item?.name ?? doc.sku,
      qty: doc.quantity,
      unit: item?.unit ?? "",
      chargeTo: (job ? job.vehicle.plate.trim() || chargeTo(job.billTo) : "") || plates.get(named(doc)) || billedTo,
      inCharge: job?.technician.trim() ?? "",
      documentRef: doc.documentRef.trim(),
    };
  });
}

/** The plate of the car each booking is for, by booking. */
async function platesOfBookings(refs: string[]): Promise<Map<string, string>> {
  if (refs.length === 0) return new Map();
  const [bookingCollection, vehicleCollection] = await Promise.all([
    tenantScope<BookingDocument>("bookings"),
    tenantScope<VehicleDocument>("vehicles"),
  ]);
  const bookings = await bookingCollection.find({ ref: { $in: refs } }).toArray();
  const vehicleRefs = bookings.map((booking) => booking.vehicleRef ?? "").filter(Boolean);
  const vehicles = await vehicleCollection.find({ ref: { $in: vehicleRefs } }).toArray();
  const plateByRef = new Map(vehicles.map((vehicle) => [vehicle.ref, vehicle.plate]));
  return new Map(bookings.map((booking) => [booking.ref, plateByRef.get(booking.vehicleRef ?? "") ?? ""]));
}

/** Job orders as Costing shows them: every part with what was bought or taken from stock for it. */
async function costJobs(docs: JobOrderDocument[]): Promise<JobCosting[]> {
  const [purchases, batchByRef] = await Promise.all([listJobPurchases(docs.map((doc) => doc.ref)), batchesOf(docs)]);
  return docs.map((doc) => {
    const bought = withPurchases(doc, purchases.get(doc.ref));
    const all = jobCostingRows(bought.lines, bought.unmatched, (ref) => batchByRef.get(ref));
    const cancelled = doc.status === "Cancelled";
    // A cancelled job charges nothing and waits for nothing: only what was bought for it is left to settle.
    const rows = cancelled
      ? all.filter((row) => row.purchases.length > 0).map((row) => ({ ...row, chargedCents: null, outstandingQty: 0 }))
      : all;
    const madeOn = manilaDateKey(doc.createdAt);
    return {
      jobOrderRef: doc.ref,
      cancelled,
      drNos: doc.drNos ?? [],
      customer: chargeTo(doc.billTo),
      plate: doc.vehicle.plate,
      makeModel: doc.vehicle.makeModel,
      madeOn,
      day: formatQuoteDay(madeOn),
      rows,
      ...jobCostingTotals(rows),
      discountCents: doc.discountCents,
    };
  });
}

/** One job order's costing, for entering its purchases on the job order. */
export async function costingOfJob(ref: string): Promise<JobCosting | null> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  return doc ? (await costJobs([doc]))[0] : null;
}

/** The month a job order was made in, for opening Costing at it. Null when there is no such job order. */
export async function monthOfJob(ref: string): Promise<string | null> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref });
  return doc ? manilaDateKey(doc.createdAt).slice(0, 7) : null;
}

/**
 * Enters, on a job order, what was bought for it from one supplier on one invoice. It
 * becomes a supplier receipt, so the price book, Finance's unbilled receipts
 * and the job's cost all follow from the one entry. A supplier not on file
 * yet is added by name.
 *
 * A part already entered is refused, so a stale screen never enters it twice.
 * The parts entered are ticked on the job order's checklist.
 */
export async function recordJobPurchase(jobRef: string, input: JobPurchaseInput): Promise<{ receiptRef: string; addedSupplier: string | null }> {
  const collection = await jobOrders();
  const doc = await collection.findOne({ ref: jobRef });
  if (!doc) throw new InputError(`${jobRef} is no longer on file.`);
  if (doc.status === "Cancelled") throw new InputError(`${jobRef} was cancelled, so nothing is bought for it.`);

  const bought = withPurchases(doc, (await listJobPurchases([jobRef])).get(jobRef));
  const rows = new Map(jobCostingRows(bought.lines, bought.unmatched).map((row) => [row.lineId, row]));
  const choice = toJobChoice(doc);
  const lines = input.lines.map((line) => {
    const listed = line.jobLineId ? doc.lines.find((entry) => entry.id === line.jobLineId) : null;
    if (line.jobLineId && !listed) throw new InputError(`${line.description || "A part"} is no longer on ${jobRef}. Reload and try again.`);
    if (listed && rows.get(listed.id)?.outstandingQty === 0) {
      throw new InputError(`${listed.description} has its purchase entered already. Reload to see it.`);
    }
    const description = listed?.description ?? line.description;
    const discount = readDiscount(line.listCents, line.less);
    if (discount === undefined) throw new InputError(`${description}: the discount is not an amount or a percentage below the price.`);

    // A part typed in by hand may still be one the job order lists, such as labor sent out.
    const same = listed ? listed.id : matchJobLine(choice.lines, description);
    const free = same !== null && rows.get(same)?.outstandingQty !== 0;
    return {
      id: newLineId(),
      orderLineId: null,
      description,
      sku: null,
      unit: listed?.unit ?? line.unit,
      qty: line.qty,
      unitCostCents: netCost(line.listCents, discount),
      expectedCostCents: null,
      discount,
      purpose: { use: "job" as const, jobOrderRef: jobRef, jobLineId: free ? same : null },
    };
  });

  const { ref: supplierRef, added } = await ensureSupplier(input.supplierName);
  const receiptRef = await receiveGoods(
    {
      supplierRef,
      purchaseOrderRef: null,
      receiptNo: input.receiptNo,
      poNumber: input.poNumber,
      receivedDate: input.date,
      notes: "",
      lines,
    },
    // None of it is for the shelf.
    false,
  );
  await setJobLinesChecked(jobRef, input.lines.flatMap((line) => line.jobLineId ?? []), true);
  return { receiptRef, addedSupplier: added ? input.supplierName : null };
}

/** The PO booklet number and supplier of each batch these jobs drew stock from. */
async function batchesOf(docs: JobOrderDocument[]): Promise<Map<string, { poNumber: string; supplier: string }>> {
  const refs = new Set(docs.flatMap((doc) => doc.lines.flatMap((line) => line.stock?.batches.map((batch) => batch.batchRef) ?? [])));
  if (refs.size === 0) return new Map();
  const collection = await batches();
  const found = await collection
    .find({ ref: { $in: [...refs] } })
    .project<{ ref: string; poNumber?: string; supplier: string }>({ ref: 1, poNumber: 1, supplier: 1 })
    .toArray();
  return new Map(found.map((batch) => [batch.ref, { poNumber: batch.poNumber ?? "", supplier: batch.supplier }]));
}

/**
 * Says again what a recorded purchase was for: another job, another line of
 * the DR, or the shop. A part that opened a stock batch is the shelf's, and a
 * job takes it from stock on its job order; this never moves stock.
 */
export async function assignPurchase(receiptRef: string, lineId: string, wanted: PurchasePurpose): Promise<void> {
  const collection = await receipts();
  const doc = await collection.findOne({ ref: receiptRef });
  const line = doc?.lines.find((entry) => entry.id === lineId);
  if (!doc || !line) throw new InputError("That purchase is no longer on file.");
  if (!line.moveRef) throw new InputError(`${receiptRef} is still being posted. Finish posting it first.`);
  if (line.batchRef) {
    throw new InputError(`${line.description} went into stock. Take it from stock on the job order it is used for.`);
  }
  const purpose = tidyPurpose(wanted);
  if (purpose.use === "stock" && doc.stocked) {
    throw new InputError("A part bought for a job or the shop is not put on the shelf from here. Stock it in on Inventory.");
  }
  const before = purposeOf(line);
  await assertPurposes([{ description: line.description, purpose }], before.jobOrderRef);

  await collection.updateOne(
    { ref: receiptRef },
    { $set: { "lines.$[l].purpose": purpose } },
    { arrayFilters: [{ "l.id": lineId }] },
  );

  const supplierCollection = await suppliers();
  const supplier = await supplierCollection.findOne({ ref: doc.supplierRef });
  const what = purchaseWording({
    ...line,
    supplierName: supplier?.name ?? doc.supplierRef,
    poNumber: doc.poNumber ?? "",
    receiptNo: doc.receiptNo,
  });
  // The part it was bought for is ticked again with its own purchase.
  if (before.jobOrderRef && before.jobLineId && (before.jobOrderRef !== purpose.jobOrderRef || before.jobLineId !== purpose.jobLineId)) {
    await setJobLinesChecked(before.jobOrderRef, [before.jobLineId], false);
  }
  if (before.jobOrderRef && before.jobOrderRef !== purpose.jobOrderRef) {
    await logJobEvent(
      before.jobOrderRef,
      "purchase",
      `No longer for this job: ${what}${purpose.jobOrderRef ? `, now for ${purpose.jobOrderRef}` : ""}.`,
    );
  }
  if (purpose.jobOrderRef && before.jobOrderRef !== purpose.jobOrderRef) {
    await logJobEvent(purpose.jobOrderRef, "purchase", `Bought ${what}${purpose.jobLineId ? "" : ", not on the DR yet"}.`);
  } else if (purpose.jobOrderRef && before.jobLineId !== purpose.jobLineId) {
    const job = await (await jobOrders()).findOne({ ref: purpose.jobOrderRef });
    const charged = job?.lines.find((entry) => entry.id === purpose.jobLineId);
    await logJobEvent(
      purpose.jobOrderRef,
      "purchase",
      charged ? `${what} is charged as “${charged.description}”.` : `${what} is not on the DR.`,
    );
  }
}
