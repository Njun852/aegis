/**
 * Costing rehearsal.
 *
 *   npm run costing:check
 *
 * Proves how DR numbers are read off paper, what a purchase may be for, how
 * it finds its job and its line on the DR, that a job's cost comes from its
 * receipts and nothing is counted twice, that bought and charged are compared
 * line by line, that the Excel export is a workbook Excel can open, and that
 * the Inventory and Purchases sheets hold the shop's own columns.
 *
 * Pure: no database. Recording purchases needs a signed-in session, so that
 * is checked in the browser.
 */
import assert from "node:assert/strict";
import { inflateRawSync } from "node:zlib";
import {
  FOR_STOCK,
  costingStatus,
  drNosProblem,
  enteredOnJobOrder,
  filterRecords,
  goesToStock,
  jobCostingRows,
  jobCostingTotals,
  jobStage,
  matchJobLine,
  monthLabel,
  monthTotals,
  isMonthKey,
  parseDrNos,
  purposeProblem,
  recordTotals,
  countedRows,
  recordsOfJob,
  searchJobs,
  tidyPurpose,
  vehicleLabel,
  waitsForDr,
} from "@/lib/costing";
import {
  INVENTORY_COLUMNS,
  PURCHASE_COLUMNS,
  filterStockRows,
  inventoryCells,
  jobUseRow,
  jobUsesShown,
  isPurchase,
  layOutForm,
  purchaseValues,
  rangeHeading,
  rangeProblem,
  sheetFilename,
  spreadsheetDay,
  wrapText,
} from "@/lib/costing-sheets";
import { inventoryXlsx, purchasesXlsx } from "@/lib/costing-sheets-xlsx";
import { quickRanges } from "@/lib/account-periods";
import { jobOrderCosting, lineCost, linesToTake, stockStateOf, uncheckedParts } from "@/lib/job-orders";
import { discountInput, discountLabel, lineTotal, netCost, readDiscount } from "@/lib/purchasing";
import { readPurpose } from "@/lib/purchase-purpose";
import { buildXlsx } from "@/lib/xlsx";
import type { CostedJobLine, CostingRecord, JobChoice, JobCosting, JobPartUse, JobPurchase, StockSheetRow } from "@/types";

// ---- DR numbers, as the old sheet wrote them ---------------------------------------

assert.deepEqual(parseDrNos("6842"), ["6842"]);
assert.deepEqual(parseDrNos("DR 6842"), ["6842"]);
assert.deepEqual(parseDrNos("DR No. 6842"), ["6842"]);
assert.deepEqual(parseDrNos("dr#6842"), ["6842"]);
assert.deepEqual(parseDrNos("3742 / 3743"), ["3742", "3743"]);
assert.deepEqual(parseDrNos("5067-69"), ["5067", "5068", "5069"]);
assert.deepEqual(parseDrNos("3687 - 3688"), ["3687", "3688"]);
assert.deepEqual(parseDrNos("5954-55, 5954"), ["5954", "5955"], "each number once");
assert.deepEqual(parseDrNos("0098-99"), ["0098", "0099"], "leading zeros stay");
assert.deepEqual(parseDrNos("26-00113"), ["26-00113"], "a number with a dash of its own");
assert.deepEqual(parseDrNos("6000-7000"), ["6000-7000"], "too long to be a run of DRs");
assert.deepEqual(parseDrNos("  "), []);
assert.equal(drNosProblem(["6842"]), null);
assert.ok(drNosProblem(Array.from({ length: 11 }, (_, i) => String(i))));
assert.ok(drNosProblem(["X".repeat(21)]));
console.log("  ok    DR numbers read as written: one, several, and runs like 5067-69");

// ---- What a purchase is for ----------------------------------------------------------

const forJob = { use: "job" as const, jobOrderRef: "JO-1", jobLineId: "a" };
assert.equal(goesToStock({}), true, "a purchase from before Costing was for stock");
assert.equal(goesToStock({ purpose: FOR_STOCK }), true);
assert.equal(goesToStock({ purpose: forJob }), false, "a part for a job never goes on the shelf");
assert.ok(purposeProblem(null), "a new purchase must say");
assert.equal(purposeProblem(forJob), null);
assert.ok(purposeProblem({ ...forJob, jobOrderRef: null, jobLineId: null }), "which job?");
assert.deepEqual(tidyPurpose({ ...forJob, use: "shop" }), { ...FOR_STOCK, use: "shop" }, "the shop has no job");
assert.equal(tidyPurpose({ ...forJob, jobOrderRef: null }).jobLineId, null, "no job, no line of it");
assert.equal(readPurpose({ use: "gift" }), null);
assert.equal(readPurpose(undefined), null);
assert.deepEqual(readPurpose({ use: "job", jobOrderRef: " JO-1 ", extra: 1 }), { use: "job", jobOrderRef: "JO-1", jobLineId: null });
console.log("  ok    a purchase is for a job, stock or the shop, and only stock goes on the shelf");

// ---- Finding the job and its line ------------------------------------------------------

const line = (id: string, description: string): JobChoice["lines"][number] => ({ id, section: "parts", description, qty: 1, unit: "PC" });
const jobs: JobChoice[] = [
  { ref: "JO-2", drNos: ["16842"], customer: "RGS", plate: "NII 8296", makeModel: "Hilux", lines: [] },
  { ref: "JO-1", drNos: ["6842"], customer: "SUMIFRU", plate: "LAA-1007", makeModel: "Hilux", lines: [line("a", "Brake pad"), line("b", "Tie-rod end")] },
];
assert.deepEqual(searchJobs(jobs, "6842").map((job) => job.ref), ["JO-1", "JO-2"], "a DR No. typed whole comes first");
assert.deepEqual(searchJobs(jobs, "nii8296").map((job) => job.ref), ["JO-2"], "a plate however it is spaced");
assert.deepEqual(searchJobs(jobs, "sumi").map((job) => job.ref), ["JO-1"]);
assert.equal(searchJobs(jobs, "").length, 2);
assert.deepEqual(searchJobs(jobs, "nothing"), []);
assert.equal(matchJobLine(jobs[1].lines, "BRAKE PADS"), "a", "case and plural aside");
assert.equal(matchJobLine(jobs[1].lines, "Tie rod end"), "b", "punctuation aside");
assert.equal(matchJobLine(jobs[1].lines, "Brake pad front"), null, "a different wording is a person's to match");
assert.equal(matchJobLine(jobs[1].lines, ""), null);
console.log("  ok    a purchase finds its job by DR, plate or customer, and its line by wording");

// ---- The job's cost comes from its receipts ----------------------------------------------

const bought = (over: Partial<JobPurchase>): JobPurchase => ({
  receiptRef: "GR-1",
  receiptLineId: "r1",
  jobOrderRef: "JO-1",
  jobLineId: "a",
  description: "Brake pads",
  qty: 2,
  unit: "PC",
  listCents: 130_000,
  discount: null,
  costCents: 260_000,
  supplierRef: "SP-1",
  supplierName: "Sanden",
  poNumber: "37345",
  receiptNo: "4842",
  receivedDate: "2026-11-30",
  ...over,
});
const jobLine = (over: Partial<CostedJobLine>): CostedJobLine => ({
  id: "a",
  section: "parts",
  description: "Brake pads",
  qty: 2,
  unit: "PC",
  unitPriceCents: 200_000,
  quotedCostCents: 120_000,
  sku: null,
  stock: null,
  ...over,
});
const stock = {
  moveRef: "MV-1",
  quantity: 2,
  costCents: 230_000,
  batches: [{ batchRef: "BT-1", quantity: 2, unitCostCents: 115_000 }],
  takenAt: new Date(0),
  returnMoveRef: null as string | null,
};

assert.deepEqual(lineCost(jobLine({})), { cents: 240_000, source: "quoted" });
assert.deepEqual(lineCost(jobLine({ boughtCostCents: 250_000 })), { cents: 250_000, source: "bought" }, "as typed on the checklist");
assert.deepEqual(
  lineCost(jobLine({ boughtCostCents: 250_000, purchases: [bought({})] })),
  { cents: 260_000, source: "bought" },
  "the receipt replaces what was typed, and is never added to it",
);
assert.deepEqual(lineCost(jobLine({ stock })), { cents: 230_000, source: "stock" });
assert.deepEqual(lineCost(jobLine({ stock: { ...stock, returnMoveRef: "MV-2" } })), { cents: 240_000, source: "quoted" }, "put back");
assert.equal(lineCost(jobLine({ quotedCostCents: null })), null);
assert.equal(lineCost(jobLine({ purchases: [bought({ costCents: 100 }), bought({ costCents: 200 })] }))?.cents, 300, "two purchases for one line");

assert.equal(stockStateOf(jobLine({ sku: "SKU-1" })), "waiting");
assert.equal(stockStateOf(jobLine({ sku: "SKU-1", purchases: [bought({})] })), "none", "bought for the job, so it waits for nothing");
assert.equal(linesToTake([jobLine({ sku: "SKU-1", purchases: [bought({})] })]).take.length, 0, "and takes no stock");
assert.equal(linesToTake([jobLine({ sku: "SKU-1" })]).take.length, 1);

const costing = jobOrderCosting([jobLine({ purchases: [bought({})] })], 0, 95_000);
assert.equal(costing.quoted.costCents, 240_000, "the quoted figures do not move");
assert.equal(costing.actual.costCents, 355_000, "what was bought and not charged was still spent");
assert.equal(costing.actual.marginCents, 45_000);
console.log("  ok    a job's cost is its receipts: not typed twice, not counted twice, uncharged parts included");

// ---- Bought against charged ---------------------------------------------------------------

assert.equal(costingStatus(2, 2), "matched");
assert.equal(costingStatus(1, 2), "quantity", "2 bought, 1 charged");
assert.equal(costingStatus(1, 0), "no-purchase");
assert.equal(costingStatus(null, 1), "not-on-dr");

const rows = jobCostingRows(
  [
    jobLine({ purchases: [bought({})] }),
    jobLine({ id: "b", description: "Hub bearing", qty: 1, purchases: [bought({ jobLineId: "b", qty: 2 })] }),
    jobLine({ id: "c", description: "Oil filter", stock }),
    jobLine({ id: "d", description: "Wiper" }),
    jobLine({ id: "e", section: "labor", description: "Labor" }),
    jobLine({ id: "f", section: "labor", description: "Reface rotor disc", qty: 1, purchases: [bought({ jobLineId: "f" })] }),
  ],
  [bought({ receiptLineId: "r9", jobLineId: null, description: "Boots clip", qty: 4, costCents: 20_000 })],
  (ref) => (ref === "BT-1" ? { poNumber: "37332", supplier: "Sanden" } : undefined),
);
assert.deepEqual(
  rows.map((row) => [row.description, row.status]),
  [
    ["Brake pads", "matched"],
    ["Hub bearing", "quantity"],
    ["Oil filter", "matched"],
    ["Wiper", "no-purchase"],
    ["Reface rotor disc", "matched"],
    ["Boots clip", "not-on-dr"],
  ],
  "labor shows only when something was bought for it",
);
assert.deepEqual(rows[2].stock, { qty: 2, cents: 230_000, poNumber: "37332", supplier: "Sanden", receiptNo: "" });
const papered = jobCostingRows([jobLine({ stock, supplierName: "Denso", stockPo: "40001", stockReceiptNo: "512" })], [], () => ({ poNumber: "37332", supplier: "Sanden" }));
assert.deepEqual(
  [papered[0].stock?.poNumber, papered[0].stock?.supplier, papered[0].stock?.receiptNo, papered[0].cost?.source, papered[0].outstandingQty],
  ["40001", "Denso", "512", "stock", 0],
  "papers written when a stock part is ticked stand before its batch's, and nothing is bought again",
);
assert.equal(rows[5].chargedCents, null);
const totals = jobCostingTotals(rows);
assert.equal(totals.costCents, 260_000 + 260_000 + 230_000 + 240_000 + 260_000 + 20_000);
assert.equal(totals.chargedCents, 400_000 + 200_000 + 400_000 + 400_000 + 200_000);
assert.equal(totals.profitCents, totals.chargedCents - totals.costCents);
assert.equal(totals.estimated, true, "the wiper is still at its quoted cost");
assert.equal(
  jobCostingTotals(jobCostingRows([jobLine({ quotedCostCents: null })], [])).profitCents,
  null,
  "a part with no cost is not pure profit",
);
assert.equal(jobCostingTotals([]).profitCents, null);
console.log("  ok    parts bought are compared with parts charged, line by line");

// ---- A job order fills Costing the moment it is made -----------------------------------------

const fresh = jobCostingRows([jobLine({ qty: 4 }), jobLine({ id: "c", description: "Oil filter", stock })], []);
assert.deepEqual(fresh.map((row) => [row.description, row.outstandingQty]), [["Brake pads", 4], ["Oil filter", 0]], "a part from stock needs no filling in");
assert.equal(fresh[0].quotedUnitCents, 120_000, "the quoted cost is there as a hint");
assert.equal(fresh[0].typedListCents, null);
assert.equal(jobCostingRows([jobLine({ boughtCostCents: 250_000, supplierName: "Sanden" })], [])[0].typedListCents, 125_000, "typed for the line, offered for each");
const typedLess = { listCents: 100_000, percent: 5, amountCents: 5_000 };
const typedRows = jobCostingRows([jobLine({ boughtCostCents: 190_000, boughtUnit: { listCents: 100_000, discount: typedLess } })], []);
assert.equal(typedRows[0].status, "matched", "a cost typed on the job order is a part bought");
assert.deepEqual(typedRows[0].cost, { cents: 190_000, source: "bought" });
assert.deepEqual(typedRows[0].typedDiscount, typedLess);
assert.equal(jobCostingRows([jobLine({ qty: 4.5, purchases: [bought({ qty: 2 })] })], [])[0].outstandingQty, 2.5, "the rest is still to fill in");
assert.equal(rows[5].outstandingQty, 0, "a part not on the DR waits for nothing");
const stageOf = (found: typeof rows, cancelled = false) => jobStage({ cancelled, rows: found });
assert.equal(stageOf(fresh), "fill");
assert.equal(stageOf(jobCostingRows([jobLine({ purchases: [bought({})] })], [])), "done");
assert.equal(stageOf(jobCostingRows([jobLine({ qty: 1, purchases: [bought({})] })], [])), "check", "2 bought, 1 charged");
assert.equal(stageOf([], true), "check");

const costingOf = (found: typeof rows, over: Partial<JobCosting> = {}): JobCosting => ({
  jobOrderRef: "JO-1",
  cancelled: false,
  drNos: [],
  customer: "SUMIFRU",
  plate: "LAA-1007",
  makeModel: "HILUX",
  madeOn: "2026-11-30",
  day: "Nov 30, 2026",
  finishedOn: null,
  rows: found,
  ...jobCostingTotals(found),
  discountCents: 0,
  ...over,
});
const auto = recordsOfJob(costingOf(rows));
assert.deepEqual(
  auto.map((entry) => [entry.description, entry.source, entry.qty, entry.totalCents, entry.poNumber]),
  [
    ["Oil filter", "stock", 2, 230_000, "37332"],
    ["Wiper", "quoted", 2, 240_000, ""],
  ],
  "a part with an invoice is its purchase's record; the rest come from the job order",
);
assert.equal(auto[1].unitCostCents, 120_000);
assert.equal(auto[1].chargeTo + auto[1].plate, "SUMIFRULAA-1007");
assert.equal(recordsOfJob(costingOf(jobCostingRows([jobLine({ quotedCostCents: null })], [])))[0].source, "none");
assert.equal(recordsOfJob(costingOf(jobCostingRows([jobLine({ qty: 4, purchases: [bought({})] })], [])))[0].totalCents, null, "half bought: the rest has no cost of its own");
assert.deepEqual(recordsOfJob(costingOf(rows, { cancelled: true })), []);
assert.deepEqual(
  recordsOfJob(costingOf(typedRows)).map((entry) => [entry.source, entry.unitCostCents, entry.totalCents, entry.discount?.percent]),
  [["typed", 95_000, 190_000, 5]],
  "a typed cost reaches Records net of its discount",
);
const quotedLess = { listCents: 126_316, percent: 5, amountCents: 6_316 };
assert.deepEqual(recordsOfJob(costingOf(jobCostingRows([jobLine({ quotedLess })], [])))[0].discount, quotedLess, "a discount on the quotation reaches Records");
const withPo = jobCostingRows([jobLine({ po: "23828", quotedSupplier: "SANDEN" })], []);
assert.equal(withPo[0].status, "matched", "a PO on the quotation is a part bought, with nothing to enter");
assert.equal(jobCostingTotals(withPo).estimated, false);
assert.deepEqual(
  recordsOfJob(costingOf(withPo)).map((entry) => [entry.source, entry.poNumber, entry.supplierName, entry.totalCents]),
  [["quotation", "23828", "SANDEN", 240_000]],
);
assert.equal(recordsOfJob(costingOf(jobCostingRows([jobLine({ quotedSupplier: "SANDEN" })], [])))[0].supplierName, "SANDEN", "the supplier it was quoted from");
const monthly = monthTotals(
  [costingOf(rows), costingOf(jobCostingRows([jobLine({ quotedCostCents: null })], [])), costingOf(rows, { cancelled: true }), costingOf(rows, { madeOn: "2026-10-30" })],
  "2026-11",
);
assert.equal(monthly.chargedCents, totals.chargedCents + 400_000, "this month's jobs, without the cancelled one");
assert.equal(monthly.profitCents, totals.profitCents, "only where every part has a cost");
assert.equal(monthly.withoutCost, 1);
console.log("  ok    a new job order's parts are in Costing at once: from stock, or at the quoted cost");

// ---- Finishing costs every part used ---------------------------------------------------------

const usedRows = countedRows(
  jobCostingRows(
    [
      jobLine({ id: "quoted" }),
      jobLine({ id: "bought", purchases: [bought({})] }),
      jobLine({ id: "po", po: "23828" }),
      jobLine({ id: "typed", boughtCostCents: 250_000 }),
      jobLine({ id: "shelf", sku: "SKU-1", stock }),
      jobLine({ id: "waiting", sku: "SKU-2" }),
      jobLine({ id: "unknown", quotedCostCents: null }),
      jobLine({ id: "labor", section: "labor" }),
    ],
    [],
  ),
  "2026-12-19",
);
assert.deepEqual(usedRows.filter((row) => row.counted).map((row) => row.key), ["quoted"], "only a part counted nowhere else");
assert.equal(usedRows.find((row) => row.key === "quoted")!.status, "matched", "no longer Not bought yet");
assert.equal(usedRows.find((row) => row.key === "waiting")!.status, "no-purchase", "its stock was counted when it was bought");
assert.equal(jobCostingTotals(usedRows.filter((row) => row.counted)).estimated, false);
assert.deepEqual(
  recordsOfJob(costingOf(usedRows, { finishedOn: "2026-12-19" })).map((entry) => [entry.jobLineId, entry.source, entry.date, entry.totalCents]),
  [
    ["quoted", "used", "2026-12-19", 240_000],
    ["po", "quotation", "2026-11-30", 240_000],
    ["typed", "typed", "2026-11-30", 250_000],
    ["shelf", "stock", "2026-11-30", 230_000],
    ["waiting", "quoted", "2026-11-30", 240_000],
    ["unknown", "none", "2026-11-30", null],
  ],
  "on the day of the sale; the rest stay where they were",
);
console.log("  ok    finishing a job order costs each part used once, on the day of the sale");

// ---- Ticking a part costs it, with the job order still open ------------------------------------

const inHand = { checked: true, checkedOn: "2026-12-10" };
const tickedLines = [
  jobLine({ id: "ticked", ...inHand }),
  jobLine({ id: "later", checked: true, checkedOn: "2026-12-12" }),
  jobLine({ id: "open" }),
  jobLine({ id: "before", checked: true }),
  jobLine({ id: "unticked", checked: false, checkedOn: "2026-12-10" }),
  jobLine({ id: "bought", ...inHand, purchases: [bought({})] }),
  jobLine({ id: "po", ...inHand, po: "23828" }),
  jobLine({ id: "shelf", ...inHand, sku: "SKU-1", stock }),
  jobLine({ id: "waiting", ...inHand, sku: "SKU-2" }),
  jobLine({ id: "unknown", ...inHand, quotedCostCents: null }),
];
const countedOf = (finishedOn: string | null) =>
  recordsOfJob(costingOf(countedRows(jobCostingRows(tickedLines, []), finishedOn), { finishedOn }))
    .filter((entry) => entry.source === "checked" || entry.source === "used")
    .map((entry) => [entry.jobLineId, entry.source, entry.date, entry.totalCents]);
const tickedOnly = [["ticked", "checked", "2026-12-10", 240_000], ["later", "checked", "2026-12-12", 240_000]];
assert.deepEqual(countedOf(null), tickedOnly, "each on the day it was ticked; nothing counted elsewhere is in twice");
assert.deepEqual(
  countedOf("2026-12-19"),
  [...tickedOnly, ["open", "used", "2026-12-19", 240_000], ["before", "used", "2026-12-19", 240_000], ["unticked", "used", "2026-12-19", 240_000]],
  "finishing moves none of them, and counts the rest",
);
assert.deepEqual(countedOf("2026-12-11")[1], ["later", "used", "2026-12-11", 240_000], "ticked after the day of the sale, it was used by that day");
assert.equal(jobStage({ cancelled: false, rows: countedRows(jobCostingRows([jobLine(inHand)], []), null) }), "done", "ticked, it is no longer Not bought yet");
console.log("  ok    a ticked part is in Costing that day, before the job order is finished");

assert.deepEqual(
  uncheckedParts([jobLine({ checked: true }), jobLine({ id: "b" }), jobLine({ id: "c", section: "labor" })]).map((entry) => entry.id),
  ["b"],
  "labor is never ticked, so it never holds up the DR",
);
assert.deepEqual(uncheckedParts([jobLine({ checked: true })]), []);
console.log("  ok    a DR No. waits for every part to be checked");

// ---- Discounts and part quantities, as the sheet noted them ------------------------------------

const less = (list: number, text: string) => {
  const discount = readDiscount(list, text);
  return discount ? netCost(list, discount) : discount;
};
assert.equal(less(41_535, "LESS 22.32"), 39_303, "393.03 PR LTR");
assert.equal(less(62_500, "29.17"), 59_583);
assert.equal(less(190_179, "15%"), 161_652);
assert.equal(less(10_000, ""), null);
assert.equal(less(10_000, "0%"), null);
assert.equal(less(10_000, "100"), undefined, "nothing left to pay");
assert.equal(less(10_000, "101%"), undefined);
assert.equal(less(10_000, "half"), undefined);
for (const text of ["22.32", "5%"]) assert.equal(discountInput(readDiscount(41_535, text)), text, "shown as it was typed");
assert.equal(discountLabel(readDiscount(41_535, "22.32")!), "415.35 less 22.32");
assert.equal(netCost(500, null), 500);
assert.equal(lineTotal({ qty: 13.6, unitCostCents: 85_515 }), 1_163_004, "13.6 KG of freon at 855.15");
assert.equal(lineTotal({ qty: 0.33, unitCostCents: 101 }), 33, "whole cents");
console.log("  ok    discounts give the net cost, and part quantities come to whole centavos");

// ---- Records --------------------------------------------------------------------------------

const record = (over: Partial<CostingRecord>): CostingRecord => ({
  key: "r1",
  receiptRef: "GR-1",
  source: "invoice",
  date: "2026-11-30",
  day: "Nov 30, 2026",
  poNumber: "37345",
  supplierRef: "SP-1",
  supplierName: "SANDEN",
  receiptNo: "4842",
  description: "TIE ROD END",
  qty: 2,
  unit: "PC",
  unitCostCents: 108_000,
  discount: null,
  totalCents: 216_000,
  use: "job",
  jobOrderRef: "JO-1",
  jobLineId: "b",
  jobCancelled: false,
  plate: "LAA-1007",
  makeModel: "HILUX",
  chargeTo: "SUMIFRU",
  drNos: ["6842"],
  ...over,
});
const records = [
  record({}),
  record({ key: "r2", use: "stock", jobOrderRef: null, plate: "", makeModel: "", chargeTo: "", drNos: [], totalCents: 77_500 }),
  record({ key: "r3", use: "job", jobOrderRef: "JO-2", makeModel: "", plate: "NII-8296", chargeTo: "RGS", drNos: [], totalCents: 5_000 }),
  record({ key: "r4", use: "shop", jobOrderRef: null, plate: "", makeModel: "", chargeTo: "", drNos: [], totalCents: 1_000 }),
];
assert.deepEqual(records.map(vehicleLabel), ["HILUX / LAA-1007", "STOCKING", "NII-8296", "SHOP USE"], "as the sheet wrote it");
assert.deepEqual(records.map(waitsForDr), [false, false, true, false], "stock and the shop have no DR to wait for");
assert.deepEqual(recordTotals(records), { job: 221_000, stock: 77_500, shop: 1_000 });
assert.equal(recordTotals([record({ totalCents: null })]).job, 0, "no cost yet");
const ids = (found: CostingRecord[]) => found.map((entry) => entry.key).join();
assert.equal(ids(filterRecords(records, { use: "all", search: "laa1007" })), "r1");
assert.equal(ids(filterRecords(records, { use: "no-dr", search: "" })), "r3");
assert.equal(ids(filterRecords(records, { use: "stock", search: "" })), "r2");
assert.equal(ids(filterRecords(records, { use: "all", search: "6842" })), "r1");
assert.equal(ids(filterRecords(records, { use: "all", search: "stocking" })), "r2");
assert.equal(monthLabel("2026-11"), "November 2026");
assert.deepEqual(["2026-11", "2026-13", "2026-1", "x"].map(isMonthKey), [true, false, false, false]);
console.log("  ok    records filter, search and add up by what they were for");

// ---- The Excel file -----------------------------------------------------------------------------

const file = Buffer.from(
  buildXlsx("November 2026", [{ header: "DATE", width: 10 }, { header: "PART", width: 20 }, { header: "TOTAL", width: 10 }], [
    [{ date: "2026-11-30" }, '=HYPERLINK("x") & <b>\u0007', { money: 216_050 }],
    [{ date: "2026-11-01" }, "", 3],
  ]),
);
/** Reads the archive back by its central directory, as Excel does. */
function unzip(data: Buffer): Record<string, string> {
  const end = data.lastIndexOf(Buffer.from("PK\u0005\u0006", "latin1"));
  let at = data.readUInt32LE(end + 16);
  const files: Record<string, string> = {};
  for (let i = 0; i < data.readUInt16LE(end + 10); i += 1) {
    const [packed, nameLength, offset] = [data.readUInt32LE(at + 20), data.readUInt16LE(at + 28), data.readUInt32LE(at + 42)];
    const name = data.toString("utf8", at + 46, at + 46 + nameLength);
    const start = offset + 30 + data.readUInt16LE(offset + 26);
    files[name] = inflateRawSync(data.subarray(start, start + packed)).toString("utf8");
    at += 46 + nameLength;
  }
  return files;
}
const parts = unzip(file);
assert.equal(Object.keys(parts).length, 6);
const sheet = parts["xl/worksheets/sheet1.xml"];
assert.ok(sheet.includes('<c r="A2" s="2"><v>46356</v></c>'), "30 Nov 2026 as Excel counts days");
assert.ok(sheet.includes("=HYPERLINK(&quot;x&quot;) &amp; &lt;b&gt;</t>"), "text stays text, with nothing Excel would refuse");
assert.ok(!sheet.includes("<f>"), "and never becomes a formula");
assert.ok(sheet.includes('<c r="C2" s="3"><v>2160.5</v></c>'));
assert.ok(parts["xl/workbook.xml"].includes('name="November 2026"'));
console.log("  ok    the Excel export is a workbook of text, dates and amounts");

// ---- The shop's two sheets -----------------------------------------------------------------------

assert.equal(rangeProblem("2026-11-11", "2026-11-12"), null);
assert.equal(rangeProblem("2026-11-12", "2026-11-12"), null);
for (const [from, to] of [["2026-11-12", "2026-11-11"], ["", "2026-11-11"], ["2026-02-30", "2026-03-01"], ["0002-11-01", "2026-11-01"], ["2025-11-01", "2026-11-02"]]) {
  assert.ok(rangeProblem(from, to), `${from} to ${to}`);
}
assert.equal(rangeHeading("2026-11-11", "2026-11-12"), "11/11/2026 & 11/12/2026", "as written over the paper sheet");
assert.equal(rangeHeading("2026-11-12", "2026-11-12"), "11/12/2026");
assert.equal(rangeHeading("2026-11-01", "2026-11-30"), "11/01/2026 to 11/30/2026");
assert.equal(spreadsheetDay("2026-07-03"), "7/3/2026");
assert.equal(sheetFilename("Auto/Blitz", "inventory", "2026-11-11", "2026-11-12", "pdf"), "AutoBlitz inventory sheet 2026-11-11 to 2026-11-12.pdf");
assert.deepEqual(
  quickRanges("2026-01-07").map((range) => [range.from, range.to]),
  [["2026-01-07", "2026-01-07"], ["2026-01-05", "2026-01-07"], ["2026-01-01", "2026-01-07"], ["2025-12-01", "2025-12-31"]],
);

const moved = (over: Partial<StockSheetRow>): StockSheetRow => ({
  ref: "MV-1",
  kind: "out",
  date: "2026-11-12",
  part: "Oil filter C-415",
  qty: 1,
  unit: "PC",
  chargeTo: "LAR-8681",
  inCharge: "Gino",
  documentRef: "JO-1001",
  ...over,
});
const stockRows = [moved({}), moved({ ref: "MV-2", kind: "in", part: "Engine oil", qty: 4, unit: "", chargeTo: "", inCharge: "", documentRef: "GR-1" })];
assert.deepEqual(inventoryCells(stockRows[0]), ["11/12/2026", "Oil filter C-415", "1 PC", "S/O", "LAR-8681", "Gino"]);
assert.deepEqual(inventoryCells(stockRows[1]), ["11/12/2026", "Engine oil", "4", "S/I", "", ""], "nothing recorded, nothing written");
assert.deepEqual(INVENTORY_COLUMNS.length, inventoryCells(stockRows[0]).length);
const moveRefs = (move: "all" | "in" | "out", search: string) => filterStockRows(stockRows, { move, search }).map((row) => row.ref).join();
assert.equal(moveRefs("out", ""), "MV-1");
assert.equal(moveRefs("in", ""), "MV-2");
assert.equal(moveRefs("all", "lar 8681"), "MV-1", "a plate however it is spaced");
assert.equal(moveRefs("all", "gino"), "MV-1");
assert.equal(moveRefs("all", "-"), "MV-1,MV-2", "a dash is in both document numbers");

// Inventory's Used on jobs, on the same form.
const partUse = (over: Partial<JobPartUse>): JobPartUse => ({
  moveRef: "MV-10", sku: "SKU-1", description: "Oil filter C-110", quantity: 1, unit: "PC", costCents: 89_00, occurredAt: "2026-11-09T02:00:00.000Z", when: "",
  jobOrderRef: "JO-1", jobStatus: "Open", customer: "Juan Cruz", plate: "LAJ 1200", makeModel: "Hilux", technician: "Gino", returned: false, ...over,
});
const partUses = [
  partUse({ moveRef: "MV-13", occurredAt: "2026-11-09T16:30:00.000Z" }), // past midnight in Manila: the 10th
  partUse({ moveRef: "MV-12", occurredAt: "2026-11-09T05:00:00.000Z", plate: " ", technician: "" }),
  partUse({ moveRef: "MV-11", occurredAt: "2026-11-09T04:00:00.000Z", returned: true }),
  partUse({}),
];
const usedOn = (from: string, to: string, search = "") => jobUsesShown(partUses, { from, to, search });
assert.deepEqual(usedOn("2026-11-09", "2026-11-09").shown.map((use) => use.moveRef), ["MV-10", "MV-12"], "the Manila day, oldest first, without what was put back");
assert.equal(usedOn("2026-11-09", "2026-11-09").returned, 1);
assert.deepEqual(usedOn("2026-11-01", "2026-11-30", "laj1200").shown.map((use) => use.moveRef), ["MV-10", "MV-13"]);
assert.deepEqual(inventoryCells(jobUseRow(partUses[3])), ["11/09/2026", "Oil filter C-110", "1 PC", "S/O", "LAJ 1200", "Gino"], "as the paper is filled in");
assert.deepEqual(inventoryCells(jobUseRow(partUses[1])).slice(4), ["Juan Cruz", ""], "the customer when there is no plate; blank to sign");

assert.deepEqual(
  (["invoice", "quotation", "typed", "checked", "used", "stock", "quoted", "none"] as const).filter((source) => isPurchase({ source })),
  ["invoice", "quotation", "typed", "checked", "used"],
  "only what was bought",
);
assert.deepEqual(Object.values(purchaseValues(records[0])).length, PURCHASE_COLUMNS.length);
assert.equal(purchaseValues(records[1]).vehicle, "STOCKING");
assert.equal(purchaseValues(records[1]).drNo, "");

const purchaseSheet = unzip(Buffer.from(purchasesXlsx([record({ date: "2026-07-03", qty: 2, unitCostCents: 165_000, totalCents: 330_000 }), record({ key: "n", unitCostCents: null, totalCents: null })])));
const bodyXml = purchaseSheet["xl/worksheets/sheet1.xml"];
PURCHASE_COLUMNS.forEach((header, i) => {
  assert.ok(bodyXml.includes(`<c r="${String.fromCharCode(65 + i)}1" t="inlineStr" s="1"><is><t xml:space="preserve">${header}</t>`), `column ${i + 1} is ${header}`);
});
assert.ok(bodyXml.includes('<autoFilter ref="A1:L3"/>'), "a filter on every heading");
assert.match(bodyXml, /<c r="A2" s="\d+"><v>46206<\/v>/, "3 Jul 2026, a real date");
assert.match(bodyXml, /<c r="F2" s="\d+"><v>2<\/v>/);
assert.match(bodyXml, /<c r="H2" s="\d+"><v>1650<\/v>/);
assert.match(bodyXml, /<c r="I2" s="\d+"><v>3300<\/v>/);
assert.ok(!/r="[HI]3"/.test(bodyXml), "no cost known, none written");
assert.match(bodyXml, /<c r="I4" s="\d+"><v>3300<\/v>/, "the total under them, outside the filter");
const purchaseStyles = purchaseSheet["xl/styles.xml"];
assert.match(purchaseStyles, /<cellXfs count="\d+"><xf\/><xf fontId="2" applyFont="1" fillId="2" applyFill="1"/, "the heading is white on black");
assert.ok(purchaseStyles.includes('formatCode="m/d/yyyy"'));

// Parts ticked on a job order are its cost, never a payable; goods received on Suppliers still are.
const tickedPart = { purpose: { use: "job" as const, jobOrderRef: "JO-1", jobLineId: null } };
const ticked = { purchaseOrderRef: null, stocked: false, lines: [tickedPart, tickedPart] };
assert.equal(enteredOnJobOrder(ticked), true);
assert.equal(enteredOnJobOrder({ ...ticked, purchaseOrderRef: "PO-1" }), false);
assert.equal(enteredOnJobOrder({ ...ticked, stocked: true }), false);
assert.equal(enteredOnJobOrder({ ...ticked, lines: [tickedPart, {}] }), false, "some of it is for the shelf");
assert.equal(enteredOnJobOrder({ ...ticked, lines: [] }), false);
console.log("  ok    parts ticked on a job order are never asked to be billed");

const form = unzip(Buffer.from(inventoryXlsx(stockRows, "2026-11-11", "2026-11-12")));
const formXml = form["xl/worksheets/sheet1.xml"];
assert.ok(formXml.includes("11/11/2026 &amp; 11/12/2026") && formXml.includes(">Inventory<"));
assert.ok(form["xl/styles.xml"].includes('formatCode="General&quot; PC&quot;"'), "the unit beside a quantity that is still a number");
assert.match(formXml, /<c r="C4" s="\d+"><v>1<\/v>/);
assert.ok(!formXml.includes("<autoFilter"), "a form to print, not a list to filter");
assert.equal(formXml.match(/<row /g)?.length, 3 + 33, "ruled to the bottom of the page");
assert.ok(form["xl/workbook.xml"].includes("'Inventory'!$3:$3"), "its headings on every page");

const grid = { widths: [50, 160, 46, 42, 88, 83], rowHeight: 26, fontSize: 9.5, lineHeight: 11.5, pageHeight: 260 };
assert.deepEqual(layOutForm([], grid), [{ rows: [], blank: 10 }], "an empty sheet is the blank form");
const pages = layOutForm(Array.from({ length: 12 }, () => inventoryCells(stockRows[0])), grid);
assert.deepEqual(pages.map((page) => [page.rows.length, page.blank]), [[10, 0], [2, 8]]);
assert.ok(layOutForm([inventoryCells(moved({ part: "SUSPENSION ARM ASSEMBLY / LOWER ARM ASSEMBLY FRONT LEFT HAND ".repeat(3) }))], grid)[0].rows[0].height > 26, "a long name gets a taller row");
assert.equal(wrapText("X".repeat(60), 80, 9.5).join(""), "X".repeat(60), "a long word is broken, never cut");
assert.equal(wrapText("ENGINE OIL FULLY SYNTHETIC", 80, 9.5).join(" "), "ENGINE OIL FULLY SYNTHETIC");
console.log("  ok    the Inventory and Purchases sheets hold the shop's columns, on screen and exported");

console.log("\nAll costing checks passed.");
