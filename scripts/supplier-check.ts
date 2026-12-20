/**
 * Suppliers and stock batches rehearsal.
 *
 *   npm run supplier:check
 *
 * Part one proves the batch arithmetic: stock is drawn from the batch chosen, a
 * draw that spans batches costs each part at its own batch's price, stock on
 * hand is valued batch by batch, and a stock in opens its batch at the right
 * cost.
 *
 * Part two makes sure the batch indexes exist on the configured database (a
 * no-op when they do), proves the unique ref makes the opening-stock
 * conversion safe to repeat, and then reads every business's stock and
 * reports any item whose level disagrees with its batches. That last part
 * only reads; an item with no batches yet is converted the first time
 * someone opens Inventory, so it is listed separately rather than as drift.
 *
 * Not reached here: the DAL needs a signed-in session, so recording movements
 * through the screens is checked in the browser.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { STOCK_BATCH_INDEXES } from "@/lib/data/inventory";
import {
  PO_NUMBER_MAX,
  cleanPoNumber,
  filterPoLines,
  groupPoStock,
  isSameDay,
  movedToday,
  poColumn,
  poLines,
  receivedToday,
  poNumberProblem,
  requiresPoNumber,
} from "@/lib/inventory";
import { SUPPLIER_INDEXES } from "@/lib/data/suppliers";
import {
  addDaysToKey,
  outstanding,
  planRestock,
  receiptVariance,
  receivedStatus,
  variancePercent,
} from "@/lib/purchasing";
import { changePercent, compareParts, describeAge, planningCost, supplierNameKey } from "@/lib/suppliers";
import type { InventoryItem, StockBatch, StockMove, SupplierItem } from "@/types";
import {
  batchSourceFor,
  batchValue,
  drawCost,
  incomingUnitCost,
  planDraw,
  repick,
  startingPicks,
  stockChoices,
  togglePick,
} from "@/lib/inventory-batches";

// ---- Part one: batch arithmetic ------------------------------------------------

const batches = [
  { ref: "BT-1003", remaining: 10, unitCostCents: 54_000, label: "PO 37415" },
  { ref: "BT-1001", remaining: 4, unitCostCents: 50_000, label: "PO 37321" },
  { ref: "BT-1002", remaining: 0, unitCostCents: 47_000, label: "PO 37400" },
];
const take = (batchRef: string, quantity: number) => ({ batchRef, quantity });

assert.match(planDraw(batches, 1).problem ?? "", /from 2 deliveries\. Choose/, "with two on hand, none is chosen for the person");
assert.deepEqual(
  planDraw(batches, 2, [take("BT-1003", 2)]).draws,
  [{ batchRef: "BT-1003", quantity: 2, unitCostCents: 54_000 }],
  "the newer one, when it is the one chosen",
);

const draw = planDraw(batches, 6, [take("BT-1001", 4), take("BT-1003", 2)]);
assert.deepEqual(draw.draws, [
  { batchRef: "BT-1001", quantity: 4, unitCostCents: 50_000 },
  { batchRef: "BT-1003", quantity: 2, unitCostCents: 54_000 },
]);
assert.equal(draw.short, 0);
assert.equal(drawCost(draw.draws), 4 * 50_000 + 2 * 54_000, "a draw across batches costs each part at its own price");

for (const [why, quantity, picks] of [
  ["more than it has left is refused, never topped up from another", 5, [take("BT-1001", 5)]],
  ["the same batch twice counts together", 6, [take("BT-1001", 3), take("BT-1001", 3)]],
  ["a used-up batch is refused", 1, [take("BT-1002", 1)]],
  ["so is one of another part", 1, [take("BT-2000", 1)]],
  ["fewer chosen than needed", 3, [take("BT-1003", 2)]],
  ["more chosen than needed", 1, [take("BT-1003", 2)]],
  ["a part of a unit", 1, [take("BT-1003", 0.5), take("BT-1001", 0.5)]],
  ["a negative pick cannot put units in", 2, [take("BT-1003", 3), take("BT-1001", -1)]],
] as const) {
  const plan = planDraw(batches, quantity, [...picks]);
  assert.ok(plan.problem, why);
  assert.deepEqual(plan.draws, [], why);
}

const one = batches.slice(1);
assert.deepEqual(planDraw(one, 3).draws, [{ batchRef: "BT-1001", quantity: 3, unitCostCents: 50_000 }], "the only batch on hand needs no choosing");
assert.equal(planDraw(one, 6).short, 2, "what it cannot cover is reported, not invented");
assert.deepEqual(planDraw([], 2), { draws: [], short: 2, problem: null });

const delivery = (ref: string, poNumber: string, receivedAt: string, remaining: number, supplier = "Sanden"): StockBatch => ({
  ref, sku: "SKU-1", source: poNumber ? "goods-received" : "opening", receivedDay: receivedAt, receivedAt, quantityReceived: 9,
  remaining, unitCostCents: 100, supplier, documentRef: "", poNumber,
});
const choices = stockChoices([
  delivery("BT-1", "", "2026-09-01", 2, "Not recorded"),
  delivery("BT-2", "37321", "2026-09-02", 5),
  delivery("BT-3", "37415", "2026-09-03", 0),
]);
assert.deepEqual(
  choices.map((choice) => choice.label),
  ["PO 37321 · Sanden · 2026-09-02", "Opening stock · 2026-09-01"],
  "newest first, by PO, without used-up ones",
);
const [newer, older] = choices;
assert.deepEqual(startingPicks(choices, 1, null), [], "nothing is ticked for the person");
assert.deepEqual(startingPicks(choices, 1, "BT-1"), [take("BT-1", 1)], "but what was chosen when quoted is");
assert.deepEqual(startingPicks([newer], 3, null), [take("BT-2", 3)], "and the only one there is");
assert.deepEqual(startingPicks([newer], 3, "BT-1"), [], "never one in place of the one chosen");
assert.deepEqual(togglePick([take("BT-1", 1)], newer, 1), [take("BT-2", 1)], "covered already, so ticking another changes to it");
assert.deepEqual(togglePick([take("BT-1", 2)], newer, 4), [take("BT-1", 2), take("BT-2", 2)], "not covered yet, so it gives the rest");
assert.deepEqual(togglePick([take("BT-1", 2)], older, 4), [], "ticked again, it is let go");
assert.deepEqual(repick([take("BT-1", 0)], choices, 4), [take("BT-1", 2)], "a new quantity takes what the batch has");
assert.deepEqual(repick([take("BT-1", 2), take("BT-2", 2)], choices, 1), [take("BT-1", 1)], "and lets go what is no longer needed");

const value = batchValue(batches);
assert.equal(value.onHand, 14);
assert.equal(value.valueCents, 4 * 50_000 + 10 * 54_000, "valued batch by batch");
assert.equal(value.averageCents, Math.round((4 * 50_000 + 10 * 54_000) / 14));
assert.equal(batchValue([]).averageCents, null, "no stock, no average");

assert.equal(incomingUnitCost("Goods received", 60_000, 50_000), 60_000, "goods received carries the cost paid");
assert.equal(incomingUnitCost("Customer return", 90_000, 50_000), 50_000, "a return's amount is a credit, so it comes back at the average");
assert.equal(incomingUnitCost("Transfer in", 0, 50_000), 50_000, "an internal move comes in at the average");
assert.equal(batchSourceFor("Goods received"), "goods-received");
assert.equal(batchSourceFor("Cycle count correction"), "count-correction");

assert.equal(requiresPoNumber("Goods received"), true, "goods bought need their PO No.");
assert.equal(requiresPoNumber("Transfer in"), false, "an internal move was never bought");
assert.equal(requiresPoNumber("Customer return"), false);
assert.notEqual(poNumberProblem("   "), null, "a blank PO No. is refused");
assert.notEqual(poNumberProblem("9".repeat(PO_NUMBER_MAX + 1)), null, "an overlong PO No. is refused");
assert.equal(poNumberProblem("37339-40"), null, "a booklet range is accepted as written");
assert.equal(cleanPoNumber("  37345   A "), "37345 A");

const poStock = groupPoStock([
  { poNumber: "", remaining: 2 },
  { poNumber: "37321", remaining: 3 },
  { poNumber: "37415", remaining: 0 },
  { poNumber: " 37321 ", remaining: 1 },
  { poNumber: "37415", remaining: 5 },
]);
assert.deepEqual(
  poStock,
  [
    { poNumber: "", remaining: 2 },
    { poNumber: "37321", remaining: 4 },
    { poNumber: "37415", remaining: 5 },
  ],
  "units left per PO, oldest first, used-up batches left out",
);
const column = poColumn({ poStock, unit: "pcs" });
assert.equal(column.label, "No PO", "stock bought without a PO is named as such, not hidden");
assert.equal(column.missing, true);
assert.equal(column.more, 2);
assert.equal(column.detail, "No PO · 2 pcs left\nPO 37321 · 4 pcs left\nPO 37415 · 5 pcs left");
assert.equal(poColumn({ poStock: poStock.slice(1), unit: "pcs" }).label, "37321", "the earliest PO comes first");
assert.equal(poColumn({ poStock: [], unit: "pcs" }).label, "—", "nothing on hand, no PO");

{
  const item = (sku: string, name: string, status: InventoryItem["status"]): InventoryItem => ({
    sku, businessId: "B", name, category: "Filters", icon: "layers", onHand: 0, target: 0, reorder: 0, unit: "pcs",
    location: "", supplier: "Sanden", unitCostCents: 15_500, valueCents: 0, openBatches: 0,
    poStock: [], status, updated: "", updatedAt: "",
  });
  const lot = (ref: string, sku: string, poNumber: string, remaining: number, day: string): StockBatch => ({
    ref, sku, source: poNumber ? "goods-received" : "opening", receivedDay: day, receivedAt: `2026-10-${day}T02:00:00Z`,
    quantityReceived: 5, remaining, unitCostCents: 15_500, supplier: "Sanden", documentRef: `Inv. ${ref}`, poNumber,
  });
  const lines = poLines(
    [item("A", "Oil filter C-415", "In stock"), item("B", "Oil filter C-110", "In stock"), item("C", "ATF T-IV", "Out of stock")],
    [
      lot("BT-1", "B", "37332", 0, "03"),
      lot("BT-2", "B", "37415", 3, "15"),
      lot("BT-3", "A", "37415", 4, "15"),
      lot("BT-4", "B", "37479", 5, "22"),
      lot("OPEN-A", "A", "", 2, "01"),
      lot("BT-5", "A", "37339-40", 1, "05"),
    ],
  );
  assert.deepEqual(
    lines.map((line) => `${line.kind}:${line.poNumber}:${line.item.sku}`),
    ["po:37479:B", "po:37415:B", "po:37415:A", "po:37339-40:A", "no-po::A", "empty::C"],
    "newest PO first, items A to Z within a PO, then stock with no PO, then items with nothing on hand; used-up lots left out",
  );
  assert.equal(lines[0].valueCents, 5 * 15_500, "a line is valued at its own lot's cost");
  assert.deepEqual(
    filterPoLines(lines, { search: "37415" }).map((line) => line.key),
    ["BT-2", "BT-3"],
    "a PO No. finds that PO's lines only, not the other lots of the same items",
  );
  assert.equal(filterPoLines(lines, { status: "Out of stock" }).length, 1, "an item with nothing on hand stays listed");

  // Today: the deliveries received on the day, never the empty rows.
  const day = new Date("2026-10-15T12:00:00");
  const sameDay = (iso: string) => new Date(iso).toDateString() === day.toDateString();
  assert.deepEqual(
    receivedToday(lines, day).map((line) => line.key),
    lines.filter((line) => line.kind !== "empty" && sameDay(line.receivedAt)).map((line) => line.key),
  );
  assert.equal(receivedToday(lines, day).every((line) => line.kind !== "empty"), true);
  const moved = movedToday(
    [item("A", "Oil filter C-415", "In stock"), item("B", "Oil filter C-110", "In stock")],
    [
      { sku: "A", occurredAt: new Date("2026-10-15T09:00:00").toISOString() },
      { sku: "B", occurredAt: new Date("2026-10-14T23:59:00").toISOString() },
    ] as StockMove[],
    day,
  );
  assert.deepEqual(moved.map((entry) => entry.sku), ["A"], "only items that moved on the day itself");
  assert.equal(isSameDay(new Date("2026-10-16T00:00:00").toISOString(), day), false, "midnight starts the next day");
}

console.log("✓ stock comes from the batch chosen, never one picked for the person; costs per batch; value batch by batch; incoming cost by reason; PO No. on goods bought");

// ---- Part one, continued: supplier costs ------------------------------------------

assert.equal(supplierNameKey("Davao Auto Parts, Inc."), supplierNameKey("davao  auto parts inc"), "one supplier however it is typed");

const entry = (ref: string, supplierName: string, costCents: number, extra: Partial<SupplierItem> = {}): SupplierItem => ({
  ref,
  supplierRef: `SP-${ref}`,
  supplierName,
  description: "Injector washer",
  sku: "SKU-1001",
  itemName: "Injector washer",
  unit: "pc",
  costCents,
  costSource: "typed",
  costDay: "",
  costUpdatedAt: "2026-09-01T00:00:00.000Z",
  costAgeDays: 30,
  preferred: false,
  ...extra,
});

const parts = compareParts([
  entry("1", "Supplier A", 50_000, { costUpdatedAt: "2026-09-20T00:00:00.000Z" }),
  entry("2", "Supplier B", 46_000, { costUpdatedAt: "2025-09-01T00:00:00.000Z", costAgeDays: 400 }),
  entry("3", "Supplier C", 52_000, { sku: null, description: "Turbo gasket" }),
  entry("4", "Supplier D", 51_000, { sku: null, description: "TURBO  GASKET!" }),
]);
assert.equal(parts.length, 2, "linked entries group by item, unlinked ones by wording");
const washer = parts.find((part) => part.sku === "SKU-1001")!;
assert.deepEqual(washer.entries.map((item) => item.supplierName), ["Supplier B", "Supplier A"], "cheapest first");
assert.equal(planningCost(washer)?.supplierName, "Supplier A", "with none preferred, the most recently confirmed cost is planned with, not a year-old cheap one");
const preferredWasher = compareParts([entry("1", "Supplier A", 50_000), entry("2", "Supplier B", 46_000, { preferred: true })])[0];
assert.equal(planningCost(preferredWasher)?.supplierName, "Supplier B", "a preferred supplier wins");

assert.equal(changePercent(50_000, 54_000), 8);
assert.equal(changePercent(50_000, 45_000), -10);
assert.equal(changePercent(null, 45_000), null, "a first cost is not a change");
assert.equal(describeAge(0), "today");
assert.equal(describeAge(21), "3 weeks old");
assert.equal(describeAge(95), "3 months old");

console.log("✓ supplier names match however typed; comparison groups; planning cost; change and age wording");

// ---- Part one, continued: purchase orders and receipts --------------------------------

assert.equal(outstanding({ qtyOrdered: 10, qtyReceived: 4 }), 6);
assert.equal(outstanding({ qtyOrdered: 10, qtyReceived: 12 }), 0, "an over-delivery never shows as negative outstanding");
assert.equal(receivedStatus([{ qtyOrdered: 10, qtyReceived: 0 }]), "Ordered");
assert.equal(receivedStatus([{ qtyOrdered: 10, qtyReceived: 10 }, { qtyOrdered: 4, qtyReceived: 1 }]), "Partly received");
assert.equal(receivedStatus([{ qtyOrdered: 10, qtyReceived: 10 }, { qtyOrdered: 4, qtyReceived: 4 }]), "Received");

assert.equal(
  receiptVariance([
    { qty: 10, unitCostCents: 54_000, expectedCostCents: 50_000 },
    { qty: 2, unitCostCents: 9_000, expectedCostCents: 10_000 },
    { qty: 5, unitCostCents: 7_000, expectedCostCents: null },
  ]),
  10 * 4_000 - 2 * 1_000,
  "variance counts only lines that had an expected cost",
);
assert.equal(variancePercent(54_000, 50_000), 8);
assert.equal(variancePercent(54_000, null), null);
assert.equal(addDaysToKey("2026-10-30", 5), "2026-11-04", "an expected date rolls over the month");

const restock = planRestock({
  items: [
    { sku: "SKU-1", name: "Washer", unit: "pc", onHand: 2, target: 20, reorder: 5 },
    { sku: "SKU-2", name: "Gasket", unit: "pc", onHand: 1, target: 10, reorder: 3 },
    { sku: "SKU-3", name: "Filter", unit: "pc", onHand: 3, target: 12, reorder: 4 },
    { sku: "SKU-4", name: "Belt", unit: "pc", onHand: 9, target: 10, reorder: 3 },
  ],
  onOrder: new Map([["SKU-3", 9]]),
  sources: new Map([
    ["SKU-1", { supplierRef: "SP-1", supplierName: "Supplier A", description: "Inj. washer", costCents: 50_000, active: true }],
    ["SKU-3", { supplierRef: "SP-1", supplierName: "Supplier A", description: "Oil filter", costCents: 30_000, active: true }],
  ]),
});
assert.deepEqual(restock.map((entry) => entry.sku), ["SKU-1", "SKU-3", "SKU-2"], "orderable first; an item above its reorder point is not listed");
assert.equal(restock[0].qty, 18, "back up to target");
assert.equal(restock[0].description, "Inj. washer", "ordered in the supplier's own wording");
assert.equal(restock[1].skipped, "9 already on order", "what is already coming is not ordered twice");
assert.equal(restock[2].skipped, "No supplier in the price book", "an item with no supplier is listed with the reason, not dropped");

console.log("✓ order status from deliveries; outstanding; receipt variance; restock quantities and suppliers");

// ---- Part two: the database -----------------------------------------------------

const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
const db = mongo.db(process.env.MONGODB_DB_NAME!);
const businessId = `SUPPLIER-CHECK-${randomUUID().slice(0, 8)}`;

try {
  for (const index of STOCK_BATCH_INDEXES) {
    await db.collection("stockBatches").createIndex(index.keys, index.options ?? {});
  }
  console.log(`✓ ${STOCK_BATCH_INDEXES.length} batch indexes present on ${process.env.MONGODB_DB_NAME}`);
  for (const index of SUPPLIER_INDEXES) {
    await db.collection(index.collection).createIndex(index.keys, index.options ?? {});
  }
  console.log(`✓ ${SUPPLIER_INDEXES.length} supplier indexes present`);

  const supplierCollection = db.collection("suppliers");
  await supplierCollection.insertOne({ businessId, ref: "SP-1001", nameKey: supplierNameKey("Davao Auto Parts") });
  await assert.rejects(
    supplierCollection.insertOne({ businessId, ref: "SP-1002", nameKey: supplierNameKey("DAVAO AUTO PARTS.") }),
    (error: { code?: number }) => error.code === 11000,
    "one supplier record per name",
  );
  const itemCollection = db.collection("supplierItems");
  await itemCollection.insertOne({ businessId, ref: "SI-1001", supplierRef: "SP-1001", key: "injector washer" });
  await assert.rejects(
    itemCollection.insertOne({ businessId, ref: "SI-1002", supplierRef: "SP-1001", key: "injector washer" }),
    (error: { code?: number }) => error.code === 11000,
    "one price-book entry per wording per supplier",
  );
  await itemCollection.insertOne({ businessId, ref: "SI-1003", supplierRef: "SP-2001", key: "injector washer" });
  console.log("✓ one supplier per name; one entry per wording per supplier, and other suppliers may sell the same part");

  // The writes receiving relies on: an order line's received quantity by its id, and the posting lock.
  const orderCollection = db.collection("purchaseOrders");
  await orderCollection.insertOne({
    businessId,
    ref: "PO-1001",
    lines: [
      { id: "a", qtyOrdered: 10, qtyReceived: 0 },
      { id: "b", qtyOrdered: 4, qtyReceived: 0 },
    ],
  });
  await orderCollection.updateOne(
    { businessId, ref: "PO-1001" },
    { $inc: { "lines.$[l].qtyReceived": 6 } },
    { arrayFilters: [{ "l.id": "a" }] },
  );
  const order = await orderCollection.findOne({ businessId, ref: "PO-1001" });
  assert.deepEqual(order?.lines.map((line: { qtyReceived: number }) => line.qtyReceived), [6, 0], "a delivery lands on its own line only");

  const receiptCollection = db.collection("receipts");
  await receiptCollection.insertOne({ businessId, ref: "GR-1001", status: "Posting" });
  const claim = () => {
    const now = new Date();
    return receiptCollection.updateOne(
      { businessId, ref: "GR-1001", status: "Posting", $or: [{ lockedUntil: { $exists: false } }, { lockedUntil: { $lte: now } }] },
      { $set: { lockedUntil: new Date(now.getTime() + 120_000) } },
    );
  };
  const [firstClaim, secondClaim] = await Promise.all([claim(), claim()]);
  assert.equal(firstClaim.modifiedCount + secondClaim.modifiedCount, 1, "two posters cannot post one receipt at once");
  console.log("✓ deliveries land on their own order line; one poster per receipt");

  // The conversion's own write, run twice at once: one opening batch results.
  const collection = db.collection("stockBatches");
  const opening = () =>
    collection.updateOne(
      { businessId, ref: "OPEN-SKU-1" },
      { $setOnInsert: { sku: "SKU-1", source: "opening", remaining: 5, quantityReceived: 5, unitCostCents: 100 } },
      { upsert: true },
    );
  const outcomes = await Promise.allSettled([opening(), opening()]);
  // A simultaneous pair may lose the race with a duplicate-key error; either way only one batch exists.
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") assert.equal((outcome.reason as { code?: number }).code, 11000);
  }
  await opening();
  assert.equal(await collection.countDocuments({ businessId }), 1, "converting twice leaves one opening batch");

  // The guarded decrement the stock out uses: the second taker of the last unit is refused.
  const take = () => collection.updateOne({ businessId, ref: "OPEN-SKU-1", remaining: { $gte: 5 } }, { $inc: { remaining: -5 } });
  const [first, second] = await Promise.all([take(), take()]);
  assert.equal(first.modifiedCount + second.modifiedCount, 1, "two takers cannot both empty a batch");
  console.log("✓ opening stock converts once; a batch cannot be over-drawn");

  // Read-only: every business's levels against their batches.
  const items = await db
    .collection("inventoryItems")
    .find({ businessId: { $not: /CHECK/ } }, { projection: { businessId: 1, sku: 1, name: 1, onHand: 1 } })
    .toArray();
  const sums = await db
    .collection("stockBatches")
    .aggregate([
      { $match: { businessId: { $not: /CHECK/ } } },
      { $group: { _id: { businessId: "$businessId", sku: "$sku" }, remaining: { $sum: "$remaining" } } },
    ])
    .toArray();
  const remaining = new Map(sums.map((row) => [`${row._id.businessId}:${row._id.sku}`, row.remaining as number]));

  const drift: string[] = [];
  let unconverted = 0;
  let matched = 0;
  for (const item of items) {
    const key = `${item.businessId}:${item.sku}`;
    if (!remaining.has(key)) {
      if (item.onHand > 0) unconverted += 1;
      continue;
    }
    if (remaining.get(key) === item.onHand) {
      matched += 1;
    } else {
      drift.push(`${item.businessId} ${item.sku} ${item.name}: level ${item.onHand}, batches ${remaining.get(key)}`);
    }
  }
  if (drift.length > 0) {
    console.log(`! ${drift.length} items disagree with their batches:`);
    for (const line of drift) console.log(`  ${line}`);
    process.exitCode = 1;
  } else {
    console.log(`✓ ${matched} ${matched === 1 ? "item matches its" : "items match their"} batches`);
  }
  if (unconverted > 0) {
    console.log(`  ${unconverted} stocked items have no batches yet; they convert when Inventory is next opened`);
  }
} finally {
  for (const name of ["stockBatches", "suppliers", "supplierItems", "supplierCosts", "purchaseOrders", "receipts"]) {
    await db.collection(name).deleteMany({ businessId });
  }
  await mongo.close();
}

console.log("✓ test records removed");
