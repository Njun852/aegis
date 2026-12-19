import "server-only";

import { FOR_STOCK, goesToStock, purposeOf, tidyPurpose } from "@/lib/costing";
import { formatDate } from "@/lib/fleet";
import { poNumberProblem } from "@/lib/inventory";
import {
  OPEN_STATUSES,
  discountLabel,
  expectedTotal,
  lineTotal,
  netCost,
  outstanding,
  planRestock,
  readDiscount,
  receiptVariance,
  receivedStatus,
} from "@/lib/purchasing";
import { formatPeso, formatQuoteDay, manilaDateKey, newLineId } from "@/lib/quotations";
import { compareParts, planningCost } from "@/lib/suppliers";
import { listInventory, recordStockMove } from "./inventory";
import { logJobEvent, setJobLinesChecked } from "./job-orders";
import { assertPurposes, purchaseWording } from "./job-purchases";
import { InputError, insertWithRef } from "./refs";
import { verifySession } from "./session";
import { ensureSupplier, findSupplier, findSupplierByName, listSupplierItems, recordCost } from "./suppliers";
import { tenantScope } from "./tenant";
import type {
  BillDocument,
  PurchaseDetailsInput,
  PurchaseOrder,
  PurchaseOrderDocument,
  PurchaseOrderInput,
  Receipt,
  ReceiptDocument,
  ReceiptInput,
  RestockSuggestion,
  SupplierDocument,
} from "@/types";

/**
 * Purchase orders and goods receipts. An order is recorded once its parts
 * have arrived (`recordDelivery`), which makes a receipt for it; receipts are
 * where stock and costs change. Posting a receipt drives Inventory
 * (`recordStockMove`, which opens the batch) and the price book
 * (`recordCost`, which writes the history), so neither can be updated around
 * the other.
 */
const orders = () => tenantScope<PurchaseOrderDocument>("purchaseOrders");
const receipts = () => tenantScope<ReceiptDocument>("receipts");
const suppliers = () => tenantScope<SupplierDocument>("suppliers");
const bills = () => tenantScope<BillDocument>("bills");

async function supplierNames(): Promise<Map<string, string>> {
  const collection = await suppliers();
  const docs = await collection.find({}).project<{ ref: string; name: string }>({ ref: 1, name: 1 }).toArray();
  return new Map(docs.map((doc) => [doc.ref, doc.name]));
}

function toOrder(
  doc: PurchaseOrderDocument,
  names: Map<string, string>,
  linked: { ref: string; receivedDate: string; receiptNo: string }[],
): PurchaseOrder {
  // Orders made before 28 Nov 2026 have no request or delivery date of their
  // own: the day they were marked ordered and their latest receipt stand in.
  const requestDate = doc.requestDate ?? (doc.orderedAt ? manilaDateKey(doc.orderedAt) : null);
  const latestReceipt = linked.map((receipt) => receipt.receivedDate).sort().pop() ?? null;
  const deliveryDate = doc.deliveryDate ?? latestReceipt;
  return {
    ref: doc.ref,
    supplierRef: doc.supplierRef,
    supplierName: names.get(doc.supplierRef) ?? doc.supplierRef,
    status: doc.status,
    lines: doc.lines,
    notes: doc.notes,
    orderedDay: doc.orderedAt ? formatDate(doc.orderedAt) : null,
    orderedVia: doc.orderedVia ?? null,
    requestDate,
    requestDay: requestDate ? formatQuoteDay(requestDate) : null,
    deliveryDate,
    deliveryDay: deliveryDate ? formatQuoteDay(deliveryDate) : null,
    closedShort: doc.closedShort ?? false,
    origin: doc.origin,
    expectedTotalCents: expectedTotal(doc.lines),
    openLines: doc.lines.filter((line) => outstanding(line) > 0).length,
    receipts: linked.map((receipt) => ({
      ref: receipt.ref,
      day: formatQuoteDay(receipt.receivedDate),
      receiptNo: receipt.receiptNo,
    })),
    createdDay: formatDate(doc.createdAt),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

function toReceipt(doc: ReceiptDocument, names: Map<string, string>): Receipt {
  return {
    ref: doc.ref,
    supplierRef: doc.supplierRef,
    supplierName: names.get(doc.supplierRef) ?? doc.supplierRef,
    purchaseOrderRef: doc.purchaseOrderRef,
    receiptNo: doc.receiptNo,
    poNumber: doc.poNumber ?? "",
    receivedDate: doc.receivedDate,
    receivedDay: formatQuoteDay(doc.receivedDate),
    lines: doc.lines,
    status: doc.status,
    stocked: doc.stocked,
    notes: doc.notes,
    noBill: doc.noBill ? { reason: doc.noBill.reason, by: doc.noBill.by, at: doc.noBill.at.toISOString() } : null,
    totalCents: doc.lines.reduce((sum, line) => sum + lineTotal(line), 0),
    varianceCents: receiptVariance(doc.lines),
  };
}

// ---- Orders ---------------------------------------------------------------------

export async function listOrders(): Promise<PurchaseOrder[]> {
  const [orderCollection, receiptCollection, names] = await Promise.all([orders(), receipts(), supplierNames()]);
  const [docs, linked] = await Promise.all([
    orderCollection.find().sort({ updatedAt: -1 }).limit(500).toArray(),
    receiptCollection
      .find({ purchaseOrderRef: { $ne: null } })
      .project<{ ref: string; purchaseOrderRef: string; receivedDate: string; receiptNo: string }>({
        ref: 1,
        purchaseOrderRef: 1,
        receivedDate: 1,
        receiptNo: 1,
      })
      .toArray(),
  ]);
  return docs.map((doc) => toOrder(doc, names, linked.filter((receipt) => receipt.purchaseOrderRef === doc.ref)));
}

export async function findOrder(ref: string): Promise<PurchaseOrder | null> {
  const [orderCollection, receiptCollection, names] = await Promise.all([orders(), receipts(), supplierNames()]);
  const doc = await orderCollection.findOne({ ref });
  if (!doc) return null;
  const linked = await receiptCollection
    .find({ purchaseOrderRef: ref })
    .sort({ createdAt: 1 })
    .project<{ ref: string; receivedDate: string; receiptNo: string }>({ ref: 1, receivedDate: 1, receiptNo: 1 })
    .toArray();
  return toOrder(doc, names, linked);
}

async function assertSupplierInUse(ref: string) {
  const supplier = await findSupplier(ref);
  if (!supplier) throw new InputError("That supplier is no longer on file.");
  if (!supplier.active) throw new InputError(`${supplier.name} is marked as no longer used.`);
  return supplier;
}

export async function createOrder(input: PurchaseOrderInput, origin: "typed" | "low-stock" = "typed"): Promise<string> {
  await assertSupplierInUse(input.supplierRef);
  await assertPurposes(input.lines);
  const { userId } = await verifySession();
  const collection = await orders();
  const now = new Date();
  return insertWithRef(collection, "PO-", 1001, (ref) =>
    collection.insertOne({
      ref,
      supplierRef: input.supplierRef,
      status: "Draft",
      lines: input.lines.map((line) => ({ ...line, qtyReceived: 0 })),
      notes: input.notes,
      requestDate: input.requestDate || null,
      deliveryDate: input.deliveryDate || null,
      origin,
      createdBy: userId,
      createdAt: now,
      updatedAt: now,
    }),
  );
}

/**
 * Lines can change until the first delivery against them. After that the
 * order is the record of what arrived against what was asked for, and only
 * its notes and request date move.
 */
export async function updateOrder(ref: string, input: PurchaseOrderInput): Promise<void> {
  const collection = await orders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled" || doc.status === "Received") {
    throw new InputError(`${ref} is ${doc.status.toLowerCase()} and can no longer be changed.`);
  }
  const anyReceived = doc.lines.some((line) => line.qtyReceived > 0);
  if (anyReceived) {
    await collection.updateOne(
      { ref },
      { $set: { notes: input.notes, requestDate: input.requestDate || null, updatedAt: new Date() } },
    );
    return;
  }
  if (input.supplierRef !== doc.supplierRef) await assertSupplierInUse(input.supplierRef);
  await assertPurposes(input.lines);
  await collection.updateOne(
    { ref },
    {
      $set: {
        supplierRef: input.supplierRef,
        lines: input.lines.map((line) => ({ ...line, qtyReceived: 0 })),
        notes: input.notes,
        requestDate: input.requestDate || null,
        deliveryDate: input.deliveryDate || null,
        updatedAt: new Date(),
      },
    },
  );
}

/**
 * Records that an order has arrived: every part still to come is received on
 * the delivery date, through a receipt made for the order, so the parts go
 * into Inventory and the supplier's price book exactly as receiving did. The
 * order ends Received. One step: there is no separate ordering or receiving.
 */
export async function recordDelivery(
  ref: string,
  delivery: { deliveryDate: string; poNumber: string; receiptNo: string; notes: string },
  stocked: boolean,
): Promise<string> {
  const collection = await orders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Cancelled" || doc.status === "Received") {
    throw new InputError(`${ref} is ${doc.status.toLowerCase()} already.`);
  }
  await assertSupplierInUse(doc.supplierRef);
  // Checked before anything is written, so a refusal leaves the order as it was.
  if (stocked && !delivery.poNumber.trim()) throw new InputError("Enter the PO No. these parts were bought on.");
  const toCome = doc.lines.filter((line) => outstanding(line) > 0);
  if (toCome.length === 0) throw new InputError(`Every part on ${ref} has arrived already.`);
  const unpriced = toCome.find((line) => line.expectedCostCents <= 0);
  if (unpriced) throw new InputError(`${unpriced.description}: enter what it cost before recording the delivery.`);
  await assertPurposes(toCome);

  // Receiving needs an order that has been placed; a delivery recorded
  // straight away was placed on its request date.
  const placedOn = doc.requestDate || delivery.deliveryDate;
  await collection.updateOne(
    { ref },
    {
      $set: {
        ...(doc.status === "Draft" ? { status: "Ordered" as const, orderedAt: new Date(`${placedOn}T12:00:00+08:00`) } : {}),
        deliveryDate: delivery.deliveryDate,
        updatedAt: new Date(),
      },
    },
  );

  return receiveGoods(
    {
      supplierRef: doc.supplierRef,
      purchaseOrderRef: ref,
      receiptNo: delivery.receiptNo,
      poNumber: delivery.poNumber,
      receivedDate: delivery.deliveryDate,
      notes: delivery.notes,
      lines: toCome.map((line) => ({
        id: newLineId(),
        orderLineId: line.id,
        description: line.description,
        sku: line.sku,
        unit: line.unit,
        qty: outstanding(line),
        unitCostCents: line.expectedCostCents,
        expectedCostCents: line.expectedCostCents,
        purpose: purposeOf(line),
        discount: line.discount ?? null,
      })),
    },
    stocked,
  );
}

/** Only an order nothing has arrived against can be cancelled; after a delivery it is closed short instead. */
export async function cancelOrder(ref: string): Promise<void> {
  const collection = await orders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.lines.some((line) => line.qtyReceived > 0)) {
    throw new InputError("Goods have already arrived against this order. Close the rest instead.");
  }
  if (doc.status === "Cancelled") return;
  await collection.updateOne({ ref }, { $set: { status: "Cancelled", updatedAt: new Date() } });
}

/** Gives up on what has not arrived. The order keeps its short quantities as the record. */
export async function closeOrderShort(ref: string): Promise<void> {
  const collection = await orders();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status !== "Partly received") throw new InputError("Only a partly received order can be closed short.");
  await collection.updateOne({ ref }, { $set: { status: "Received", closedShort: true, updatedAt: new Date() } });
}

// ---- Receipts ---------------------------------------------------------------------

export async function listReceipts(): Promise<Receipt[]> {
  const [collection, names] = await Promise.all([receipts(), supplierNames()]);
  const docs = await collection.find().sort({ createdAt: -1 }).limit(500).toArray();
  return docs.map((doc) => toReceipt(doc, names));
}

export async function findReceipt(ref: string): Promise<Receipt | null> {
  const [collection, names] = await Promise.all([receipts(), supplierNames()]);
  const doc = await collection.findOne({ ref });
  return doc ? toReceipt(doc, names) : null;
}

/** Another receipt with the same supplier receipt number, so a receipt is not entered twice. */
export async function findDuplicateReceipt(supplierRef: string, receiptNo: string, exceptRef?: string): Promise<string | null> {
  if (!receiptNo.trim()) return null;
  const collection = await receipts();
  const doc = await collection.findOne({ supplierRef, receiptNo: receiptNo.trim(), ...(exceptRef ? { ref: { $ne: exceptRef } } : {}) });
  return doc?.ref ?? null;
}

/**
 * Records goods received and posts them. Validation against the order (the
 * supplier matches, nothing arrives beyond what is outstanding) happens before
 * anything is written; the receipt is then stored as Posting and each line
 * posted in turn by `postReceipt`.
 */
export async function receiveGoods(input: ReceiptInput, stocked: boolean): Promise<string> {
  const supplier = await findSupplier(input.supplierRef);
  if (!supplier) throw new InputError("That supplier is no longer on file.");

  if (stocked && !input.poNumber.trim()) {
    throw new InputError("Enter the PO No. these goods were bought on.");
  }

  if (input.purchaseOrderRef) {
    const orderCollection = await orders();
    const order = await orderCollection.findOne({ ref: input.purchaseOrderRef });
    if (!order) throw new InputError(`${input.purchaseOrderRef} is no longer on file.`);
    if (order.supplierRef !== input.supplierRef) throw new InputError(`${order.ref} is with a different supplier.`);
    if (order.status === "Draft") throw new InputError(`Mark ${order.ref} as ordered before receiving against it.`);
    if (order.status === "Cancelled" || order.status === "Received") {
      throw new InputError(`${order.ref} is ${order.status.toLowerCase()}; receive without an order instead.`);
    }
    for (const line of input.lines) {
      if (!line.orderLineId) continue;
      const ordered = order.lines.find((entry) => entry.id === line.orderLineId);
      if (!ordered) throw new InputError(`A line no longer matches ${order.ref}. Reload and try again.`);
      if (line.qty > outstanding(ordered)) {
        throw new InputError(`${ordered.description}: only ${outstanding(ordered)} still to come on ${order.ref}.`);
      }
    }
  }

  await assertPurposes(input.lines);
  const { userId } = await verifySession();
  const collection = await receipts();
  const ref = await insertWithRef(collection, "GR-", 1001, (next) =>
    collection.insertOne({
      ref: next,
      supplierRef: input.supplierRef,
      purchaseOrderRef: input.purchaseOrderRef,
      receiptNo: input.receiptNo,
      ...(input.poNumber ? { poNumber: input.poNumber } : {}),
      receivedDate: input.receivedDate,
      lines: input.lines.map((line) => ({ ...line, purpose: tidyPurpose(purposeOf(line)), moveRef: null, batchRef: null })),
      status: "Posting",
      stocked,
      notes: input.notes,
      createdBy: userId,
      createdAt: new Date(),
    }),
  );
  await postReceipt(ref);
  return ref;
}

/**
 * Posts each line not yet posted: stock in (opening its batch) when it is for
 * the shelf, the order line's received quantity, the supplier's cost. A part
 * for a job or the shop never goes on the shelf; its job order reads its cost
 * from here. A line records its movement
 * the moment it is in stock, so running this again after an interruption
 * picks up where it stopped and never adds stock twice.
 */
export async function postReceipt(ref: string): Promise<void> {
  const [collection, orderCollection] = await Promise.all([receipts(), orders()]);
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.status === "Posted") return;
  const supplier = await findSupplier(doc.supplierRef);
  if (!supplier) throw new InputError("That supplier is no longer on file.");

  // One poster at a time: a double click, or two people pressing Finish
  // posting at once, must not put the same goods in twice. The lock lapses
  // on its own, so a crashed request does not hold the receipt for ever.
  const now = new Date();
  const claimed = await collection.updateOne(
    { ref, status: "Posting", $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }] },
    { $set: { lockedUntil: new Date(now.getTime() + 120_000) } },
  );
  if (claimed.matchedCount === 0) {
    throw new InputError(`${ref} is being posted already. Reload in a moment.`);
  }

  try {
    const documentRef = [doc.ref, doc.receiptNo && `No. ${doc.receiptNo}`, doc.purchaseOrderRef]
      .filter(Boolean)
      .join(" · ");

    for (const line of doc.lines) {
      if (line.moveRef) continue;
      let sku = line.sku;

      const purpose = purposeOf(line);
      if (doc.stocked && goesToStock(line)) {
        // By SKU when linked, which always finds the item; by name for a new
        // one, which creates it on first receipt.
        const move = await recordStockMove({
          name: sku ?? line.description,
          kind: "in",
          quantity: line.qty,
          reason: "Goods received",
          documentRef,
          poNumber: doc.poNumber ?? "",
          party: supplier.name,
          unitAmountCents: line.unitCostCents,
        });
        sku = move.sku;
        await collection.updateOne(
          { ref },
          {
            $set: {
              "lines.$[l].moveRef": move.ref,
              "lines.$[l].batchRef": move.batches[0]?.batchRef ?? null,
              "lines.$[l].sku": move.sku,
            },
          },
          { arrayFilters: [{ "l.id": line.id }] },
        );
      } else {
        // Nothing for the shelf: the line is posted when its cost is recorded.
        await collection.updateOne(
          { ref },
          { $set: { "lines.$[l].moveRef": "cost-only" } },
          { arrayFilters: [{ "l.id": line.id }] },
        );
      }

      if (doc.purchaseOrderRef && line.orderLineId) {
        await orderCollection.updateOne(
          { ref: doc.purchaseOrderRef },
          { $inc: { "lines.$[l].qtyReceived": line.qty }, $set: { updatedAt: new Date() } },
          { arrayFilters: [{ "l.id": line.orderLineId }] },
        );
      }

      await recordCost({
        supplierRef: doc.supplierRef,
        description: line.description,
        sku,
        unit: line.unit,
        costCents: line.unitCostCents,
        source: "purchase",
        documentRef,
      });

      if (purpose.use === "job" && purpose.jobOrderRef) {
        await logJobEvent(
          purpose.jobOrderRef,
          "purchase",
          `Bought ${purchaseWording({ ...line, supplierName: supplier.name, poNumber: doc.poNumber ?? "", receiptNo: doc.receiptNo })}${
            purpose.jobLineId ? "" : ", not on the DR yet"
          }.`,
        );
      }
    }

    if (doc.purchaseOrderRef) {
      const order = await orderCollection.findOne({ ref: doc.purchaseOrderRef });
      if (order && order.status !== "Cancelled" && !order.closedShort) {
        await orderCollection.updateOne(
          { ref: order.ref },
          { $set: { status: receivedStatus(order.lines), updatedAt: new Date() } },
        );
      }
    }

    await collection.updateOne({ ref }, { $set: { status: "Posted", postedAt: new Date() }, $unset: { lockedUntil: "" } });
  } catch (error) {
    // Let a retry in at once rather than after the lock lapses.
    await collection.updateOne({ ref }, { $unset: { lockedUntil: "" } });
    throw error;
  }
}

/**
 * Takes back a part entered for a job or the shop by mistake, so it can be
 * entered again. Refused once it is on a purchase order, in stock, or billed
 * in Finance: those records are corrected where they are kept. The supplier's
 * price book keeps the cost until the next purchase replaces it.
 */
export async function removePurchase(ref: string, lineId: string): Promise<string | null> {
  const { collection, doc, line } = await correctable(ref, lineId);

  await collection.updateOne({ ref }, { $pull: { lines: { id: lineId } } });
  await collection.deleteOne({ ref, lines: { $size: 0 } });

  const jobRef = line.purpose?.use === "job" ? line.purpose.jobOrderRef : null;
  if (jobRef) {
    // Ticked again when it is entered again.
    if (line.purpose?.jobLineId) await setJobLinesChecked(jobRef, [line.purpose.jobLineId], false);
    const supplier = await findSupplier(doc.supplierRef);
    await logJobEvent(
      jobRef,
      "purchase",
      `Entry removed: ${purchaseWording({ ...line, supplierName: supplier?.name ?? doc.supplierRef, poNumber: doc.poNumber ?? "", receiptNo: doc.receiptNo })}.`,
    );
  }
  return jobRef;
}

/** Corrects what a part on a supplier's invoice cost, on the same terms as removing it. The price book follows. */
export async function savePurchaseCost(ref: string, lineId: string, listCents: number, less: string): Promise<string | null> {
  const { collection, doc, line } = await correctable(ref, lineId);
  const discount = readDiscount(listCents, less);
  if (discount === undefined) throw new InputError(`${line.description}: the discount must be an amount or a percentage below the price.`);
  const unitCostCents = netCost(listCents, discount);
  await collection.updateOne(
    { ref },
    { $set: { "lines.$[l].unitCostCents": unitCostCents, "lines.$[l].discount": discount } },
    { arrayFilters: [{ "l.id": lineId }] },
  );
  if (unitCostCents !== line.unitCostCents) {
    await recordCost({
      supplierRef: doc.supplierRef,
      description: line.description,
      sku: line.sku,
      unit: line.unit,
      costCents: unitCostCents,
      source: "purchase",
      documentRef: [doc.ref, doc.receiptNo && `No. ${doc.receiptNo}`].filter(Boolean).join(" · "),
    });
  }
  const jobRef = line.purpose?.use === "job" ? line.purpose.jobOrderRef : null;
  if (jobRef) {
    await logJobEvent(
      jobRef,
      "purchase",
      `${line.description}: cost ${formatPeso(lineTotal({ qty: line.qty, unitCostCents }))}${
        discount ? ` (${discountLabel(discount)} each)` : ""
      }, was ${formatPeso(lineTotal(line))}.`,
    );
  }
  return jobRef;
}

/**
 * Changes who a part was bought from and on what PO and invoice, when it is
 * ticked again on its job order, and ticks it. Left as they were, it is only
 * ticked, so a billed part can be. Changed, it is on the same terms as
 * removing it. Other parts on the same receipt keep theirs: the part moves to
 * a receipt of its own. A repeated invoice number comes back to confirm.
 */
export async function savePurchaseDetails(
  ref: string,
  lineId: string,
  input: PurchaseDetailsInput,
  confirmedDuplicate: boolean,
): Promise<{ jobRef: string | null; duplicateOf: string | null; addedSupplier: string | null }> {
  const collection = await receipts();
  const found = await collection.findOne({ ref });
  const purpose = found?.lines.find((entry) => entry.id === lineId)?.purpose;
  if (!found || !purpose) throw new InputError("That entry is no longer on file. Reload the page.");
  const jobRef = purpose.use === "job" ? purpose.jobOrderRef : null;
  const tick = async () => {
    if (jobRef && purpose.jobLineId) await setJobLinesChecked(jobRef, [purpose.jobLineId], true);
  };

  const known = await findSupplierByName(input.supplierName);
  const sameSupplier = known?.ref === found.supplierRef;
  const sameInvoice = sameSupplier && input.receiptNo === found.receiptNo;
  const samePo = input.poNumber === (found.poNumber ?? "");
  if (sameInvoice && samePo) {
    await tick();
    return { jobRef, duplicateOf: null, addedSupplier: null };
  }

  const { doc, line } = await correctable(ref, lineId);
  const poProblem = input.poNumber && !samePo ? poNumberProblem(input.poNumber) : null;
  if (poProblem) throw new InputError(poProblem);
  if (known && !sameInvoice && !confirmedDuplicate) {
    const duplicateOf = await findDuplicateReceipt(known.ref, input.receiptNo, ref);
    if (duplicateOf) return { jobRef, duplicateOf, addedSupplier: null };
  }

  const { ref: supplierRef, added } = await ensureSupplier(input.supplierName);
  let savedRef = ref;
  if (doc.lines.length === 1) {
    await collection.updateOne(
      { ref },
      {
        $set: { supplierRef, receiptNo: input.receiptNo, ...(input.poNumber ? { poNumber: input.poNumber } : {}) },
        ...(input.poNumber ? {} : { $unset: { poNumber: "" } }),
      },
    );
  } else {
    const { userId } = await verifySession();
    const now = new Date();
    savedRef = await insertWithRef(collection, "GR-", 1001, (next) =>
      collection.insertOne({
        ref: next,
        supplierRef,
        purchaseOrderRef: null,
        receiptNo: input.receiptNo,
        ...(input.poNumber ? { poNumber: input.poNumber } : {}),
        receivedDate: doc.receivedDate,
        lines: [line],
        status: "Posted",
        stocked: doc.stocked,
        notes: "",
        createdBy: userId,
        createdAt: now,
        postedAt: now,
      }),
    );
    await collection.updateOne({ ref }, { $pull: { lines: { id: lineId } } });
  }

  // The new supplier's price book has it; the other keeps its cost until the next purchase, as when an entry is removed.
  if (!sameSupplier) {
    await recordCost({
      supplierRef,
      description: line.description,
      sku: line.sku,
      unit: line.unit,
      costCents: line.unitCostCents,
      source: "purchase",
      documentRef: [savedRef, input.receiptNo && `No. ${input.receiptNo}`].filter(Boolean).join(" · "),
    });
  }
  await tick();
  if (jobRef) {
    const before = await findSupplier(doc.supplierRef);
    const was = purchaseWording({ ...line, supplierName: before?.name ?? doc.supplierRef, poNumber: doc.poNumber ?? "", receiptNo: doc.receiptNo });
    const is = purchaseWording({ ...line, supplierName: known?.name ?? input.supplierName, poNumber: input.poNumber, receiptNo: input.receiptNo });
    await logJobEvent(jobRef, "purchase", `Changed to ${is}, was ${was}.`);
  }
  return { jobRef, duplicateOf: null, addedSupplier: added ? input.supplierName : null };
}

/** A purchase entered on a job order that may still change, or the reason it may not. */
async function correctable(ref: string, lineId: string) {
  const collection = await receipts();
  const doc = await collection.findOne({ ref });
  const line = doc?.lines.find((entry) => entry.id === lineId);
  if (!doc || !line) throw new InputError("That entry is no longer on file.");
  if (doc.status !== "Posted" || !line.moveRef) throw new InputError(`${ref} is still being posted.`);
  if (line.batchRef) throw new InputError(`${line.description} went into stock, so it is corrected on Inventory.`);
  if (doc.purchaseOrderRef) throw new InputError(`${line.description} is on ${doc.purchaseOrderRef}, which keeps what was ordered.`);
  const billCollection = await bills();
  const bill = await billCollection.findOne({ $or: [{ receiptRef: ref }, { moreReceiptRefs: ref }, { voidedReceiptRef: ref }] });
  if (bill) throw new InputError(`${ref} is billed in Finance as ${bill.ref}, so it can no longer change here.`);
  return { collection, doc, line };
}

// ---- Restocking ---------------------------------------------------------------------

/** Low-stock items, how many to order and from whom. */
export async function listRestockSuggestions(): Promise<RestockSuggestion[]> {
  const [stock, supplierItems, orderCollection, supplierCollection] = await Promise.all([
    listInventory(),
    listSupplierItems(),
    orders(),
    suppliers(),
  ]);
  const [open, supplierDocs] = await Promise.all([
    orderCollection.find({ status: { $in: OPEN_STATUSES } }).toArray(),
    supplierCollection.find({}).project<{ ref: string; active: boolean }>({ ref: 1, active: 1 }).toArray(),
  ]);
  const active = new Map(supplierDocs.map((doc) => [doc.ref, doc.active]));

  const onOrder = new Map<string, number>();
  for (const order of open) {
    for (const line of order.lines) {
      if (line.sku) onOrder.set(line.sku, (onOrder.get(line.sku) ?? 0) + outstanding(line));
    }
  }

  const sources = new Map<string, { supplierRef: string; supplierName: string; description: string; costCents: number; active: boolean }>();
  for (const group of compareParts(supplierItems)) {
    if (!group.sku) continue;
    // A supplier the shop stopped using is passed over when another sells the part.
    const usable = { ...group, entries: group.entries.filter((entry) => active.get(entry.supplierRef) !== false) };
    const pick = planningCost(usable.entries.length > 0 ? usable : group);
    if (!pick) continue;
    sources.set(group.sku, {
      supplierRef: pick.supplierRef,
      supplierName: pick.supplierName,
      description: pick.description,
      costCents: pick.costCents,
      active: active.get(pick.supplierRef) !== false,
    });
  }
  return planRestock({ items: stock, onOrder, sources });
}

/**
 * Drafts one order per supplier for the chosen low-stock items. Drafts only:
 * a person places each with the supplier and records the delivery once the
 * parts arrive.
 */
export async function draftRestockOrders(skus: string[]): Promise<string[]> {
  const suggestions = (await listRestockSuggestions()).filter(
    (entry) => skus.includes(entry.sku) && !entry.skipped && entry.supplierRef,
  );
  const bySupplier = new Map<string, RestockSuggestion[]>();
  for (const entry of suggestions) {
    bySupplier.set(entry.supplierRef!, [...(bySupplier.get(entry.supplierRef!) ?? []), entry]);
  }
  const created: string[] = [];
  for (const [supplierRef, entries] of bySupplier) {
    created.push(
      await createOrder(
        {
          supplierRef,
          notes: "Drafted from low stock.",
          requestDate: "",
          deliveryDate: "",
          lines: entries.map((entry) => ({
            id: newLineId(),
            description: entry.description,
            sku: entry.sku,
            unit: entry.unit,
            qtyOrdered: entry.qty,
            expectedCostCents: entry.costCents ?? 0,
            purpose: FOR_STOCK,
          })),
        },
        "low-stock",
      ),
    );
  }
  return created;
}

/**
 * Purchases that never went on the shelf, as day totals: parts for a job or
 * the shop, and everything when the business has no Inventory. Parts that
 * went into stock are already in `purchasesByMonth` through their movements,
 * so they are left out here to avoid counting a purchase twice.
 */
export async function costOnlyReceiptTotals(): Promise<{ dateKey: string; cents: number }[]> {
  const collection = await receipts();
  const docs = await collection.find({ status: "Posted" }).toArray();
  return docs
    .map((doc) => ({
      dateKey: doc.receivedDate,
      cents: doc.lines
        // Not in a batch, so not in a movement either.
        .filter((line) => !line.batchRef)
        .reduce((sum, line) => sum + lineTotal(line), 0),
    }))
    .filter((day) => day.cents > 0);
}
