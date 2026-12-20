/**
 * Quotations rehearsal.
 *
 *   npm run quote:check
 *
 * Part one proves the arithmetic on the owner's own sample (Fortuner 2015,
 * WQN 733): line amounts, section totals, discount, markup and rounding, then
 * how amounts are read as typed, and how a line finds its remembered price.
 *
 * Part two proves the photo path without calling the model: that a reply is
 * validated, that a vehicle photo can never carry a price, and that a draft
 * line has a unit price only when the photo says one.
 *
 * Part three makes sure the indexes exist on the configured database (a no-op
 * when they do), then proves the price list keeps one entry per wording per
 * business. It writes only under a throwaway business id and removes it.
 *
 * Not reached here: the DAL needs a signed-in session, and the PDF is JSX, so
 * the editor, the PDF and the email are checked in the browser.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { QUOTATION_INDEXES } from "@/lib/data/quotations";
import {
  bookingMoveRefusal,
  jobOrderCosting,
  defaultPayAccount,
  finishProblem,
  jobOrderLabel,
  saleNumber,
  saleRecorded,
  keepsStock,
  linesToTake,
  stockStateOf,
  usedForLabel,
} from "@/lib/job-orders";
import {
  bookingMatches,
  bookingQuoteRefusal,
  fillFromBooking,
  groupByDay,
  nextBookingStatus,
  quoteStartFrom,
  standingQuote,
  statusFromWork,
} from "@/lib/booking-flow";
import { readNetCost } from "@/lib/purchasing";
import { applyCostSources, checkLineCost, costNow, findCostSource, markupOf, supplierOnChoice } from "@/lib/quote-costing";
import { draftLinesFromRead, parseQuotePhotoRead } from "@/lib/quote-photo";
import {
  addDays,
  approvedLinesOf,
  belowCostLines,
  defaultQuoteEmail,
  descriptionKey,
  effectiveStatus,
  emptyLine,
  formatAmount,
  formatManilaStamp,
  formatQuoteDay,
  hasLeftShop,
  isDateKey,
  lineAmountCents,
  manilaDateTimeInput,
  matchPriceItem,
  parseAmount,
  parseManilaDateTime,
  parseQty,
  priceFromCost,
  quoteSettingsOf,
  quoteTotals,
  signatureBoxes,
  signerFor,
  signerKey,
} from "@/lib/quotations";
import type { JobOrderLine, QuoteCostSource, QuoteLine, QuotePriceItem, QuoteSection } from "@/types";

// ---- Part one: arithmetic -----------------------------------------------------

function line(section: QuoteSection, description: string, qty: number, pesos: number | null, cost: number | null = null): QuoteLine {
  return {
    ...emptyLine(section),
    description,
    qty,
    unitPriceCents: pesos === null ? null : Math.round(pesos * 100),
    costCents: cost === null ? null : Math.round(cost * 100),
  };
}

const sample = [
  line("parts", "Engine support aftermarket", 2, 2250, 1500),
  line("parts", "Parts cleaner", 2, 400),
  line("parts", "Injector washers", 4, 750, 500),
  line("labor", "Replace engine support", 2, 1200),
  line("labor", "EGR cleaning", 1, 4500),
  line("labor", "Turbo cleaning", 1, 3500),
  line("labor", "Turbo intercooler cleaning", 1, 2500),
  line("labor", "Injector calibration", 4, 12750, 8500),
  line("labor", "Remove/install injectors", 4, 850),
];

const totals = quoteTotals(sample, 0);
assert.equal(totals.partsCents, 830_000, "total parts 8,300.00, as on the sample");
assert.equal(totals.laborCents, 6_730_000, "total labor 67,300.00");
assert.equal(totals.subtotalCents, 7_560_000);
assert.equal(totals.totalCents, 7_560_000, "total 75,600.00");
assert.equal(formatAmount(totals.totalCents), "75,600.00");
assert.equal(totals.costedLines, 3, "the margin covers only lines with a cost");
assert.equal(totals.marginCents, 1500_00 + 1000_00 + 17000_00, "selling minus cost on those three lines: 2×750, 4×250, 4×4,250");

const discounted = quoteTotals(sample, 600_000);
assert.equal(discounted.totalCents, 6_960_000, "a discount comes off the subtotal");
assert.equal(quoteTotals(sample, 99_999_999).totalCents, 0, "a discount never takes the total below zero");

const withGap = quoteTotals([...sample, line("parts", "Gasket", 1, null), emptyLine("labor")], 0);
assert.equal(withGap.unpricedCount, 1, "an unpriced line is counted; a blank row is not");
assert.equal(
  quoteTotals([line("parts", "Gasket", 1, 800), line("parts", "Hose", 1, null), line("parts", "Free clip", 1, 0, 0), line("labor", "Fitting", 1, 500), emptyLine("parts")], 0).uncostedCount,
  2,
  "parts with no cost are counted, priced or not; labor, a blank row and a cost of zero are not",
);
assert.equal(withGap.totalCents, 7_560_000, "and neither changes the total");

assert.equal(lineAmountCents({ qty: 1.5, unitPriceCents: 333 }), 500, "amounts round to the centavo");
assert.equal(priceFromCost(150_000, 50), 225_000, "1,500.00 at 50% is 2,250.00, the sample's own markup");
assert.equal(priceFromCost(850_000, 50), 1_275_000, "8,500.00 at 50% is 12,750.00");
assert.equal(priceFromCost(123_456, 50), 185_200, "a marked-up price rounds to the whole peso");
assert.equal(priceFromCost(100_000, 0), 100_000);

assert.equal(parseAmount("2,250.00"), 225_000);
assert.equal(parseAmount("₱ 2250"), 225_000);
assert.equal(parseAmount("PHP 2,250.5"), 225_050);
assert.equal(parseAmount(""), null, "empty is unpriced");
assert.equal(parseAmount("12.345"), undefined, "three decimals is a typo, not an amount");
assert.equal(parseAmount("abc"), undefined);
assert.equal(parseQty("4"), 4);
assert.equal(parseQty("1.5"), 1.5);
assert.equal(parseQty("0"), undefined, "a line needs a quantity above zero");

assert.ok(isDateKey("2026-09-14"));
assert.ok(!isDateKey("2026-02-30"), "no such day");
assert.equal(formatQuoteDay("2026-09-14"), "Sep 14, 2026");

console.log("✓ the sample totals 8,300 / 67,300 / 75,600; discount, markup, rounding, typed amounts");

// ---- Margin %, special pricing, statuses, approvals ----------------------------

assert.equal(totals.marginPercent, 33.3, "19,500 of profit on the 58,500 the three costed lines sell for");
assert.equal(discounted.marginPercent, 25.7, "a 6,000 discount comes off both: 13,500 on 52,500");
assert.equal(quoteTotals([line("labor", "Diagnosis", 1, 1500)], 0).marginPercent, null, "no cost on any line, no margin");
assert.equal(quoteTotals([line("parts", "Gasket", 1, 800, 1000)], 0).marginPercent, -25, "selling below cost reads negative");

assert.equal(belowCostLines(sample).length, 0, "ordinary pricing has no line below cost");
const belowCost = [...sample, line("parts", "Gasket kit", 1, 800, 1000)];
assert.equal(belowCostLines(belowCost).length, 1, "a line priced under its cost is found, for the warning on saving");

assert.equal(addDays("2026-10-15", 30), "2026-11-14");
assert.equal(addDays("2026-12-20", 30), "2027-01-19", "across the year end");
assert.equal(effectiveStatus("Sent", "2026-10-14", "2026-10-15"), "Expired", "sent and past its date");
assert.equal(effectiveStatus("Sent", "2026-10-15", "2026-10-15"), "Sent", "valid through its last day");
assert.equal(effectiveStatus("Approved", "2026-10-01", "2026-10-15"), "Approved", "an answered quotation never expires");
assert.equal(effectiveStatus("Draft", "2026-10-01", "2026-10-15"), "Draft", "nor one never sent");
assert.ok(!hasLeftShop("Draft") && hasLeftShop("Sent") && hasLeftShop("Declined"), "only a draft is edited in place");

const partly = approvedLinesOf(sample, [sample[0].id, sample[4].id]);
assert.deepEqual(
  partly.map((entry) => entry.description),
  ["Engine support aftermarket", "EGR cleaning"],
  "a partial approval keeps the lines ticked, in order",
);
assert.equal(quoteTotals(partly, 0).totalCents, 900_000, "and its amount is theirs alone: 4,500 + 4,500");

const answered = parseManilaDateTime("2026-10-15T09:12");
assert.equal(answered?.toISOString(), "2026-10-15T01:12:00.000Z", "a typed time is Manila time");
assert.equal(manilaDateTimeInput(answered!), "2026-10-15T09:12", "and reads back the same");
assert.equal(formatManilaStamp(answered!), "Oct 15, 2026 · 09:12");
assert.equal(parseManilaDateTime("yesterday"), null);

console.log("✓ margin %, special pricing keys and approval, validity and Expired, partial approval, Manila times");

// ---- Bookings and job orders --------------------------------------------------------

const recordedJob = [{ ref: "JO-1001", status: "Open" as const }];
assert.equal(bookingMoveRefusal("In progress", recordedJob), null, "staff may still move a booking by hand");
assert.equal(bookingMoveRefusal("Completed", recordedJob), null);
assert.ok(bookingMoveRefusal("Cancelled", recordedJob)?.includes("JO-1001"), "a booking with a recorded job order cannot be cancelled");
assert.equal(bookingMoveRefusal("Cancelled", [{ ref: "JO-1001", status: "Cancelled" }]), null, "a cancelled job order lets it go");
assert.equal(jobOrderLabel("In progress"), "Recorded", "older statuses read as recorded");
assert.equal(jobOrderLabel("Cancelled"), "Cancelled");
assert.equal(jobOrderLabel("Completed"), "Finished");

const toFinish = {
  ref: "JO-1001",
  status: "Open" as const,
  invoiceRef: null as string | null,
  approvedTotalCents: 100,
  lines: [{ section: "parts" as const, checked: true }, { section: "labor" as const, checked: false }],
};
assert.equal(finishProblem(toFinish), null, "labor is never ticked, so it holds nothing up");
assert.ok(finishProblem({ ...toFinish, lines: [{ section: "parts", checked: false }] })?.includes("1 left"));
assert.ok(finishProblem({ ...toFinish, status: "Cancelled" }));
assert.ok(finishProblem({ ...toFinish, status: "Completed", invoiceRef: "INV-1" })?.includes("INV-1"), "a sale is recorded once");
assert.equal(finishProblem({ ...toFinish, status: "Completed" }), null, "a voided sale can be recorded again");
assert.ok(finishProblem({ ...toFinish, approvedTotalCents: 0 }));
assert.equal(saleRecorded({ status: "Completed", invoiceRef: "INV-1" }), true);
assert.equal(saleRecorded({ status: "Completed", invoiceRef: null }), false);

assert.equal(saleNumber(["6842"], "JO-1001", ["0099"]), "DR 6842");
assert.equal(saleNumber(["6842"], "JO-1002", ["dr 6842"]), "DR 6842 JO-1002", "a DR covering two cars");
assert.equal(saleNumber(["6842"], "JO-1002", ["DR 6842", "DR 6842 JO-1002"]), "DR 6842 JO-1002 (2)", "a voided number is never reused");
assert.equal(saleNumber(["5067", "5068", "5069", "5070"], "JO-1001", []), "DR 5067 +3");
assert.ok(saleNumber(["A".repeat(20)], "JO-100001", ["DR " + "A".repeat(20)]).length <= 40);
assert.equal(defaultPayAccount([{ name: "GCash" }, { name: "Daily Sales Report" }])?.name, "Daily Sales Report");
assert.equal(defaultPayAccount([{ name: "GCash" }])?.name, "GCash");

console.log("✓ job orders are records: staff may move a booking by hand, and only cancelling one under a recorded job order is refused");

// ---- A booking follows its quotation and job order ------------------------------------

const job = (ref: string, status: "Open" | "Completed" | "Cancelled") => ({ ref, status });
assert.equal(statusFromWork(false, []), null, "no work yet");
assert.equal(statusFromWork(true, []), "Confirmed", "a quotation confirms it");
assert.equal(statusFromWork(true, [job("JO-1", "Open")]), "In progress", "a job order starts it");
assert.equal(statusFromWork(true, [job("JO-1", "Completed")]), "Completed", "finishing the job order completes it");
assert.equal(statusFromWork(true, [job("JO-1", "Completed"), job("JO-2", "Open")]), "In progress", "not while another is open");
assert.equal(statusFromWork(true, [job("JO-1", "Completed"), job("JO-2", "Cancelled")]), "Completed", "a cancelled one does not count");
assert.equal(statusFromWork(true, [job("JO-1", "Cancelled")]), "Confirmed");

assert.equal(nextBookingStatus("Pending", "Confirmed"), "Confirmed");
assert.equal(nextBookingStatus("Pending", "Completed"), "Completed", "it catches up when steps were missed");
assert.equal(nextBookingStatus("Confirmed", "Confirmed"), null);
assert.equal(nextBookingStatus("In progress", "Confirmed"), null, "a second quotation never moves it back");
assert.equal(nextBookingStatus("Completed", "In progress"), null);
for (const reached of ["Confirmed", "In progress", "Completed"] as const) {
  assert.equal(nextBookingStatus("Cancelled", reached), null, "a cancelled booking is never overwritten");
}
assert.equal(nextBookingStatus("Pending", null), null);

assert.ok(bookingQuoteRefusal({ ref: "BK-1", status: "Cancelled" })?.includes("cancelled"));
assert.ok(bookingQuoteRefusal({ ref: "BK-1", status: "Completed" })?.includes("completed"));
assert.equal(bookingQuoteRefusal({ ref: "BK-1", status: "In progress" }), null);

const quoteLink = (over: object = {}) => ({ ref: "QT-1", quoteNumber: "2026-01", status: "Draft" as const, jobOrderRef: null as string | null, ...over });
assert.equal(standingQuote([], []), null);
assert.equal(standingQuote([quoteLink()], [])?.quoteNumber, "2026-01", "already quoted");
assert.equal(standingQuote([quoteLink({ status: "Declined" })], []), null, "a declined one can be quoted again");
assert.equal(standingQuote([quoteLink({ jobOrderRef: "JO-1" })], [job("JO-1", "Cancelled")]), null, "so can one whose job order was cancelled");
assert.equal(standingQuote([quoteLink({ jobOrderRef: "JO-1" })], [job("JO-1", "Open")])?.quoteNumber, "2026-01");

const bookedFor = (over: object = {}) => ({
  ref: "BK-1", code: "AB7K3Q9P", customer: "Juan Cruz", company: "", service: "Change oil", startsAt: "2026-12-20T01:00:00.000Z", day: "Dec 20", time: "09:00 – 10:00",
  status: "Pending" as const, customerRef: null as string | null, vehicleRef: null as string | null, email: "", phone: "09171234567",
  plate: "ABC 1234", makeModel: "Toyota Vios 2019", notes: "", quotedAs: null, quotedRef: null, ...over,
});

// The From booking tab: by day in Manila, and searched by what staff know.
const grouped = groupByDay(
  [
    bookedFor({ ref: "BK-LAST", startsAt: "2026-12-18T01:00:00.000Z" }),
    bookedFor({ ref: "BK-NEXT", startsAt: "2026-12-22T01:00:00.000Z" }),
    // 00:30 on the 21st in Manila, still the 20th in UTC.
    bookedFor({ ref: "BK-SOON", startsAt: "2026-12-20T16:30:00.000Z" }),
    bookedFor({ ref: "BK-PM", startsAt: "2026-12-20T07:00:00.000Z" }),
    bookedFor({ ref: "BK-AM" }),
    bookedFor({ ref: "BK-YESTERDAY", startsAt: "2026-12-19T01:00:00.000Z" }),
  ],
  new Date("2026-12-20T04:00:00.000Z"),
);
assert.deepEqual(
  grouped.map((group) => [group.label, ...group.bookings.map((booking) => booking.ref)]),
  [
    ["Today", "BK-AM", "BK-PM"],
    ["Coming up", "BK-SOON", "BK-NEXT"],
    ["Earlier", "BK-YESTERDAY", "BK-LAST"],
  ],
  "today first, then soonest, then latest past",
);
assert.deepEqual(groupByDay([], new Date()), [], "no empty headings");
for (const term of ["", "juan", "OIL", "abc1234", "vios", "bk-1", "AB7K-3Q9P", "0917 123 4567"]) {
  assert.ok(bookingMatches(bookedFor(), term), `found by "${term}"`);
}
assert.equal(bookingMatches(bookedFor(), "maria"), false);
const onFile = [{ ref: "CU-1", name: "Juan D. Cruz", company: "Cruz Trading", phone: "", email: "juan@example.test" }];
const carsOnFile = [{ ref: "VH-1", plate: "XYZ 987", label: "Honda City 2020" }];
const typedIn = quoteStartFrom(bookedFor(), onFile, carsOnFile);
assert.deepEqual([typedIn.billTo.name, typedIn.billTo.phone, typedIn.plate, typedIn.makeModel], [
  "Juan Cruz", "09171234567", "ABC 1234", "Toyota Vios 2019",
]);
assert.ok(!JSON.stringify(typedIn).includes("Change oil"), "what was asked for is never typed into the quotation");
const fromRecords = quoteStartFrom(bookedFor({ customerRef: "CU-1", vehicleRef: "VH-1" }), onFile, carsOnFile);
assert.deepEqual(
  [fromRecords.billTo.customerRef, fromRecords.billTo.name, fromRecords.billTo.phone, fromRecords.vehicleRef, fromRecords.plate],
  ["CU-1", "Juan D. Cruz", "09171234567", "VH-1", "XYZ 987"],
  "linked records win, and the booking fills what they lack",
);

const blankForm = { billTo: { customerRef: null, name: "", company: "", address: "", phone: "", email: "" }, vehicleRef: null, plate: "", makeModel: "" };
const filled = fillFromBooking(blankForm, typedIn, null);
assert.equal(filled.billTo.name, "Juan Cruz");
assert.deepEqual(fillFromBooking(filled, fromRecords, typedIn).billTo, fromRecords.billTo, "another booking replaces the first one's details");
assert.deepEqual(fillFromBooking(filled, null, typedIn), blankForm, "taking it off leaves nothing behind");
const edited = { ...filled, billTo: { ...filled.billTo, name: "Maria Santos" } };
assert.equal(fillFromBooking(edited, fromRecords, typedIn).billTo.name, "Maria Santos", "what was typed by hand stays");
assert.equal(fillFromBooking(edited, fromRecords, typedIn).plate, "XYZ 987");
assert.ok(!("bookingRef" in fillFromBooking({ ...blankForm, bookingRef: null } as typeof blankForm, typedIn, null)), "only its own fields come back");

console.log("✓ a booking follows its work: forward only, never out of Cancelled; quoted ones are marked; details fill in without overwriting");

// ---- Job orders: stock out and actual cost -----------------------------------------

const jobLine = (over: Partial<JobOrderLine>): JobOrderLine => ({
  id: randomUUID(),
  section: "parts",
  description: "Oil filter C-110",
  qty: 2,
  unit: "pcs",
  unitPriceCents: 45_000,
  quotedCostCents: 30_000,
  sku: "SKU-1",
  stock: null,
  ...over,
});
const takenStock = (costCents: number, returned = false) => ({
  moveRef: "MV-1",
  quantity: 2,
  costCents,
  batches: [{ batchRef: "BT-1", quantity: 2, unitCostCents: costCents / 2 }],
  takenAt: new Date(),
  returnMoveRef: returned ? "MV-2" : null,
});

assert.equal(stockStateOf(jobLine({})), "waiting", "a linked part waits for its stock");
assert.equal(stockStateOf(jobLine({ section: "labor" })), "none", "labor never touches Inventory");
assert.equal(stockStateOf(jobLine({ sku: null })), "none", "a part typed without an Inventory link is left alone");
assert.equal(stockStateOf(jobLine({ stock: takenStock(64_000) })), "taken");
assert.equal(stockStateOf(jobLine({ stock: takenStock(64_000, true) })), "returned");

const stockPlan = linesToTake([
  jobLine({ description: "Filter" }),
  jobLine({ description: "Engine oil", qty: 4.5, unit: "L" }),
  jobLine({ description: "Labor", section: "labor" }),
  jobLine({ description: "Already taken", stock: takenStock(60_000) }),
]);
assert.deepEqual(stockPlan.take.map((line) => line.description), ["Filter"], "only waiting parts in whole units are taken");
assert.equal(stockPlan.refused.length, 1, "a part in fractions of a unit is refused with a reason, not rounded");
assert.match(stockPlan.refused[0], /whole units/);

// Quoted ₱300 a unit; the oldest batches actually cost ₱320 a unit.
const jobCosting = jobOrderCosting(
  [
    jobLine({ stock: takenStock(64_000) }),
    jobLine({ section: "labor", sku: null, qty: 1, unitPriceCents: 80_000, quotedCostCents: null }),
  ],
  0,
);
assert.equal(jobCosting.quoted.costCents, 60_000, "2 × ₱300 quoted");
assert.equal(jobCosting.actual.costCents, 64_000, "2 units at what their batches cost");
assert.equal(jobCosting.actual.marginCents, 90_000 - 64_000, "labor with no cost stays out of the margin, as on the quotation");
assert.equal(jobCosting.stockLines, 1);
const returnedCosting = jobOrderCosting([jobLine({ stock: takenStock(64_000, true) })], 0);
assert.equal(returnedCosting.actual.costCents, 60_000, "stock put back no longer costs the job; the quoted cost stands in");
assert.equal(returnedCosting.stockLines, 0);
const waitingCosting = jobOrderCosting([jobLine({})], 10_000);
assert.equal(waitingCosting.actual.costCents, waitingCosting.quoted.costCents, "nothing taken: actual is the quoted cost");
assert.equal(waitingCosting.actual.marginCents, 90_000 - 60_000 - 10_000, "the discount comes off both");

assert.equal(
  usedForLabel({ billTo: { name: " Juan Cruz ", company: "" }, vehicle: { plate: "ABC 123" } }),
  "Juan Cruz · ABC 123",
  "a part names the customer and the car it went to",
);
assert.equal(usedForLabel({ billTo: { name: "", company: "LGU Davao" }, vehicle: { plate: "" } }), "LGU Davao", "the company when there is no person, no dangling dot");

console.log("✓ job orders take linked parts from stock in whole units; actual cost from the batches, quoted where none taken; parts name who they were used for");

const priceList: QuotePriceItem[] = [
  { section: "labor", description: "Turbo cleaning", unit: "", unitPriceCents: 350_000, costCents: null, useCount: 3, lastUsedDay: "" },
  { section: "labor", description: "Remove/Install Injectors", unit: "", unitPriceCents: 85_000, costCents: null, useCount: 1, lastUsedDay: "" },
  { section: "parts", description: "Injector washers", unit: "pc", unitPriceCents: 75_000, costCents: 50_000, useCount: 2, lastUsedDay: "" },
  { section: "labor", description: "Turbo replacement", unit: "", unitPriceCents: 900_000, costCents: null, useCount: 1, lastUsedDay: "" },
];

assert.equal(descriptionKey("Remove/Install  Injectors!"), "remove install injectors");
assert.equal(matchPriceItem("remove - install injectors", "labor", priceList)?.unitPriceCents, 85_000, "punctuation does not matter");
assert.equal(matchPriceItem("Turbo clean", "labor", priceList)?.description, "Turbo cleaning", "a shared stem matches");
assert.equal(matchPriceItem("Turbo", "labor", priceList), null, "one shared word of two is not enough");
assert.equal(matchPriceItem("Injector washers", "labor", priceList), null, "parts never price labor");
assert.equal(matchPriceItem("Oil change", "labor", priceList), null);

console.log("✓ price list matching errs towards no match");

const email = defaultQuoteEmail(
  { ref: "QT-1001", billTo: { name: "Sumifru", company: "" }, vehicle: { plate: "WQN 733", makeModel: "Fortuner 2015" }, totals },
  "AUTOBLITZ",
  "0915-5146520",
);
assert.equal(email.subject, "Quotation QT-1001 from AUTOBLITZ");
assert.ok(email.body.includes("Fortuner 2015 (WQN 733)") && email.body.includes("PHP 75,600.00"));
assert.ok(!/cost|margin/i.test(email.body), "the email never mentions cost or margin");

console.log("✓ email wording");

// ---- Signatures ---------------------------------------------------------------------
{
  const ink = "data:image/png;base64,AAAA";
  const signers = [
    { id: "SG-1", name: "Juan Dela Cruz", image: `${ink}1` },
    { id: "SG-2", name: "Ma. Santos", image: `${ink}2` },
  ];
  assert.equal(signerKey("  Juan   DELA cruz. "), "juan dela cruz", "case, spacing and full stops are ignored");
  assert.equal(signerFor("juan dela cruz", signers)?.id, "SG-1");
  assert.equal(signerFor("Ma Santos", signers)?.id, "SG-2", "Ma. and Ma match");
  assert.equal(signerFor("Juan", signers), null, "a first name alone is not the same person");
  assert.equal(signerFor("", signers), null, "a blank box never takes a signature");

  const settings = quoteSettingsOf({
    address: "", contact: "", notes: "", footer: "", markupPercent: 50,
    signers, signOff: { manager: "MA. SANTOS", accounting: "Rosa" },
  });
  assert.deepEqual(settings.signOff, { accounting: "Rosa", headTechnician: "", manager: "MA. SANTOS" }, "missing sign-off names read as blank");
  const rows = signatureBoxes(
    { serviceAdvisor: "Juan Dela Cruz", technician: "Pedro", billTo: { customerRef: null, name: "Juan Dela Cruz", company: "", address: "", phone: "", email: "" } },
    settings,
  );
  assert.deepEqual(
    rows.flat().map((box) => [box.label, box.name, box.image]),
    [
      ["Service Advisor:", "Juan Dela Cruz", `${ink}1`],
      ["Assigned Technician:", "Pedro", null],
      ["Customer:", "Juan Dela Cruz", null],
      ["Accounting:", "Rosa", null],
      ["Head Technician:", "", null],
      ["Manager:", "MA. SANTOS", `${ink}2`],
    ],
    "each box prints its name and, when one is saved, that person's signature; the customer always signs by hand",
  );
  assert.deepEqual(quoteSettingsOf(undefined).signers, [], "no settings, no signatures");
}
console.log("✓ signatures: names match however typed, each box takes only its own signer's, the customer signs by hand");

// ---- Part two: the photo path -------------------------------------------------

assert.equal(parseQuotePhotoRead(null), null);
assert.equal(parseQuotePhotoRead({ kind: "receipt", lines: [], warnings: [] }), null, "an unknown kind is refused");

const written = parseQuotePhotoRead({
  kind: "written_estimate",
  summary: "Handwritten estimate.",
  customerName: "Sumifru",
  customerPhone: "",
  plate: "wqn 733",
  makeModel: "Fortuner 2015",
  odometerKm: null,
  lines: [
    { section: "labor", description: "Turbo cleaning", qty: 1, unit: "", unitPrice: null, cost: null },
    { section: "labor", description: "EGR cleaning", qty: 1, unit: "", unitPrice: 4500, cost: null },
    { section: "parts", description: "Engine support", qty: 2, unit: "pc", unitPrice: null, cost: 1500 },
    { section: "parts", description: "Mystery part", qty: 0, unit: "", unitPrice: -5, cost: null },
    { section: "fees", description: "Not a section", qty: 1, unit: "", unitPrice: 1, cost: null },
  ],
  warnings: ["Line 4 is smudged."],
});
assert.ok(written);
assert.equal(written.plate, "WQN 733");
assert.equal(written.lines.length, 4, "a line in no known section is dropped");
assert.equal(written.lines[3].qty, 1, "an impossible quantity becomes 1");
assert.equal(written.lines[3].unitPrice, null, "a negative price is no price");

const drafted = draftLinesFromRead(written, priceList);
assert.equal(drafted[0].unitPriceCents, null, "no price in the photo: left for a person, though the price list has one");
assert.equal(drafted[0].origin, "photo");
assert.equal(drafted[1].unitPriceCents, 450_000, "a price in the photo is used as written");
assert.equal(drafted[1].origin, "photo");
assert.equal(drafted[2].unitPriceCents, null, "a cost in the photo is never made a price");
assert.equal(drafted[2].costCents, 150_000, "but is kept as the internal cost");
assert.equal(drafted[3].unitPriceCents, null, "nothing to go on: left for a person to price");

const vehicle = parseQuotePhotoRead({
  kind: "vehicle_photo",
  summary: "Engine bay with an oil leak.",
  customerName: "",
  customerPhone: "",
  plate: "",
  makeModel: "",
  odometerKm: null,
  lines: [
    ...Array.from({ length: 12 }, (_, index) => ({
      section: "labor",
      description: index === 1 ? "turbo cleaning" : index === 0 ? "Turbo cleaning" : `Check ${index}`,
      qty: 1,
      unit: "",
      unitPrice: 9999,
      cost: 5000,
    })),
  ],
  warnings: [],
});
assert.ok(vehicle);
assert.equal(vehicle.lines.length, 8, "a vehicle photo proposes eight lines at most");
assert.ok(vehicle.lines.every((entry) => entry.unitPrice === null && entry.cost === null), "and never carries a price the model made up");
const suggested = draftLinesFromRead(vehicle, priceList);
assert.equal(suggested.length, 7, "the same suggestion twice is folded");
assert.ok(suggested.every((entry) => entry.origin === "suggested"), "every suggestion stays marked as one");
assert.ok(suggested.every((entry) => entry.unitPriceCents === null), "nor with a price");

const request = parseQuotePhotoRead({
  kind: "service_request",
  summary: "Maintenance service request for a clutch repair.",
  customerName: "",
  company: "Sumifru Philippines Corporation",
  customerPhone: "",
  plate: "lgu 881",
  makeModel: "Isuzu 2007 MT",
  odometerKm: null,
  lines: [
    { section: "parts", description: "Clutch lining", qty: 1, unit: "", unitPrice: null, cost: null },
    { section: "labor", description: "Turbo cleaning", qty: 1, unit: "", unitPrice: null, cost: null },
  ],
  warnings: [],
});
assert.ok(request, "a repair request is a kind the reader knows");
assert.equal(request.company, "Sumifru Philippines Corporation", "the requesting company is kept for Bill to");
assert.equal(request.plate, "LGU 881");
const requested = draftLinesFromRead(request, priceList);
assert.equal(requested.length, 2, "every repair asked for becomes a line");
assert.ok(requested.every((entry) => entry.unitPriceCents === null), "each left for a person to price");

console.log("✓ photo replies validated; prices only from the photo, costs kept; suggestions never priced by the model; repair requests become lines");

// ---- Part two, continued: costing from stock and suppliers ---------------------------

const sources: QuoteCostSource[] = [
  {
    keys: ["injector washer", "inj washer copper"],
    label: "Injector washer",
    sku: "SKU-1001",
    unit: "pc",
    costCents: 50_000,
    kind: "stock",
    note: "Stock: PO 37321", supplierName: "",
    batches: [{ batchRef: "BT-1", label: "PO 37321", supplier: "Sanden", left: 4, unitCostCents: 50_000 }],
  },
  {
    keys: ["engine support aftermarket"],
    label: "Engine support aftermarket",
    sku: null,
    unit: "pc",
    costCents: 160_000,
    kind: "supplier",
    note: "Supplier A · Oct 02, 2026", supplierName: "",
    batches: [],
  },
];

assert.equal(findCostSource("Inj. washer (copper)", sources)?.sku, "SKU-1001", "a supplier's wording finds the stocked part");
assert.equal(findCostSource("Injector washers", sources)?.sku, "SKU-1001", "a plural finds it too");
assert.equal(findCostSource("Turbo cleaning", sources), null, "labor and unknown parts have no cost on record");
assert.equal(markupOf(75_000, 50_000), 50, "cost 500, price 750 is the 50% markup");
assert.equal(markupOf(225_000, 160_000), 41);

const risen = checkLineCost(
  { section: "parts", description: "Engine support aftermarket", unitPriceCents: 225_000, costCents: 150_000 },
  sources,
);
assert.ok(risen?.risen, "the supplier now charges 1,600, above the 1,500 on the line");
assert.equal(risen?.markupWas, 50, "the line was priced at 50% over its own cost");
assert.equal(risen?.markupNow, 41, "and at 2,250 the markup over today's cost is 41%");

const available = checkLineCost(
  { section: "parts", description: "Injector washers", unitPriceCents: 75_000, costCents: null },
  sources,
);
assert.ok(available?.available, "a line with no cost is told one is on record");
assert.equal(
  checkLineCost({ section: "parts", description: "Injector washers", unitPriceCents: 75_000, costCents: 50_000 }, sources),
  null,
  "nothing to say when the line already carries today's cost",
);
assert.equal(
  checkLineCost({ section: "labor", description: "Injector washers", unitPriceCents: 75_000, costCents: null }, sources),
  null,
  "labor is never costed from stock",
);

const costedDraft = applyCostSources(
  [
    line("parts", "Injector washers", 4, null),
    line("parts", "Engine support aftermarket", 2, 2400),
    line("parts", "Gasket kit", 1, null),
    line("labor", "Injector washers", 1, null),
  ],
  sources,
);
assert.equal(costedDraft[0].costCents, 50_000, "an uncosted part takes the cost on record");
assert.equal(costedDraft[0].unitPriceCents, null, "and its price is left for a person");
const netOfLess = readNetCost("500.00", "5%");
assert.deepEqual(netOfLess, { netCents: 47_500, less: { listCents: 50_000, percent: 5, amountCents: 2_500 } }, "a percentage off the cost");
assert.equal(readNetCost("500.00", "20.50")?.netCents, 47_950, "or a fixed amount");
assert.deepEqual(readNetCost("", "5%"), { netCents: null, less: null });
assert.equal(readNetCost("500.00", "500"), undefined, "never the whole cost");
assert.equal(
  checkLineCost({ section: "parts", description: "Injector washers", unitPriceCents: 75_000, costCents: 47_500, costLess: netOfLess!.less }, sources),
  null,
  "a cost less its discount is not a cost that has gone up",
);
assert.equal(costedDraft[0].costNote, "Stock: PO 37321", "and says where the cost came from");
assert.equal(costedDraft[0].batchRef, "BT-1", "the only delivery on hand needs no choosing");

// Two deliveries of the same part at different costs: the person chooses.
const twoLots: QuoteCostSource[] = [
  { ...sources[0], costCents: 54_000, batches: [{ batchRef: "BT-2", label: "PO 37415", supplier: "", left: 10, unitCostCents: 54_000 }, ...sources[0].batches] },
];
assert.equal(costNow(twoLots[0], null), null, "no cost is assumed while none is chosen");
assert.equal(costNow(twoLots[0], "BT-2")?.costCents, 54_000);
assert.equal(costNow(twoLots[0], "BT-1")?.note, "Stock: PO 37321");
assert.equal(costNow(twoLots[0], "BT-0"), null, "nor once the one chosen is used up");
const [unchosen] = applyCostSources([line("parts", "Injector washers", 4, null)], twoLots);
assert.deepEqual([unchosen.sku, unchosen.costCents, unchosen.batchRef], ["SKU-1001", null, undefined], "a draft is linked, and left for a person to choose");
const washer = { section: "parts", description: "Injector washers", unitPriceCents: 75_000, costCents: 50_000 } as const;
assert.equal(checkLineCost({ ...washer, batchRef: "BT-1" }, twoLots), null, "a dearer delivery is no warning for a line from the other");
assert.equal(checkLineCost(washer, twoLots), null);
assert.equal(checkLineCost({ ...washer, batchRef: "BT-2" }, twoLots)?.source.costCents, 54_000);

assert.equal(costNow(twoLots[0], "BT-1")?.supplierName, "Sanden", "the supplier is the one the chosen stock came from");
assert.equal(costedDraft[0].supplier, "Sanden");
const choosing = (supplier: string, batchRef: string | null, chosen: string) => supplierOnChoice({ supplier, batchRef }, twoLots[0], chosen);
assert.equal(choosing("Typed", null, "Sanden"), "Sanden", "choosing stock fills in who it came from");
assert.equal(choosing("Sanden", "BT-1", ""), "", "a name filled in from other stock does not stay on");
assert.equal(choosing("Typed", "BT-1", ""), "Typed", "one a person typed does");

const heldFrom = (...refs: string[]) => ({
  sku: "SKU-1001",
  qty: 2,
  batchRef: "BT-1",
  stock: {
    moveRef: "MV-1", quantity: 2, costCents: 1, takenAt: new Date(), returnMoveRef: null,
    batches: refs.map((batchRef) => ({ batchRef, quantity: 1, unitCostCents: 1 })),
  },
});
const chosenNow = (batchRef: string | null, qty = 2) => ({ sku: "SKU-1001", qty, batchRef });
assert.equal(keepsStock(heldFrom("BT-1"), chosenNow("BT-1")), true, "saved with nothing changed, the stock stays");
assert.equal(keepsStock(heldFrom("BT-1", "BT-2"), chosenNow("BT-1")), true, "also when the job order mixed two");
assert.equal(keepsStock(heldFrom("BT-1"), chosenNow(null)), true);
assert.equal(keepsStock(heldFrom("BT-1"), chosenNow("BT-2")), false, "another delivery chosen puts it back and takes that one");
assert.equal(keepsStock(heldFrom("BT-2"), chosenNow("BT-2")), true, "unless that is the one it came from");
assert.equal(keepsStock(heldFrom("BT-1"), chosenNow("BT-1", 3)), false);
assert.equal(costedDraft[1].unitPriceCents, 240_000, "a price already on the line is never changed");
assert.equal(costedDraft[1].costCents, 160_000);
assert.equal(costedDraft[2].costCents, null, "a part with nothing on record stays uncosted");
assert.equal(costedDraft[3].costCents, null, "labor is left alone");

console.log("✓ costing: wordings and plurals find the part; risen costs and markups; drafts costed without touching prices");

// ---- Part three: the database -------------------------------------------------

const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
const db = mongo.db(process.env.MONGODB_DB_NAME!);
const businessId = `QUOTE-CHECK-${randomUUID().slice(0, 8)}`;

try {
  for (const index of QUOTATION_INDEXES) {
    await db.collection(index.collection).createIndex(index.keys, index.options ?? {});
  }
  console.log(`✓ ${QUOTATION_INDEXES.length} quotation indexes present on ${process.env.MONGODB_DB_NAME}`);

  const items = db.collection("quotePriceItems");
  // The same upsert `rememberLines` runs, scoped the way `tenantScope` scopes it.
  const remember = (description: string, pesos: number) =>
    items.updateOne(
      { businessId, section: "labor", key: descriptionKey(description) },
      {
        $set: { description, unit: "", unitPriceCents: pesos * 100, lastUsedAt: new Date() },
        $inc: { useCount: 1 },
        $setOnInsert: { createdAt: new Date(), costCents: null },
      },
      { upsert: true },
    );
  await remember("Turbo cleaning", 3500);
  await remember("TURBO CLEANING", 3800);
  const stored = await items.find({ businessId }).toArray();
  assert.equal(stored.length, 1, "one entry per wording");
  assert.equal(stored[0].unitPriceCents, 380_000, "the latest price wins");
  assert.equal(stored[0].useCount, 2, "and the count says how often it was quoted");

  await assert.rejects(
    items.insertOne({ businessId, section: "labor", key: "turbo cleaning", description: "x" }),
    (error: { code?: number }) => error.code === 11000,
    "the unique index refuses a second entry for the same wording",
  );

  const quotes = db.collection("quotations");
  await quotes.insertOne({ businessId, ref: "QT-1001" });
  await assert.rejects(
    quotes.insertOne({ businessId, ref: "QT-1001" }),
    (error: { code?: number }) => error.code === 11000,
    "two quotations cannot share a quote number",
  );
  console.log("✓ price list keeps one entry per wording; quote numbers are unique");

  const history = db.collection("quotationRevisions");
  await history.insertOne({ businessId, quotationRef: "QT-1001", revision: 1 });
  await assert.rejects(
    history.insertOne({ businessId, quotationRef: "QT-1001", revision: 1 }),
    (error: { code?: number }) => error.code === 11000,
    "a superseded revision is written once; a racing second save is refused",
  );

  const jobs = db.collection("jobOrders");
  await jobs.insertOne({ businessId, ref: "JO-1001", quotationRef: "QT-1001" });
  await assert.rejects(
    jobs.insertOne({ businessId, ref: "JO-1002", quotationRef: "QT-1001" }),
    (error: { code?: number; keyPattern?: Record<string, unknown> }) =>
      error.code === 11000 && Boolean(error.keyPattern && "quotationRef" in error.keyPattern),
    "one quotation cannot become two job orders",
  );
  console.log("✓ revisions are kept once each; a quotation converts to one job order only");
} finally {
  for (const name of ["quotePriceItems", "quotations", "quotePhotos", "quotationRevisions", "quoteEvents", "jobOrders"]) {
    await db.collection(name).deleteMany({ businessId });
  }
  await mongo.close();
}

console.log("✓ test records removed");
