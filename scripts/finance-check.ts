/**
 * Finance rehearsal.
 *
 *   npm run finance:check
 *
 * Part one proves the Monthly Income Report on the specification's own
 * example (September 2026: sales 2,800,000, costs 1,950,000, net income
 * 850,000, margin 30.4%), with records from other months, void ones and
 * unpaid ones mixed in, and checks it against a total made by hand.
 *
 * Part two-b proves the Financial Standing Report on the owner's own July 2026
 * cash flow statement: every section total, total expenses 1,500,689.06 and
 * net income 316,208.61, the same as the Income Report, with receivables and
 * payables left out.
 *
 * Part two proves what is held and owed on a day: balances from opening plus
 * payments, transfers that move money without changing the total, what is
 * still owed on a day, the position worked out independently, and that one
 * account cannot be counted twice.
 *
 * Part two-c is the cost of sales: the costing sheet counts every purchase
 * once, whether or not it was billed, by any of the ways a bill can be for it.
 *
 * Part three covers AR aging and the 90+ day control, part four the AP status
 * groups, part five the Manila periods and report titles.
 *
 * Part five-b covers the closing items: fees (10,000 gross less 300 MDR is a
 * 9,700 deposit, the 300 a cost of its month; a transfer still changes no
 * income), the duplicate check on reference, name, date and amount, and the
 * old-and-new record a correction keeps; and Money In and Money Out entered
 * on their own, where only a sale or an expense touches Income; and the
 * invoice and receipt intake: what the AI's answer may contain, what sends a
 * reading to Needs Review, and what a confirmed posting must have.
 *
 * Part six makes sure the indexes exist on the configured database (a no-op
 * when they do), then proves the controls they carry: one record per real
 * account (a passbook cannot repeat its bank account), one invoice per
 * number, one bill per receipt, one copy of each report revision. It writes
 * only under a throwaway business id and removes it.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { FINANCE_INDEXES } from "@/lib/data/finance";
import {
  FEE_LINE,
  OPEN_SECTIONS,
  STATEMENT_ORDER,
  blockFigure,
  categoryFor,
  defaultSection,
  editedCategory,
  deleteReason,
  expenseHref,
  expenseParts,
  placeExpense,
  printedLine,
  statementBlocks,
  statementChanges,
  statementFigures,
  tidyLine,
  type StatementBill,
} from "@/lib/expenses";
import { moveStart } from "@/lib/account-start";
import { costSheetRows, jobBills, settleCosts } from "@/lib/cost-of-sales";
import { allPurchases } from "@/lib/purchase-records";
import { figureAt, holdRows } from "@/lib/figure-rows";
import { inventedNumbers, parseFinanceSummary, summaryFacts } from "@/lib/finance-summary";
import { INTAKE_SCHEMA, intakeDay, intakePostProblem, intakeReviewReasons, parseIntakeExtraction } from "@/lib/finance-intake";
import {
  EXPENSE_CATEGORIES,
  FEE_CATEGORY,
  MONEY_NATURES,
  moneyEntryProblem,
  changeSummary,
  noteBeyond,
  describeFeeRule,
  feeFromRule,
  feeProblem,
  feeRuleProblem,
  fieldChanges,
  findDuplicates,
  formatFeeLine,
  netMovementCents,
  sameText,
  settledCents,
  accountIdentity,
  accountInputProblem,
  accountRows,
  costRowsIn,
  figureOf,
  lowestBalance,
  transferProblem,
  apStatusGroup,
  ar90Problems,
  billInputProblem,
  billPayState,
  billPaymentProblem,
  NO_PAPERS,
  paperColumns,
  paperFields,
  papersLabel,
  papersProblem,
  collectionProblem,
  followUpProblems,
  invoiceInputProblem,
  isOver90,
  nextInvoiceNumber,
  termsDays,
  arAgingBucket,
  daysOutstanding,
  dueLabel,
  figureAddsUp,
  annualIncomeFigures,
  incomeChanges,
  incomeFigures,
  netMarginPercent,
  reconcile,
  reportTitle,
  monthsToClose,
  yearsToClose,
  standingAttention,
  standingFigures,
  type StandingBill,
  type StandingInvoice,
  type StandingPayment,
} from "@/lib/finance";
import {
  addMonths,
  daysBetween,
  monthDays,
  monthKeyOf,
  monthLabel,
  monthOfRange,
  monthsOfRange,
  rangeLabel,
  monthToClose,
  monthWindow,
  monthsOfYear,
} from "@/lib/finance-periods";
import { PAYMENT_TYPES, paymentTypeProblem, pickPaymentType, suggestPaymentTypes, tidyPaymentType } from "@/lib/payment-types";
import { dailySales, saleLabel, saleParticulars } from "@/lib/daily-sales";
import { bareDocNumber, clientKey, docTypeOf, nextDocNumber, resolveDocTypes, storedDocNumber } from "@/lib/finance-clients";
import type { ArFollowUp, BillDocument, DailySale, ExpenseCategory, ExpenseSection, JobOrderDocument, MoneyAccount, ReceiptDocument } from "@/types";

const peso = (amount: number) => Math.round(amount * 100);

// ---- Part one: the Monthly Income Report -------------------------------------

function invoice(ref: string, invoiceDate: string, pesos: number, status: "open" | "void" = "open"): StandingInvoice {
  return { ref, number: ref.replace("INV-", ""), customerName: `Customer ${ref}`, invoiceDate, dueDate: invoiceDate, amountCents: peso(pesos), status };
}

function bill(ref: string, billDate: string, pesos: number, category: ExpenseCategory, dueDate = billDate, status: "open" | "void" = "open"): StandingBill {
  return { ref, payee: `Payee ${ref}`, reference: "", billDate, dueDate, amountCents: peso(pesos), category, status };
}

const invoices: StandingInvoice[] = [
  invoice("INV-1", "2026-09-01", 1_200_000),
  invoice("INV-2", "2026-09-15", 900_000),
  invoice("INV-3", "2026-09-30", 700_000),
  // Not September: the day before and the day after, and a void one inside.
  invoice("INV-4", "2026-08-31", 500_000),
  invoice("INV-5", "2026-10-01", 400_000),
  invoice("INV-6", "2026-09-20", 99_999, "void"),
];

const bills: StandingBill[] = [
  bill("BL-1", "2026-09-02", 800_000, "parts", "2026-10-02"),
  bill("BL-2", "2026-09-30", 600_000, "payroll"),
  bill("BL-3", "2026-09-05", 200_000, "rent"),
  bill("BL-4", "2026-09-10", 150_000, "utilities"),
  bill("BL-5", "2026-09-12", 120_000, "advertising"),
  bill("BL-6", "2026-09-25", 80_000, "shop-supplies"),
  bill("BL-7", "2026-08-31", 333_000, "parts"),
  bill("BL-8", "2026-09-26", 44_000, "contractors", "2026-09-26", "void"),
];

const september = incomeFigures("2026-09", invoices, bills);
assert.equal(september.sales.cents, peso(2_800_000));
assert.equal(september.costs.cents, peso(1_950_000));
assert.equal(september.netIncomeCents, peso(850_000));
assert.equal(september.netMarginPercent, 30.4);
console.log("✓ September 2026 example: sales 2,800,000 - costs 1,950,000 = 850,000, margin 30.4%");

// Acceptance test 1: the same month totalled by hand, outside the rules.
const byHandSales = invoices
  .filter((entry) => entry.status === "open" && entry.invoiceDate.startsWith("2026-09"))
  .reduce((sum, entry) => sum + entry.amountCents, 0);
const byHandCosts = bills
  .filter((entry) => entry.status === "open" && entry.billDate.startsWith("2026-09"))
  .reduce((sum, entry) => sum + entry.amountCents, 0);
assert.equal(september.netIncomeCents, byHandSales - byHandCosts);
console.log("✓ net income matches sales minus costs totalled by hand");

assert.deepEqual(
  september.sales.rows.map((row) => row.ref),
  ["INV-1", "INV-2", "INV-3"],
  "only invoices dated in the month, none void",
);
assert.ok(!september.costs.rows.some((row) => row.ref === "BL-7" || row.ref === "BL-8"));
console.log("✓ only records dated in the month count; void ones never do");

assert.ok(figureAddsUp(september.sales) && figureAddsUp(september.costs));
const categoryTotal = EXPENSE_CATEGORIES.reduce((sum, { key }) => {
  assert.ok(figureAddsUp(september.byCategory[key]));
  return sum + september.byCategory[key].cents;
}, 0);
assert.equal(categoryTotal, september.costs.cents);
assert.equal(september.byCategory.parts.cents, peso(800_000));
assert.equal(september.byCategory.contractors.cents, 0);
console.log("✓ every income figure adds up to its rows; the nine categories add up to costs");

assert.deepEqual(
  Object.keys(september).sort(),
  ["byCategory", "costs", "month", "netIncomeCents", "netMarginPercent", "sales"],
  "the income report carries no balance, receivable, payable or position",
);
assert.equal(netMarginPercent(peso(-50_000), 0), null);
assert.equal(netMarginPercent(peso(-50_000), peso(200_000)), -25);
console.log("✓ income carries no cash, bank, AR, AP or position; no margin without sales");

// ---- Part two: the Financial Standing Report ---------------------------------

function account(ref: string, type: MoneyAccount["type"], openingPesos: number, openingDate = "2026-09-01", bankKind?: MoneyAccount["bankKind"]): MoneyAccount {
  return { ref, type, bankKind, name: ref, institution: "", numberLast4: "", openingBalanceCents: peso(openingPesos), openingDate, active: true };
}

function payment(ref: string, accountRef: string, direction: "in" | "out", pesos: number, paidOn: string, link: Partial<StandingPayment> = {}): StandingPayment {
  return { ref, accountRef, direction, kind: "other", amountCents: peso(pesos), paidOn, note: "", status: "recorded", ...link };
}

const accounts: MoneyAccount[] = [
  account("MA-CASH", "cash", 50_000),
  account("MA-BANK", "bank", 1_000_000, "2026-09-01", "account"),
  account("MA-PASS", "bank", 250_000, "2026-09-01", "passbook"),
  account("MA-GCASH", "ewallet", 10_000),
  // Opened after the day asked about, so not there yet.
  account("MA-LATE", "bank", 999_999, "2026-10-01", "account"),
];

const payments: StandingPayment[] = [
  payment("PY-1", "MA-BANK", "in", 1_200_000, "2026-09-20", { kind: "collection", invoiceRef: "INV-1" }),
  payment("PY-2", "MA-CASH", "in", 300_000, "2026-09-22", { kind: "collection", invoiceRef: "INV-2" }),
  payment("PY-3", "MA-PASS", "out", 200_000, "2026-09-05", { kind: "bill", billRef: "BL-3" }),
  payment("PY-4", "MA-BANK", "out", 500_000, "2026-09-30", { kind: "bill", billRef: "BL-1" }),
  // A transfer: cash banked, one record out of cash and into the bank.
  payment("PY-5", "MA-CASH", "out", 100_000, "2026-09-25", { kind: "transfer", toAccountRef: "MA-BANK" }),
  // After the day asked about, and a void one: neither counts.
  payment("PY-7", "MA-BANK", "in", 700_000, "2026-10-02", { kind: "collection", invoiceRef: "INV-3" }),
  { ...payment("PY-8", "MA-CASH", "out", 40_000, "2026-09-28"), status: "void" },
];

const standing = standingFigures("2026-09-30", accounts, payments, invoices, bills);

const cash = 50_000 + 300_000 - 100_000;
const bank = 1_000_000 + 1_200_000 - 500_000 + 100_000 + (250_000 - 200_000);
const ewallet = 10_000;
// INV-1 paid; INV-2 has 600,000 left; INV-3 unpaid on the 30th; INV-4 unpaid;
// INV-5 issued later; INV-6 void.
const receivable = 0 + 600_000 + 700_000 + 500_000;
// BL-1 has 300,000 left; BL-3 paid; BL-7 unpaid; BL-8 void; the rest unpaid.
const payable = 300_000 + 600_000 + 150_000 + 120_000 + 80_000 + 333_000;

assert.equal(standing.cash.cents, peso(cash));
assert.equal(standing.bank.cents, peso(bank));
assert.equal(standing.ewallet.cents, peso(ewallet));
assert.equal(standing.receivable.cents, peso(receivable));
assert.equal(standing.payable.cents, peso(payable));
console.log("✓ balances: opening plus payments up to the day; later and void payments left out");

// Acceptance test 2: the position worked out independently of the rules.
assert.equal(standing.positionCents, peso(cash + bank + ewallet + receivable - payable));
console.log(`✓ position = Cash + Bank/Passbook + E-wallet + AR - AP (${(standing.positionCents / 100).toLocaleString("en-US")})`);

for (const figure of [standing.cash, standing.bank, standing.ewallet, standing.receivable, standing.payable]) {
  assert.ok(figureAddsUp(figure));
}
console.log("✓ every standing figure adds up to its rows");

const withoutTransfer = standingFigures(
  "2026-09-30",
  accounts,
  payments.filter((entry) => entry.kind !== "transfer"),
  invoices,
  bills,
);
assert.equal(withoutTransfer.positionCents, standing.positionCents);
assert.notEqual(withoutTransfer.cash.cents, standing.cash.cents);
console.log("✓ a transfer moves money between accounts without changing the position");

// Acceptance test 3: the same balance cannot be counted twice.
const passbookRows = standing.bank.rows.filter((row) => row.ref === "MA-PASS" && row.kind === "opening");
assert.equal(passbookRows.length, 1);
assert.ok(!standing.cash.rows.some((row) => row.ref === "MA-PASS"));
assert.throws(() => standingFigures("2026-09-30", [...accounts, accounts[1]], payments, invoices, bills), /counted twice/);
assert.equal(accountIdentity("BDO", "0012-3456-7890"), accountIdentity(" bdo ", "001234567890"));
assert.notEqual(accountIdentity("BDO", "001234567890"), accountIdentity("BPI", "001234567890"));
assert.equal(accountIdentity("", ""), null);
console.log("✓ a passbook counts once, under Bank/Passbook; one account cannot be listed twice or registered twice");

// Bank accounts and passbooks are shown as separate lines that add up to Bank/Passbook once.
assert.equal(standing.bankAccounts.cents + standing.passbooks.cents, standing.bank.cents);
assert.ok(standing.passbooks.rows.every((row) => row.accountRef === "MA-PASS"));
assert.ok(!standing.bankAccounts.rows.some((row) => row.accountRef === "MA-PASS"));
assert.ok(figureAddsUp(standing.bankAccounts) && figureAddsUp(standing.passbooks));
console.log("✓ bank accounts and passbooks are separate lines that add up to Bank/Passbook, each account once");

// The exceptions listed under the position, for the same day.
const attention = standingAttention("2026-09-30", standing, invoices, bills, [
  { ref: "RC-1", accountRef: "MA-CASH", asOf: "2026-09-28", differenceCents: peso(-500), status: "open" },
  { ref: "RC-2", accountRef: "MA-CASH", asOf: "2026-10-05", differenceCents: peso(-200), status: "open" },
  { ref: "RC-3", accountRef: "MA-BANK", asOf: "2026-09-15", differenceCents: peso(100), status: "resolved" },
]);
assert.deepEqual(attention.apOverdue.rows.map((row) => row.ref).sort(), ["BL-4", "BL-5", "BL-6", "BL-7"]);
assert.deepEqual(attention.apDue7.rows.map((row) => row.ref).sort(), ["BL-1", "BL-2"]);
assert.equal(attention.apDue7.rows.find((row) => row.ref === "BL-1")!.amountCents, peso(300_000), "what is still owed, not the original");
assert.deepEqual(attention.differences.rows.map((row) => row.ref), ["RC-1"], "open, and counted on or before the day");
assert.deepEqual(attention.ar90.rows, [], "nothing 90 days old on Sep 30");
const december = standingFigures("2026-12-15", accounts, payments, invoices, bills);
const later = standingAttention("2026-12-15", december, invoices, bills, []);
assert.deepEqual(later.ar90.rows.map((row) => row.ref).sort(), ["INV-2", "INV-4"]);
assert.equal(later.ar90.cents, peso(600_000 + 500_000));
for (const figure of [attention.apOverdue, attention.apDue7, attention.differences, later.ar90]) assert.ok(figureAddsUp(figure));
console.log("✓ standing exceptions: AR 90+, overdue AP, AP due in 7 days and open count differences, each for the same day");

// Acceptance test 6: every outstanding payable is there, not only overdue ones.
const notYetDue = standingFigures("2026-09-30", accounts, payments, invoices, [bill("BL-9", "2026-09-29", 5_000, "other", "2026-12-31")]);
assert.equal(notYetDue.payable.rows.length, 1);
console.log("✓ AP includes bills not yet due");

const bankInRows = standing.bank.rows.filter((row) => row.ref === "PY-5");
const cashOutRows = standing.cash.rows.filter((row) => row.ref === "PY-5");
assert.equal(bankInRows.length, 1);
assert.equal(bankInRows[0].amountCents, peso(100_000));
assert.equal(cashOutRows[0].amountCents, peso(-100_000));
assert.match(bankInRows[0].label, /^Transfer in/);
console.log("✓ a transfer is one record: out of one account, into the other");

// Accounts as typed.
const cashInput = { type: "cash" as const, bankKind: null, name: "Petty cash", institution: "", accountNumber: "", openingBalanceCents: peso(5_000), openingDate: "2026-10-01" };
assert.equal(accountInputProblem(cashInput, "2026-10-16"), null);
assert.match(accountInputProblem({ ...cashInput, type: "bank" }, "2026-10-16")!, /bank account or a passbook/);
assert.match(accountInputProblem({ ...cashInput, type: "bank", bankKind: "passbook", institution: "BDO" }, "2026-10-16")!, /account number/);
assert.equal(accountInputProblem({ ...cashInput, type: "bank", bankKind: "passbook", institution: "BDO", accountNumber: "0012 3456" }, "2026-10-16"), null);
assert.match(accountInputProblem({ ...cashInput, type: "ewallet", institution: "GCash" }, "2026-10-16")!, /mobile number/);
assert.match(accountInputProblem({ ...cashInput, openingDate: "2026-10-17" }, "2026-10-16")!, /not come yet/);
assert.match(accountInputProblem({ ...cashInput, openingBalanceCents: -1 }, "2026-10-16")!, /zero or more/);
console.log("✓ a bank, passbook or e-wallet account needs its number; no future or negative opening balance");

// Transfers as typed.
const cashBox = accounts[0];
const bdo = accounts[1];
const move = { fromRef: cashBox.ref, toRef: bdo.ref, amountCents: peso(1_000), paidOn: "2026-10-01" };
assert.equal(transferProblem(move, cashBox, bdo, "2026-10-16"), null);
assert.match(transferProblem({ ...move, toRef: cashBox.ref }, cashBox, cashBox, "2026-10-16")!, /two different/);
assert.match(transferProblem({ ...move, paidOn: "2026-10-17" }, cashBox, bdo, "2026-10-16")!, /future/);
assert.match(transferProblem({ ...move, paidOn: "2026-08-31" }, cashBox, bdo, "2026-10-16")!, /opening day/);
assert.match(transferProblem(move, cashBox, { ...bdo, active: false }, "2026-10-16")!, /no longer used/);
assert.match(transferProblem({ ...move, amountCents: 0 }, cashBox, bdo, "2026-10-16")!, /above zero/);
console.log("✓ transfers need two active accounts, an amount, and a day after both opened and not in the future");

// A back-dated payment out must not leave a later day below zero.
const box = account("MA-BOX", "cash", 1_000);
const spent = [payment("PY-20", "MA-BOX", "out", 800, "2026-09-20")];
assert.deepEqual(lowestBalance(box, spent, "2026-09-10", "2026-10-16"), { cents: peso(200), dateKey: "2026-09-20" });
const backDated = [...spent, payment("PY-21", "MA-BOX", "out", 500, "2026-09-10", { kind: "transfer", toAccountRef: "MA-BANK" })];
assert.deepEqual(lowestBalance(box, backDated, "2026-09-10", "2026-10-16"), { cents: peso(-300), dateKey: "2026-09-20" });
console.log("✓ a back-dated transfer is checked against every later day, not only its own");

// An account's start moved earlier for older records: every balance from its first start on stays put.
const gcash = account("MA-GC", "ewallet", 20_000, "2026-11-26");
const paidOut = payment("PY-30", "MA-GC", "out", 3_000, "2026-12-14");
const balanceOn = (entry: MoneyAccount, list: StandingPayment[], day: string) => figureOf(accountRows(entry, list, day)).cents;
const start = (pesos: number, day: string, from = gcash, list: StandingPayment[] = [paidOut], countDays: string[] = []) =>
  moveStart(from, { openingBalanceCents: peso(pesos), openingDate: day }, list, countDays);
const movedTo = (result: ReturnType<typeof moveStart>) => {
  assert.ok("account" in result, "problem" in result ? result.problem : "");
  return result.account;
};
const july1 = movedTo(start(5_000, "2026-07-01"));
assert.deepEqual(july1.knownBalance, { cents: peso(20_000), dateKey: "2026-11-26" });
assert.equal(balanceOn(july1, [paidOut], "2026-07-01"), peso(5_000));
assert.equal(balanceOn(july1, [paidOut], "2026-11-25"), peso(5_000));
assert.equal(balanceOn(july1, [paidOut], "2026-11-26"), peso(20_000), "the known balance holds on its day");
assert.equal(balanceOn(july1, [paidOut], "2026-12-20"), balanceOn(gcash, [paidOut], "2026-12-20"), "today is unchanged");
const older = [paidOut, payment("PY-31", "MA-GC", "in", 17_000, "2026-08-01"), payment("PY-32", "MA-GC", "out", 2_000, "2026-09-01")];
assert.equal(balanceOn(july1, older, "2026-09-30"), peso(20_000));
assert.equal(accountRows(july1, older, "2026-12-20").some((row) => row.kind === "unentered"), false, "the line goes once older records explain the balance");
assert.equal(balanceOn(july1, older.slice(0, 2), "2026-12-20"), peso(17_000), "older records never change later balances");
assert.equal(accountRows(july1, older.slice(0, 2), "2026-12-20").find((row) => row.kind === "unentered")!.amountCents, peso(-2_000));
assert.deepEqual(lowestBalance(july1, [payment("PY-33", "MA-GC", "out", 6_000, "2026-08-01")], "2026-08-01", "2026-12-20"), { cents: peso(-1_000), dateKey: "2026-08-01" });
// Moved again, or back; the first start stays the fixed one.
assert.deepEqual(movedTo(start(0, "2026-06-01", july1, older)).knownBalance, { cents: peso(20_000), dateKey: "2026-11-26" });
assert.equal(movedTo(start(20_000, "2026-11-26", july1)).knownBalance, undefined, "put back as it was");
const refused = (result: ReturnType<typeof moveStart>, pattern: RegExp) => assert.match("problem" in result ? result.problem : "", pattern);
refused(start(25_000, "2026-11-26"), /fixed/);
refused(start(20_000, "2026-12-01"), /earlier day/);
refused(start(20_000, "2026-11-26", july1, older), /already recorded on Aug/);
refused(start(5_000, "2026-08-15", july1, older), /already recorded on Aug/);
refused(start(0, "2026-07-01", july1, [payment("PY-34", "MA-GC", "out", 100, "2026-07-02")]), /below zero/);
refused(start(0, "2026-06-01", july1, [paidOut], ["2026-08-01"]), /counted on/);
console.log("✓ an account's start can move earlier for older records; balances since its first start never change");

assert.deepEqual(reconcile(peso(100), peso(100)), { differenceCents: 0, status: "matched" });
assert.deepEqual(reconcile(peso(100), peso(95)), { differenceCents: peso(-5), status: "open" });
console.log("✓ a counted balance that differs from the book stays open");

// ---- Part three: AR aging and the 90+ day control ----------------------------

assert.equal(daysOutstanding("2026-07-18", "2026-10-16"), 90);
assert.equal(daysOutstanding("2026-10-20", "2026-10-16"), 0);
assert.deepEqual([0, 30, 31, 60, 61, 90, 91, 400].map(arAgingBucket), [
  "0-30", "0-30", "31-60", "31-60", "61-90", "61-90", "90+", "90+",
]);
console.log("✓ aging buckets: 0-30, 31-60, 61-90, then 90+ from day 91");

const empty: ArFollowUp = { reasonUnpaid: "", remarks: "", responsiblePerson: "", lastAction: "", nextAction: "", nextFollowUpDate: null };
assert.equal(ar90Problems(empty, "2026-10-16").length, 6);

const notYetPaid = ar90Problems({ ...empty, remarks: "Not yet paid." }, "2026-10-16");
assert.match(notYetPaid.find((problem) => problem.field === "remarks")!.message, /not an acceptable remark/);
assert.ok(ar90Problems({ ...empty, reasonUnpaid: "UNPAID" }, "2026-10-16").some((problem) => problem.field === "reasonUnpaid"));

const complete: ArFollowUp = {
  reasonUnpaid: "Fleet client waiting on their head office to release payment",
  remarks: "Spoke to Ms. Reyes on 10 Oct; she confirmed the cheque is signed and will be ready for pickup next week.",
  responsiblePerson: "Rosa",
  lastAction: "Called accounts payable on 10 Oct",
  nextAction: "Collect the cheque at their office",
  nextFollowUpDate: "2026-10-22",
};
assert.deepEqual(ar90Problems(complete, "2026-10-16"), []);
assert.deepEqual(
  ar90Problems({ ...complete, remarks: "Will pay soon." }, "2026-10-16").map((problem) => problem.field),
  ["remarks"],
);
assert.deepEqual(
  ar90Problems(complete, "2026-10-23").map((problem) => problem.field),
  ["nextFollowUpDate"],
  "a follow-up date that has passed",
);
console.log("✓ 90+ control: all six fields required, \"Not yet paid\" refused, passed follow-ups flagged");

// Follow-up saves: nothing required under 90 days, everything over.
assert.deepEqual(followUpProblems(empty, "2026-07-19", "2026-10-16"), [], "day 89: no control yet");
assert.deepEqual(followUpProblems(empty, "2026-07-18", "2026-10-16"), [], "day 90: still 61-90");
assert.equal(followUpProblems(empty, "2026-07-17", "2026-10-16").length, 6, "day 91: all six required");
assert.equal(followUpProblems({ ...complete, remarks: "Not yet paid" }, "2026-07-17", "2026-10-16")[0].field, "remarks");
assert.deepEqual(followUpProblems(complete, "2026-07-17", "2026-10-16"), []);
assert.equal(isOver90("2026-07-17", "2026-10-16"), true);
assert.equal(isOver90("2026-07-18", "2026-10-16"), false);
console.log("✓ follow-up saves: free under 90 days, refused over 90 until all six fields are filled properly");

// Invoices as typed, numbering, and collections.
assert.equal(nextInvoiceNumber([]), "0001");
assert.equal(nextInvoiceNumber(["0007", "0012", "0009"]), "0013");
assert.equal(nextInvoiceNumber(["SI-0099", "SI-0100"]), "SI-0101");
assert.equal(nextInvoiceNumber(["A-9", "cash sale"]), "A-10");
const issued = { customerName: "Reyes Trucking", number: "0001", invoiceDate: "2026-10-05", dueDate: "2026-11-04", amountCents: peso(12_500), nextFollowUpDate: null };
assert.equal(invoiceInputProblem(issued, "2026-10-16"), null);
assert.match(invoiceInputProblem({ ...issued, customerName: "" }, "2026-10-16")!, /customer/);
assert.match(invoiceInputProblem({ ...issued, number: " " }, "2026-10-16")!, /invoice number/);
assert.match(invoiceInputProblem({ ...issued, invoiceDate: "2026-10-17" }, "2026-10-16")!, /future/);
assert.match(invoiceInputProblem({ ...issued, dueDate: "2026-10-04" }, "2026-10-16")!, /before the invoice/);
const owed = { invoiceDate: "2026-10-05", outstandingCents: peso(12_500), status: "open" as const };
assert.equal(collectionProblem({ amountCents: peso(5_000), paidOn: "2026-10-10" }, owed, "2026-10-16"), null);
assert.match(collectionProblem({ amountCents: peso(13_000), paidOn: "2026-10-10" }, owed, "2026-10-16")!, /more than is still owed/);
assert.match(collectionProblem({ amountCents: peso(100), paidOn: "2026-10-04" }, owed, "2026-10-16")!, /before the invoice/);
assert.match(collectionProblem({ amountCents: peso(100), paidOn: "2026-10-10" }, { ...owed, outstandingCents: 0 }, "2026-10-16")!, /collected in full/);
console.log("✓ invoices: next number keeps its prefix and width; no future dates; no collecting more than is owed");

// ---- Part four: AP status groups ---------------------------------------------

const today = "2026-10-16";
const groups = (
  [
    ["2026-12-01", "due-later"],
    ["2026-11-15", "due-30"],
    ["2026-10-24", "due-30"],
    ["2026-10-23", "due-7"],
    ["2026-10-17", "due-7"],
    ["2026-10-16", "due-today"],
    ["2026-10-15", "overdue"],
    ["2026-09-16", "overdue"],
    ["2026-09-15", "critical-overdue"],
  ] as const
).map(([due, expected]) => [apStatusGroup(due, today), expected]);
for (const [actual, expected] of groups) assert.equal(actual, expected);
// Bills as typed, and payments against them.
assert.deepEqual(
  ["30 days", "Net 15 days", "60-day PDC", "Cash", "COD", "cash on delivery", "15d", "", "Monthly"].map(termsDays),
  [30, 15, 60, 0, 0, 0, 15, null, null],
);
const typed = { payee: "Davao Light", billDate: "2026-10-05", dueDate: "2026-10-20", amountCents: peso(4_500), category: "utilities" as const };
assert.equal(billInputProblem(typed, today), null);
assert.match(billInputProblem({ ...typed, payee: " " }, today)!, /payee/);
assert.match(billInputProblem({ ...typed, billDate: "2026-10-17" }, today)!, /future/);
assert.match(billInputProblem({ ...typed, dueDate: "2026-10-04" }, today)!, /before the bill/);
assert.match(billInputProblem({ ...typed, amountCents: 0 }, today)!, /above zero/);
assert.match(billInputProblem({ ...typed, category: "fuel" as never }, today)!, /category/);
const owing = { billDate: "2026-10-05", outstandingCents: peso(4_500), status: "open" as const };
assert.equal(billPaymentProblem({ amountCents: peso(2_000), paidOn: "2026-10-10" }, owing, today), null);
assert.match(billPaymentProblem({ amountCents: peso(5_000), paidOn: "2026-10-10" }, owing, today)!, /more than is still owed/);
assert.match(billPaymentProblem({ amountCents: peso(100), paidOn: "2026-10-01" }, owing, today)!, /before the bill/);
assert.match(billPaymentProblem({ amountCents: peso(100), paidOn: "2026-10-17" }, owing, today)!, /future/);
assert.match(billPaymentProblem({ amountCents: peso(100), paidOn: "2026-10-10" }, { ...owing, outstandingCents: 0 }, today)!, /paid in full/);
assert.match(billPaymentProblem({ amountCents: peso(100), paidOn: "2026-10-10" }, { ...owing, status: "void" }, today)!, /void/);
assert.deepEqual(
  [billPayState(100, 0, "open"), billPayState(100, 40, "open"), billPayState(100, 100, "open"), billPayState(100, 0, "void")],
  ["Unpaid", "Part paid", "Paid", "Void"],
);
console.log("✓ bills: terms read as days, no future dates, no paying more than is owed or before the bill");

// Cheque and OR, the AP and AR sheets' columns: a cheque may be post-dated, an OR may not.
assert.equal(papersProblem(NO_PAPERS, today), null);
assert.equal(papersProblem({ ...NO_PAPERS, checkNo: "536555", checkDate: "2026-11-30" }, today), null);
assert.match(papersProblem({ ...NO_PAPERS, orNo: "548", orDate: "2026-10-17" }, today)!, /future/);
assert.match(papersProblem({ ...NO_PAPERS, orDate: "2026-10-10" }, today)!, /official receipt number/);
assert.match(papersProblem({ ...NO_PAPERS, checkDate: "2026-10-10" }, today)!, /cheque number/);
assert.deepEqual(paperFields({ ...NO_PAPERS, checkNo: " 536555 " }), { checkNo: "536555" });
assert.equal(papersLabel({ checkNo: "536555", orNo: "548" }), "Cheque 536555 · OR 548");
// The 2307 is optional: an amount on its own is fine, a date needs an amount, neither may be in the future.
assert.equal(papersProblem({ ...NO_PAPERS, form2307: "1,250.50" }, today), null);
assert.equal(papersProblem({ ...NO_PAPERS, form2307: "250", form2307Date: "2026-10-12" }, today), null);
assert.match(papersProblem({ ...NO_PAPERS, form2307: "abc" }, today)!, /amount/);
assert.match(papersProblem({ ...NO_PAPERS, form2307: "0" }, today)!, /above zero/);
assert.match(papersProblem({ ...NO_PAPERS, form2307Date: "2026-10-12" }, today)!, /tax withheld/);
assert.match(papersProblem({ ...NO_PAPERS, form2307: "250", form2307Date: "2026-10-17" }, today)!, /future/);
assert.deepEqual(paperFields({ ...NO_PAPERS, form2307: "1,250.50", form2307Date: "2026-10-12" }), { form2307Cents: 125_050, form2307Date: "2026-10-12" });
assert.equal(papersLabel({ orNo: "548", form2307Cents: 25_000 }), "OR 548 · 2307 ₱ 250.00");
assert.deepEqual(
  paperColumns([
    { status: "recorded", checkNo: "536555", orNo: "548", orDate: "2026-10-02", form2307Cents: 10_000 },
    { status: "recorded", checkNo: "536555", orNo: "593", orDate: "2026-10-09", form2307Cents: 5_000, form2307Date: "2026-10-11" },
    { status: "void", checkNo: "999", orNo: "1", orDate: "2026-10-12", form2307Cents: 99_900 },
  ]),
  { checkNo: "536555", checkDate: null, orNo: "548, 593", orDate: "2026-10-09", form2307Cents: 15_000, form2307Date: "2026-10-11" },
);
console.log("✓ cheque, OR and 2307: an OR or 2307 is never future-dated, a 2307 date needs its amount, each number needs its date's partner, void payments are left out");

// One document per client: DR, CSI or SI. A DR or CSI is written with its kind, a sales invoice bare.
assert.equal(clientKey("CUS-0004", "Acme"), "CUS-0004");
assert.equal(clientKey(null, "  Acme Corp "), "name:acme corp");
assert.equal(docTypeOf("DR 3293"), "dr");
assert.equal(docTypeOf("csi#0012"), "csi");
assert.equal(docTypeOf("0004"), null);
assert.equal(bareDocNumber("DR 3293"), "3293");
assert.equal(bareDocNumber("CSI-0012"), "0012");
assert.equal(storedDocNumber("dr", "3293"), "DR 3293");
assert.equal(storedDocNumber("dr", "DR 3293"), "DR 3293");
assert.equal(storedDocNumber("si", "0004"), "0004");
assert.equal(nextDocNumber(["0004", "0009", "DR 3293", "CSI 0012"], "si"), "0010");
assert.equal(nextDocNumber(["0004", "DR 3293", "DR 0100"], "dr"), "3294");
assert.equal(nextDocNumber(["0004"], "csi"), "");
assert.equal(nextDocNumber([], "si"), "0001");
assert.deepEqual(
  resolveDocTypes(
    { "CUS-1": "csi" },
    [
      { key: "CUS-1", number: "DR 1", date: "2026-10-01" },
      { key: "CUS-2", number: "0004", date: "2026-10-01" },
      { key: "CUS-2", number: "DR 7", date: "2026-10-05" },
      { key: "CUS-3", number: "0005", date: "2026-10-01" },
    ],
    null,
  ),
  { "CUS-1": "csi", "CUS-2": "dr", "CUS-3": null },
);
console.log("✓ clients: one document each, set on their page or read from their newest number, each booklet numbered on its own");

assert.equal(dueLabel("2026-10-21", today), "Due in 5 days");
assert.equal(dueLabel("2026-10-16", today), "Due today");
assert.equal(dueLabel("2026-10-15", today), "1 day overdue");
console.log("✓ AP groups: due later, within 30, within 7, today, overdue, critical after 30 days overdue");

// ---- Part five: Manila periods and titles ------------------------------------

// 00:05 on 1 October in Manila is still 30 September in UTC.
assert.equal(monthToClose(new Date("2026-09-30T16:05:00Z")), "2026-09");
assert.equal(monthToClose(new Date("2026-09-30T15:55:00Z")), "2026-08");
assert.equal(monthKeyOf(new Date("2026-09-30T23:00:00Z")), "2026-10");
assert.equal(monthWindow("2026-09").from.toISOString(), "2026-08-31T16:00:00.000Z");
assert.equal(monthWindow("2026-12").to.toISOString(), "2026-12-31T16:00:00.000Z");
assert.deepEqual(monthDays("2028-02"), { first: "2028-02-01", last: "2028-02-29" });
assert.equal(addMonths("2026-12", 1), "2027-01");
assert.equal(addMonths("2026-01", -1), "2025-12");
assert.equal(monthsOfYear(2026).length, 12);
assert.equal(monthLabel("2026-09"), "September 2026");
assert.equal(daysBetween("2026-02-28", "2026-03-01"), 1);
console.log("✓ months turn over at Manila midnight, not UTC");

// The month-end close: which months are due, and catching up after downtime.
const onFirst = new Date("2026-09-30T16:05:00Z"); // 00:05 on 1 October in Manila
assert.deepEqual(monthsToClose("2026-08", onFirst, new Set()), ["2026-08", "2026-09"]);
assert.deepEqual(monthsToClose("2026-08", onFirst, new Set(["2026-08"])), ["2026-09"]);
assert.deepEqual(monthsToClose("2026-08", new Date("2026-09-30T15:55:00Z"), new Set()), ["2026-08"], "September is not over at 23:55 Manila");
assert.deepEqual(monthsToClose("2026-10", onFirst, new Set()), [], "a month still running is never closed");
assert.deepEqual(monthsToClose(null, onFirst, new Set()), [], "no records, no reports");
console.log("✓ close: every ended month without a report, oldest first, from Manila midnight on the 1st");

// The year-end pair: after December closes, never before, and caught up.
assert.deepEqual(yearsToClose("2025-11", onFirst, new Set()), ["2025"], "2026 is not over in October");
assert.deepEqual(yearsToClose("2025-11", new Date("2026-12-31T16:05:00Z"), new Set()), ["2025", "2026"], "00:05 on 1 January in Manila");
assert.deepEqual(yearsToClose("2025-11", new Date("2026-12-31T15:55:00Z"), new Set(["2025"])), [], "December 2026 still running");
assert.deepEqual(yearsToClose(null, onFirst, new Set()), []);
console.log("✓ year-end close: once December has ended in Manila, for every year not yet closed");

// The Annual Income Report: the year is exactly its twelve months.
const year = annualIncomeFigures("2026", invoices, bills);
assert.equal(year.sales.cents, peso(1_200_000 + 900_000 + 700_000 + 500_000 + 400_000));
assert.equal(year.costs.cents, peso(800_000 + 600_000 + 200_000 + 150_000 + 120_000 + 80_000 + 333_000));
assert.equal(year.months.length, 12);
assert.equal(year.months.reduce((sum, line) => sum + line.salesCents, 0), year.sales.cents);
assert.equal(year.months.reduce((sum, line) => sum + line.costsCents, 0), year.costs.cents);
assert.equal(year.months.reduce((sum, line) => sum + line.netIncomeCents, 0), year.netIncomeCents);
for (const line of year.months) {
  const month = incomeFigures(line.month, invoices, bills);
  assert.equal(line.netIncomeCents, month.netIncomeCents, `${line.month} matches its monthly report`);
}
assert.equal(year.months.find((line) => line.month === "2026-09")!.netIncomeCents, peso(850_000));
assert.equal(
  EXPENSE_CATEGORIES.reduce((sum, { key }) => sum + year.byCategory[key].cents, 0),
  year.costs.cents,
  "category totals add up to annual costs",
);
assert.equal(year.netMarginPercent, netMarginPercent(year.netIncomeCents, year.sales.cents));
assert.equal(annualIncomeFigures("2025", invoices, bills).sales.cents, 0, "nothing dated in 2025");
console.log("✓ annual income: the twelve months add up to the year and each matches its monthly report");

// Corrections: what changed since a report froze its figures.
assert.deepEqual(incomeChanges(september, incomeFigures("2026-09", invoices, bills)), [], "nothing changed, nothing flagged");
const lateBill = bill("BL-9", "2026-09-28", 50_000, "utilities", "2026-10-28");
const corrected = incomeFigures("2026-09", invoices, [...bills, lateBill]);
const changes = incomeChanges(september, corrected);
assert.equal(changes.length, 1, "only costs changed");
assert.equal(changes[0].label, "Costs & Expenses");
assert.equal(changes[0].toCents - changes[0].fromCents, peso(50_000));
assert.deepEqual(changes[0].rows.map((row) => [row.ref, row.fromCents, row.toCents]), [["BL-9", null, peso(50_000)]]);
const october = incomeFigures("2026-10", invoices, [...bills, lateBill]);
assert.deepEqual(incomeChanges(incomeFigures("2026-10", invoices, bills), october), [], "a September bill does not touch October");

console.log("✓ corrections: changes since a report are found record by record, and only for that month");

// ---- Part two-b: the Financial Standing Report, the cash flow statement ------

// The owner's July 2026 sheet, line by line; people's names are left out. Its
// bills and payroll were saved under headings no longer used, and count thru check.
const JULY: [ExpenseSection, string, number][] = [
  ["other", "Utility bills", 14_230.23],
  ["costing", "Purchases / cost of sales (mechanical)", 608_808.27],
  ["payroll", "Incentives", 27_750],
  ["payroll", "Salaries & wages", 145_433.07],
  ["payroll", "Cash advance", 30_000],
  ["payroll", "Job order pay", 4_550],
  ["check", "Rental fee", 164_800],
  ["check", "Payment through bank account", 25_101.16],
  ["check", "Deposit to PNB account", 100_000],
  ["check", "Loan payment", 6_970.31],
  ["check", "Purchases paid by check", 6_200],
  ["check", "purchases  paid by CHECK", 6_850],
  ["check", "Forms and booklets", 1_850],
  ["owner", "Monthly payment", 36_528.84],
  ["owner", "Bank", 95_072.13],
  ["owner", "School", 58_157.49],
  ["owner", "Refund of expenses", 5_911],
  ["owner", "House allowance", 50_000],
  ["owner", "Credit card", 38_018.56],
  ["owner", "Online expenses", 11_732],
  ["taxes", "0619-E", 500],
  ["petty-cash", "Mechanical outsource expenses", 32_406.8],
  ["petty-cash", "Office expenses", 17_668.25],
  ["petty-cash", "Snacks / lunch (admin and mechanic)", 6_500],
  ["petty-cash", "Referral fee", 5_150.95],
  ["petty-cash", "Allowance", 500],
];
const julyBills: StatementBill[] = JULY.map(([section, line, pesos], index) => ({
  ...bill(`BL-J${index}`, "2026-07-15", pesos, categoryFor(section, line)),
  section,
  line,
}));
const julySales = [invoice("INV-J1", "2026-07-10", 1_000_000), invoice("INV-J2", "2026-07-31", 816_897.67), invoice("INV-J3", "2026-08-01", 5_000)];
// Nothing here is paid, and some of it would be payable: the statement does not care.
const july = statementFigures("2026-07", julySales, [...julyBills, { ...bill("BL-VOID", "2026-07-02", 999, "other", "2026-07-02", "void") }]);
const sectionOf = (key: ExpenseSection) => july.sections.find((section) => section.key === key)!;
assert.equal(july.sales.cents, peso(1_816_897.67));
const COST = peso(608_808.27);
const THRU_CHECK = peso(830_771.57) + peso(311_771.47) - COST;
assert.equal(sectionOf("costing").cents, COST);
assert.equal(sectionOf("check").cents, THRU_CHECK, "bills and payroll are under Expenses thru check");
assert.equal(sectionOf("owner").cents, peso(295_420.02));
assert.equal(sectionOf("taxes").cents, peso(500));
assert.equal(sectionOf("petty-cash").cents, peso(62_226));
assert.equal(july.expensesCents, peso(1_500_689.06));
assert.equal(july.netIncomeCents, peso(316_208.61));
// Cost of sales on top with no heading printed, then the green headings, each with its own total.
const blocks = statementBlocks(july);
assert.deepEqual(
  blocks.map((block) => [block.heading, block.cents]),
  [
    ["Cost of sales", COST],
    ["Expenses thru check", THRU_CHECK],
    ["Owner expenses thru check, card and online", peso(295_420.02)],
    ["Payment thru eFPS account", peso(500)],
    ["Petty cash expenses", peso(62_226)],
  ],
);
assert.deepEqual(blocks.map((block) => block.green), [false, true, true, true, true], "only cost of sales is outside the green headings");
assert.deepEqual(blocks[0].lines.map((line) => line.label), ["Purchases / cost of sales (mechanical)"]);
for (const label of ["Utility bills", "Incentives", "Salaries & wages", "Cash advance", "Job order pay"]) {
  assert.equal(blocks[1].lines.filter((line) => line.label === label).length, 1, `${label} is a line under Expenses thru check`);
}
assert.equal(blocks.reduce((sum, block) => sum + block.lines.reduce((own, line) => own + line.figure.cents, 0), 0), july.expensesCents);
// A report frozen with the earlier headings prints the same way with the same total, and is not flagged as changed.
const checkLines = sectionOf("check").lines;
const isPay = (label: string) => ["Incentives", "Salaries & wages", "Cash advance", "Job order pay"].includes(label);
const centsOf = (lines: typeof checkLines) => lines.reduce((sum, line) => sum + line.figure.cents, 0);
const payLines = checkLines.filter((line) => isPay(line.label));
const restLines = checkLines.filter((line) => !isPay(line.label));
const earlier = {
  ...july,
  sections: [
    { key: "payroll" as const, lines: payLines, cents: centsOf(payLines) },
    ...july.sections.filter((section) => section.key !== "check"),
    { key: "check" as const, lines: restLines, cents: centsOf(restLines) },
  ],
};
assert.deepEqual(statementBlocks(earlier).map((block) => [block.heading, block.cents]), blocks.map((block) => [block.heading, block.cents]));
assert.deepEqual(statementChanges(earlier, july), []);
// An empty month keeps the headings, and the cost of sales line.
assert.deepEqual(statementBlocks(statementFigures("2026-07", [], []))[0].lines.map((line) => [line.label, line.figure.cents]), [["Purchases / cost of sales (mechanical)", 0]]);
assert.deepEqual(statementBlocks(statementFigures("2026-07", [], [])).map((block) => [block.heading, block.cents]), blocks.map((block) => [block.heading, 0]));
console.log("✓ the owner's July 2026 statement: each section, expenses 1,500,689.06, net income 316,208.61");

assert.deepEqual(july.sections.map((section) => section.key), STATEMENT_ORDER, "printed in the sheet's order");
assert.equal(sectionOf("check").lines.filter((line) => /purchases paid by/i.test(line.label)).length, 1, "one line however it was typed");
assert.equal(sectionOf("check").lines[0].label, "Rental fee", "the usual lines first");
assert.equal(july.netIncomeCents, incomeFigures("2026-07", julySales, julyBills).netIncomeCents, "the Income Report's own net income");
for (const section of blocks) {
  assert.equal(blockFigure(section).cents, section.cents);
  assert.ok(section.lines.every((line) => figureAddsUp(line.figure)));
}
assert.equal(expenseParts(july).reduce((sum, part) => sum + part.figure.cents, 0), july.expensesCents);
assert.equal(deleteReason("  "), "No reason given", "deleting an expense needs no reason");
assert.equal(deleteReason(" dup "), "Reason: dup");
assert.equal(deleteReason(" Entered twice "), "Entered twice");
for (const typed of ["", "x", "dup", "twice"]) assert.ok(deleteReason(typed).length >= 5, "long enough for the voids it is made of");
assert.equal(expenseHref("BL-1003", "2026-12-22", "petty-cash"), "/finance?tab=expenses&section=petty-cash&month=2026-12&entry=BL-1003", "an expense opens in Expenses, never Payables");
assert.equal(expenseHref("BL-1", "2026-07-02", "payroll"), "/finance?tab=expenses&section=check&month=2026-07&entry=BL-1", "a section no longer used opens the one it moved to");
assert.equal(expenseHref("BL-1", "2026-07-02"), "/finance?tab=expenses&month=2026-07&entry=BL-1");
assert.equal(new Set(expenseParts(july).map((part) => part.label)).size, expenseParts(july).length, "each drill-down part has its own name");

// Pay typed another way is the one Salaries & wages line; a person's or an advance is not.
for (const typed of ["Salary for employee", "SALARY  for Employees", "salary", "Wages", "Salaries and wages", "Employee salary"]) {
  assert.equal(tidyLine(typed, "payroll"), "Salaries & wages", typed);
}
for (const typed of ["Salary advance", "Salary of Juan", "Incentives"]) assert.equal(tidyLine(typed, "payroll"), typed);
assert.equal(tidyLine("Salary for employee", "owner"), "Salary for employee", "only under Payroll");

// What was saved under Payroll: each person's pay adds into Salaries & wages; only the other usual payroll lines have their own row.
const pay: [string, number][] = [["Salary for employee", 15_000], ["Payment", 3_499], ["Payment to 23929", 3_000], ["Salary of Juan", 1_000], ["Incentive for June", 500], ["Juan C/A", 200], ["Salary advance", 100], ["Juan JO# for July", 50]];
const payroll = statementFigures("2026-07", [], pay.map(([line, pesos], index) => ({ ...bill(`BL-P${index}`, "2026-07-15", pesos, "payroll"), section: "payroll" as const, line })));
assert.deepEqual(
  statementBlocks(payroll)[1].lines.map((line) => [line.label, line.figure.cents, line.figure.rows.length]),
  [["Salaries & wages", peso(22_499), 4], ["Incentives", peso(500), 1], ["Cash advance", peso(300), 2], ["Job order pay", peso(50), 1]],
);
assert.equal(printedLine("owner", "Payment to 23929"), "Payment to 23929", "only payroll is folded");

// Typed under any green label it stays there, by its own name, and still counts as pay on the Income Report.
const typedPay = statementFigures("2026-07", [], [
  { ...bill("BL-T1", "2026-07-15", 900, "payroll"), section: "check" as const, line: "Salaries & wages" },
  { ...bill("BL-T2", "2026-07-15", 100, "payroll"), section: "petty-cash" as const, line: "Salary of Juan" },
]);
assert.deepEqual(
  typedPay.sections.map((section) => [section.key, section.lines.map((line) => line.label)]),
  [["check", ["Salaries & wages"]], ["petty-cash", ["Salary of Juan"]]],
);
assert.deepEqual(OPEN_SECTIONS.map((section) => section.key), ["petty-cash", "costing", "check", "owner", "taxes"], "the green labels and Costing are offered");
assert.equal(categoryFor("costing", "Purchases / cost of sales (mechanical)"), "parts");
assert.equal(categoryFor("costing", "Outsourced work"), "contractors");
for (const line of ["Salaries & wages", "Payroll", "Incentive for June", "Cash advance"]) {
  for (const section of STATEMENT_ORDER) assert.equal(categoryFor(section, line), "payroll", `${line} under ${section}`);
}
assert.equal(categoryFor("check", "Utility bills"), "utilities");
assert.equal(categoryFor("petty-cash", "Office expenses"), "shop-supplies");
assert.equal(categoryFor("owner", "School"), "other");

// Where an expense nobody placed goes, and that paying it later never moves it.
const unplaced = { ...bill("BL-U", "2026-07-03", 100, "utilities"), receiptRef: undefined };
const unplacedBill = { ...unplaced, receiptRef: undefined as string | undefined };
assert.equal(defaultSection({ category: "other", cash: true }), "petty-cash");
assert.equal(defaultSection({ category: "parts", receiptRef: "GR-1", cash: true }), "costing", "a supplier receipt is a cost of sales however it was paid");
assert.equal(defaultSection({ category: "payroll", cash: false }), "check");
assert.equal(defaultSection({ category: "rent", cash: false }), "check");
const forParts = placeExpense({ ...unplacedBill, category: "parts", receiptRef: "GR-1" }, []);
assert.deepEqual(forParts, { section: "costing", line: "Purchases / cost of sales (mechanical)" });
assert.deepEqual(placeExpense({ ...unplacedBill, category: "parts", section: "costing", line: "" }, []), forParts, "entered now or before");
const voucher = (paidOn: string) => [{ paidOn, status: "recorded" as const, pcvNo: "PCV.N0.0000001" }];
assert.equal(placeExpense(unplaced, voucher("2026-07-03")).section, "petty-cash");
assert.equal(placeExpense(unplaced, voucher("2026-08-20")).section, "check", "a late payment leaves a reported month alone");
assert.deepEqual(placeExpense({ ...unplaced, section: "check", line: "" }, []), { section: "check", line: "Payee BL-U" });

// A fee is an expense of its own line, and the two reports still agree.
const feePaid = [{ ref: "PY-F", accountRef: "MA-1", fee: { cents: peso(25), kind: "bank" as const }, paidOn: "2026-07-20", note: "", status: "recorded" as const }];
const withFee = statementFigures("2026-07", julySales, julyBills, feePaid);
assert.equal(withFee.netIncomeCents, july.netIncomeCents - peso(25));
assert.equal(withFee.sections.find((section) => section.key === "check")!.lines.find((line) => line.label === FEE_LINE)!.figure.cents, peso(25));

// Changes since a report froze it, and the year.
assert.deepEqual(statementChanges(july, statementFigures("2026-07", julySales, julyBills)), []);
const movedBill = julyBills.map((entry) => (entry.ref === "BL-J0" ? { ...entry, section: "owner" as const } : entry));
assert.deepEqual(
  statementChanges(july, statementFigures("2026-07", julySales, movedBill)).map((change) => change.label),
  ["Expenses thru check", "Owner expenses thru check, card and online"],
  "an expense moved to another label is flagged on both",
);
assert.equal(statementFigures("2026", julySales, julyBills).netIncomeCents, july.netIncomeCents + peso(5_000));

// A long line is sent without its rows and found again by its path.
const many = statementFigures("2026-07", [], Array.from({ length: 200 }, (_, index) => ({ ...bill(`BL-M${index}`, "2026-07-01", 1, "payroll"), section: "payroll" as const })));
const held = holdRows(many, { from: "statement", period: "2026-07" }, "statement");
const heldLater = held.sections[0].lines[0].figure.later!;
assert.equal(heldLater.count, 200);
assert.equal(figureAt({ statement: many }, heldLater.path)!.rows.length, 200);
console.log("✓ statement: same net income as the Income Report, lines merged, unplaced expenses sorted, changes flagged, long lines fetched");

// ---- Part two-c: cost of sales, from the costing sheet ------------------------

const receiptOf = (ref: string, receivedDate: string, supplierRef: string, receiptNo: string, pesos: number[], over: object = {}) =>
  ({
    ref,
    supplierRef,
    receiptNo,
    receivedDate,
    lines: pesos.map((price, index) => ({ id: `${ref}-${index}`, description: `Part ${index}`, qty: 2, unit: "PC", unitCostCents: peso(price), moveRef: "MV-1", purpose: { use: "stock", jobOrderRef: null, jobLineId: null } })),
    ...over,
  }) as unknown as ReceiptDocument;
const supplierNames = new Map([["SP-1", "Sanden"], ["SP-2", "Athren"]]);
const boughtDocs = [
  receiptOf("GR-1", "2026-07-05", "SP-1", "4842", [500, 250]), // 1,500, billed from its receipt
  receiptOf("GR-2", "2026-07-06", "SP-2", "DR 77", [100]), // 200, a bill typed by hand has its number
  receiptOf("GR-3", "2026-07-07", "SP-1", "", [50]), // 100, never billed
  receiptOf("GR-4", "2026-07-08", "SP-1", "900", [1_000], { noBill: { reason: "Billed on BL-904" } }), // 2,000
  receiptOf("GR-5", "2026-07-09", "SP-2", "55", [400]), // 800, owed since before the books
  receiptOf("GR-6", "2026-08-01", "SP-2", "56", [10]), // August
];
// A job's parts: one with its invoice (GR-7), one with a PO No. on the quotation, one from stock, one only quoted.
const jobLineOf = (id: string, over: object) => ({ id, section: "parts", description: id, qty: 1, unit: "PC", unitPriceCents: peso(900), quotedCostCents: peso(300), po: "", quotedSupplier: "", sku: null, stock: null, ...over });
const jobDoc = {
  ref: "JO-1",
  status: "Open",
  createdAt: new Date("2026-07-10T02:00:00Z"),
  billTo: { name: "Customer", company: "" },
  vehicle: { plate: "ABC 123", makeModel: "Hilux" },
  drNos: [],
  discountCents: 0,
  lines: [
    jobLineOf("ticked", { po: "37345" }),
    jobLineOf("po", { po: "37346" }),
    jobLineOf("shelf", { stock: { quantity: 1, costCents: peso(60), batches: [] } }),
    jobLineOf("quoted", {}),
  ],
} as unknown as JobOrderDocument;
const forTheJob = receiptOf("GR-7", "2026-07-11", "SP-1", "4850", [], {
  lines: [{ id: "x", description: "ticked", qty: 1, unit: "PC", unitCostCents: peso(320), moveRef: "MV-2", purpose: { use: "job", jobOrderRef: "JO-1", jobLineId: "ticked" } }],
});
const purchases = allPurchases([...boughtDocs, forTheJob], [jobDoc], supplierNames);
const costBill = (ref: string, day: string, pesos: number, over: Partial<BillDocument>) => ({ ...bill(ref, day, pesos, "parts"), ...over }) as StatementBill & BillDocument;
const costBills = [
  costBill("BL-C1", "2026-07-20", 1_650, { receiptRef: "GR-1", payee: "Sanden", supplierRef: "SP-1" }), // 150 of freight on top
  costBill("BL-C2", "2026-07-06", 200, { payee: "athren ", reference: "CSI 77" }),
  costBill("BL-904", "2026-07-08", 2_000, { payee: "Sanden", reference: "901" }),
  costBill("BL-C5", "2026-06-30", 800, { receiptRef: "GR-5", opening: true }),
  costBill("BL-C6", "2026-07-12", 75, { payee: "Machine shop", reference: "4850", category: "contractors" }), // another supplier's 4850
  costBill("BL-C7", "2026-07-15", 100, { payee: "Sanden", reference: "" }), // no number to go by
  costBill("BL-C8", "2026-12-20", 200, { payee: "Athren", reference: "77" }), // a number used again months later
  costBill("BL-C9", "2026-07-05", 999, { payee: "Sanden", reference: "4842", status: "void" }),
];
const settled = settleCosts(purchases, boughtDocs, costBills);
assert.deepEqual(
  settled.purchases.map((entry) => [entry.ref, entry.amountCents]),
  [["GR-1", peso(1_500)], ["GR-2", peso(200)], ["GR-3", peso(100)], ["GR-4", peso(2_000)], ["GR-6", peso(20)], ["GR-7", peso(320)], ["JO-1", peso(300)]],
  "each purchase once: the PO on the quotation counts, stock and quoted parts do not, nor does what was owed before the books",
);
assert.deepEqual(
  settled.bills.filter((entry) => entry.status !== "void").map((entry) => [entry.ref, entry.amountCents]),
  [["BL-C1", peso(150)], ["BL-C5", peso(800)], ["BL-C6", peso(75)], ["BL-C7", peso(100)], ["BL-C8", peso(200)]],
  "a bill for a purchase counts only what is beyond it",
);
assert.equal(costBills[0].amountCents, peso(1_650), "what is owed is untouched");

const cost = statementFigures("2026-07", julySales, settled.bills, [], settled.purchases);
const costing = statementBlocks(cost)[0];
assert.deepEqual([costing.key, costing.lines.map((line) => line.label)], ["costing", ["Purchases / cost of sales (mechanical)", "Outsourced work"]], "parts and work sent out count there");
assert.equal(costing.cents, peso(1_500 + 200 + 100 + 2_000 + 320 + 300 + 150 + 75 + 100));
assert.equal(cost.netIncomeCents, incomeFigures("2026-07", julySales, settled.bills, [], settled.purchases).netIncomeCents);
assert.ok(figureAddsUp(blockFigure(costing)));
// The sheet Finance shows adds up to that line.
const entered = settled.bills.filter((entry) => entry.status !== "void" && !entry.opening && entry.billDate.startsWith("2026-07")).map((entry) => ({
  kind: "bill" as const, ref: entry.ref, dateKey: entry.billDate, payee: entry.payee, reference: entry.reference, remarks: "", section: "costing" as const, line: "Purchases", amountCents: entry.amountCents, state: "Unpaid" as const, paidFrom: "", voucher: "", checks: "",
}));
const allJuly = { from: "2026-07-01", to: "2026-07-31" };
const sheetRows = costSheetRows(settled.purchases, entered, allJuly);
assert.equal(sheetRows.reduce((sum, row) => sum + (row.totalCents ?? 0), 0), costing.cents, "the sheet's total is the statement's cost of sales");
assert.ok(sheetRows.every((row, index) => index === 0 || sheetRows[index - 1].date >= row.date), "newest first");
// Any days picked on Expenses are part of the same costs: the month's days, one by one, are the month.
const costsIn = (from: string, to: string) => costRowsIn({ from, to }, settled.bills, [], settled.purchases).reduce((sum, row) => sum + row.amountCents, 0);
assert.equal(costsIn(allJuly.from, allJuly.to), cost.expensesCents, "a month's days are the statement's expenses");
const julyDays = Array.from({ length: 31 }, (_, index) => `2026-07-${String(index + 1).padStart(2, "0")}`);
assert.equal(julyDays.reduce((sum, day) => sum + costsIn(day, day), 0), cost.expensesCents, "day by day adds up to the month");
assert.equal(costsIn("2026-07-01", "2026-07-15") + costsIn("2026-07-16", "2026-08-31"), costsIn("2026-07-01", "2026-08-31"), "days may cross months");
assert.equal(
  julyDays.flatMap((day) => costSheetRows(settled.purchases, entered.filter((entry) => entry.dateKey === day), { from: day, to: day })).length,
  sheetRows.length,
  "each costing row is on one day",
);
assert.equal(monthOfRange({ from: "2026-12-01", to: "2026-12-23" }, "2026-12-23"), "2026-12", "the month so far is the month");
assert.equal(monthOfRange({ from: "2026-11-01", to: "2026-11-30" }, "2026-12-23"), "2026-11");
assert.equal(monthOfRange({ from: "2026-11-01", to: "2026-11-23" }, "2026-12-23"), null, "part of a past month is only those days");
assert.equal(monthOfRange({ from: "2026-12-21", to: "2026-12-23" }, "2026-12-23"), null);
assert.equal(monthOfRange({ from: "2026-11-01", to: "2026-12-23" }, "2026-12-23"), null);
assert.deepEqual(monthsOfRange({ from: "2026-11-30", to: "2027-01-02" }), ["2026-11", "2026-12", "2027-01"]);
assert.equal(rangeLabel({ from: "2026-12-23", to: "2026-12-23" }), "Dec 23, 2026");
// Entering the quotation part's invoice moves it to its receipt; it is never in twice.
const poBought = receiptOf("GR-8", "2026-07-12", "SP-1", "4851", [], { lines: [{ ...forTheJob.lines[0], id: "y", description: "po", purpose: { use: "job", jobOrderRef: "JO-1", jobLineId: "po" } }] });
assert.ok(!settleCosts(allPurchases([...boughtDocs, forTheJob, poBought], [jobDoc], supplierNames), [], []).purchases.some((entry) => entry.ref === "JO-1"));
assert.equal(allPurchases([], [{ ...jobDoc, status: "Cancelled" }], supplierNames).length, 0, "a cancelled job buys nothing");

// Finished with Costing on, its quoted part counts too, on the day of the sale and apart from the PO part.
const jobCosts = (over: object, receipts = [forTheJob]) =>
  settleCosts(allPurchases(receipts, [{ ...jobDoc, ...over } as unknown as JobOrderDocument], supplierNames), [], []).purchases
    .filter((entry) => entry.ref.startsWith("JO-1"))
    .map((entry) => [entry.ref, entry.dateKey, entry.amountCents]);
const done = { status: "Completed", invoiceRef: "INV-9", costedOn: "2026-08-02" };
const poOnly = [["JO-1", "2026-07-10", peso(300)]];
assert.deepEqual(jobCosts(done), [...poOnly, ["JO-1 finished", "2026-08-02", peso(300)]]);
assert.deepEqual(jobCosts({ ...done, invoiceRef: null }), poOnly, "voiding the sale takes it back out");
assert.deepEqual(jobCosts({ ...done, costedOn: undefined }), poOnly, "one finished before this stays as it was reported");
const lateInvoice = receiptOf("GR-9", "2026-08-02", "SP-1", "4900", [], { lines: [{ ...forTheJob.lines[0], id: "z", description: "quoted", purpose: { use: "job", jobOrderRef: "JO-1", jobLineId: "quoted" } }] });
assert.deepEqual(jobCosts(done, [forTheJob, lateInvoice]), poOnly, "its invoice, entered later, takes its place");

// Ticked on the job order, a part counts that day with the job still open, and finishing it does not move or repeat it.
const tickedJob = { lines: [...jobDoc.lines.slice(0, 3), jobLineOf("quoted", { checked: true, checkedOn: "2026-07-30" }), jobLineOf("next", { checked: true, checkedOn: "2026-08-01" })] };
const tickedCosts = [...poOnly, ["JO-1 checked 2026-07-30", "2026-07-30", peso(300)], ["JO-1 checked 2026-08-01", "2026-08-01", peso(300)]];
assert.deepEqual(jobCosts(tickedJob), tickedCosts, "parts ticked in two months are in each month's costs");
assert.deepEqual(jobCosts({ ...tickedJob, ...done }), tickedCosts);
assert.deepEqual(jobCosts({ ...tickedJob, status: "Cancelled" }), []);
assert.deepEqual(jobCosts(tickedJob, [forTheJob, lateInvoice]), [...poOnly, tickedCosts[2]], "its invoice takes its place");

// Parts from Inventory count as they are checked on a job order, however they came in; stocking them, and their bill, is no cost.
const batchDoc = (ref: string, over: object = {}) => ({ ref, sku: "SKU-1", source: "goods-received" as const, supplier: "Sanden", poNumber: "347384", documentRef: "", receivedAt: new Date("2026-06-20T02:00:00Z"), quantityReceived: 10, unitCostCents: peso(50), ...over });
const onShelf = [
  batchDoc("BT-in", { documentRef: "SI 881" }),
  batchDoc("OPEN-1", { source: "opening" }),
  batchDoc("BT-received"),
  batchDoc("BT-back", { source: "customer-return" }),
];
const stocked = receiptOf("GR-30", "2026-06-20", "SP-1", "900", [], {
  stocked: true,
  lines: [
    { id: "s", description: "Tire", qty: 10, unit: "PC", unitCostCents: peso(50), moveRef: "MV-3", batchRef: "BT-received", purpose: { use: "stock", jobOrderRef: null, jobLineId: null } },
    { id: "t", description: "Rags", qty: 1, unit: "PC", unitCostCents: peso(30), moveRef: "MV-4", batchRef: null, purpose: { use: "shop", jobOrderRef: null, jobLineId: null } },
  ],
});
const fromShelf = (batches: [string, number][], over: object = {}) =>
  jobLineOf("shelf", {
    checked: true,
    checkedOn: "2026-07-21",
    stock: { quantity: batches.length, costCents: peso(60), takenAt: new Date("2026-07-19T17:00:00Z"), returnMoveRef: null, batches: batches.map(([batchRef, quantity]) => ({ batchRef, quantity, unitCostCents: peso(50) })) },
    ...over,
  });
const shelfSettled = (line: object, over: object = {}, bills: (StatementBill & BillDocument)[] = []) =>
  settleCosts(allPurchases([stocked], [{ ...jobDoc, lines: [line], ...over } as unknown as JobOrderDocument], supplierNames, onShelf), [], bills);
const shelfCosts = (line: object, over: object = {}) =>
  shelfSettled(line, over).purchases.filter((entry) => entry.ref !== "GR-30").map((entry) => [entry.ref, entry.dateKey, entry.amountCents]);
const shelfDay = (day: string, cents: number) => [[`JO-1 checked ${day}`, day, cents]];
const unticked = { checked: false, checkedOn: null };
assert.deepEqual(shelfSettled(fromShelf([["BT-in", 1]], unticked)).purchases.map((entry) => [entry.ref, entry.amountCents, entry.records.length]), [["GR-30", peso(30), 1]], "of a receipt, only what did not go on the shelf");
for (const ref of ["BT-in", "OPEN-1", "BT-received", "BT-gone"]) assert.deepEqual(shelfCosts(fromShelf([[ref, 2]])), shelfDay("2026-07-21", peso(100)), `${ref}: at what its batch cost, with the job still open`);
assert.deepEqual(shelfCosts(fromShelf([["BT-in", 1], ["BT-back", 1]])), shelfDay("2026-07-21", peso(50)), "units a customer gave back were counted the first time");
assert.deepEqual(shelfCosts(fromShelf([["BT-in", 1]], unticked)), [], "not checked yet");
assert.deepEqual(shelfCosts(fromShelf([["OPEN-1", 1]], { checkedOn: null })), shelfDay("2026-07-20", peso(50)), "checked before the day was kept: the day it left the shelf, in Manila");
assert.deepEqual(shelfCosts(fromShelf([["BT-in", 1]]), done), shelfDay("2026-07-21", peso(50)), "finishing does not move it");
assert.deepEqual(shelfCosts(fromShelf([["BT-in", 1]], unticked), { ...done, costedOn: undefined }), [["JO-1 finished", "2026-07-20", peso(50)]], "finished before that day was kept");
assert.deepEqual(shelfCosts(fromShelf([["BT-in", 1]]), { status: "Cancelled" }), []);
// The bills for the stock: made from the receipt, matched by its number, and typed for a delivery put in on Inventory.
const stockBills = [
  costBill("BL-S1", "2026-06-20", 600, { receiptRef: "GR-30", payee: "Sanden", supplierRef: "SP-1" }), // 530 of goods, 70 of freight
  costBill("BL-S2", "2026-06-25", 520, { payee: "sanden", reference: "881" }), // 500 of goods, 20 of freight
];
// The part carries its delivery's number too, which takes nothing more off the bill.
const shelfBilled = shelfSettled(fromShelf([["BT-in", 1]], { supplierName: "Sanden", stockReceiptNo: "881" }), {}, stockBills);
assert.deepEqual(shelfBilled.bills.map((entry) => [entry.ref, entry.amountCents]), [["BL-S1", peso(70)], ["BL-S2", peso(20)]], "a bill for stock is owed, and no cost but for what is beyond the goods");
assert.deepEqual(shelfBilled.purchases.map((entry) => entry.amountCents), [peso(30), peso(50)]);

// Bills made from a job order: its parts are ticked one by one, a receipt each, and one supplier invoice is one bill.
const partFor = (ref: string, day: string, supplierRef: string, receiptNo: string, pesos: number, job: string, over: object = {}) =>
  receiptOf(ref, day, supplierRef, receiptNo, [], {
    lines: [{ id: ref, description: ref, qty: 1, unit: "PC", unitCostCents: peso(pesos), moveRef: "MV", purpose: { use: "job", jobOrderRef: job, jobLineId: ref } }],
    ...over,
  });
const jobParts = [
  partFor("GR-21", "2026-07-11", "SP-1", "4850", 320, "JO-1"),
  partFor("GR-22", "2026-07-12", "SP-1", "SI 4850", 180, "JO-1"), // the same invoice, another part
  partFor("GR-23", "2026-07-12", "SP-1", "4850", 500, "JO-2"), // and another car
  partFor("GR-24", "2026-07-13", "SP-2", "", 90, "JO-1"), // no invoice number
  partFor("GR-25", "2026-07-13", "SP-2", "", 70, "JO-2"), // nor this, for another car
  partFor("GR-26", "2026-07-14", "SP-2", "61", 40, "JO-1"),
  partFor("GR-27", "2026-12-14", "SP-1", "4850", 999, "JO-3"), // the number used again months later
  partFor("GR-28", "2026-07-15", "SP-2", "62", 15, "JO-1", { noBill: { reason: "Paid in cash" } }),
];
const jobRecords = allPurchases(jobParts, [], supplierNames);
const offered = (bills: (StatementBill & BillDocument)[]) =>
  jobBills("JO-1", jobParts, supplierNames, settleCosts(jobRecords, jobParts, bills).billedOn).map((entry) => [entry.receiptRefs.join("+"), entry.totalCents / 100, entry.billRef]);
assert.deepEqual(offered([]), [["GR-21+GR-22+GR-23", 1_000, null], ["GR-24", 90, null], ["GR-26", 40, null], ["GR-28", 15, null]]);
const grouped = jobBills("JO-1", jobParts, supplierNames, new Map())[0];
assert.deepEqual([grouped.parts, grouped.otherJobs], [2, ["JO-2"]]);
const fromJob = [
  costBill("BL-J1", "2026-07-11", 1_000, { payee: "Sanden", supplierRef: "SP-1", receiptRef: "GR-21", moreReceiptRefs: ["GR-22", "GR-23"], reference: "" }),
  costBill("BL-J2", "2026-07-13", 90, { payee: "Athren", supplierRef: "SP-2", receiptRef: "GR-24", reference: "" }),
  costBill("BL-J3", "2026-07-14", 40, { payee: "Athren", reference: "SI 61" }), // typed into Payables by hand
];
assert.deepEqual(offered(fromJob), [["GR-21+GR-22+GR-23", 1_000, "BL-J1"], ["GR-24", 90, "BL-J2"], ["GR-26", 40, "BL-J3"], ["GR-28", 15, null]], "billed ones are not offered again");
const julyCost = (bills: (StatementBill & BillDocument)[]) => {
  const counted = settleCosts(jobRecords, jobParts, bills);
  return statementFigures("2026-07", [], counted.bills, [], counted.purchases).expensesCents;
};
assert.equal(julyCost(fromJob), julyCost([]), "billing the parts adds no cost, with or without an invoice number");
assert.equal(julyCost([{ ...fromJob[1], receiptRef: undefined }]), julyCost([]) + peso(90), "typed by hand with no number, it would be counted twice");
assert.equal(julyCost([{ ...fromJob[0], amountCents: peso(1_100) }]), julyCost([]) + peso(100), "only what is beyond the parts, such as delivery, is added");
assert.deepEqual(offered([{ ...fromJob[0], status: "void" }])[0], ["GR-21+GR-22+GR-23", 1_000, null], "a void bill frees its parts to be billed again");
// A part ticked after its invoice was billed is not on that bill, so it is offered.
const early = [{ ...fromJob[0], amountCents: peso(320), moreReceiptRefs: [], reference: "SI 4850" }];
assert.deepEqual(offered(early).slice(0, 2), [["GR-21", 320, "BL-J1"], ["GR-22+GR-23", 680, null]]);
console.log("✓ bills from a job order: one per supplier invoice across its parts and cars, never a second cost");
console.log("✓ cost of sales: the costing sheet, each purchase once, a bill for one only what is beyond it");

// The AI summary may only repeat figures the frozen report contains.
const frozenIncome = {
  kind: "income" as const, period: "2026-09", revision: 1, income: september, accountNames: {}, businessName: "TEST", reason: "",
  generatedAt: "2026-10-01T00:05:00.000Z", generatedBy: "AEGIS (automatic close)",
};
const facts = summaryFacts(frozenIncome);
assert.equal(JSON.stringify(facts).includes("INV-"), false, "no single records are sent");
assert.equal(JSON.stringify(facts).includes("Customer"), false, "no customer names are sent");
const honest = {
  summary: "In September 2026 the business made a net income of ₱ 850,000.00 on sales of ₱2,800,000 against costs of ₱ 1,950,000.00, a 30.4% net margin.",
  points: ["Parts / Materials were the largest cost at ₱ 800,000.00 across 6 bills.", "Sales came from 3 invoices."],
};
assert.deepEqual(inventedNumbers(honest, facts), [], "exact figures, however the commas and decimals are written, are allowed");
assert.deepEqual(inventedNumbers({ summary: "Net income was about ₱0.85M.", points: [] }, facts), ["0.85"]);
assert.deepEqual(inventedNumbers({ summary: "Costs were 69.6% of sales.", points: [] }, facts), ["69.6"], "a ratio the report does not show");
assert.deepEqual(inventedNumbers({ summary: "Payroll and rent came to ₱ 800,000.00 together.", points: ["Rent and utilities: ₱350,000"] }, facts), ["350000"], "a sum the report does not show");
assert.equal(parseFinanceSummary({ summary: "", points: [] }), null);
assert.equal(parseFinanceSummary({ summary: "Fine.", points: [1] }), null);
assert.equal(parseFinanceSummary({ summary: "Fine.", points: ["a", "b", "c", "d", "e"] })!.points.length, 4);
const standingFacts = summaryFacts({
  ...frozenIncome, kind: "standing" as const, income: undefined, standing, attention: standingAttention("2026-09-30", standing, invoices, bills, []),
});
assert.ok(JSON.stringify(standingFacts).includes("₱ 2,327,000.00"), "the standing summary sees the position");
assert.equal("sales" in standingFacts, false, "a standing summary is not given income figures");
const statementFacts = summaryFacts({ ...frozenIncome, kind: "standing" as const, period: "2026-07", income: undefined, statement: july });
assert.ok(JSON.stringify(statementFacts).includes("₱ 316,208.61"), "the summary sees the net income");
assert.equal(/Payee|House allowance|receivable|payable/i.test(JSON.stringify(statementFacts)), false, "sections only: no lines, names or amounts owed");
console.log("✓ AI summary: totals only, no names or records; any figure not in the report rejects the answer");

assert.equal(reportTitle("income", "2026-09", 1), "September 2026 Income Report - Revision 1");
assert.equal(reportTitle("standing", "2026-09", 2), "September 2026 Financial Standing Report - Revision 2");
assert.equal(reportTitle("annual-income", "2026", 1), "2026 Annual Income Report - Revision 1");
console.log("✓ report titles carry their revision");

// ---- Part five-b: fees, duplicates and corrections ----------------------------

// The checklist's own example: 10,000 gross - 300 MDR = 9,700 net deposit.
const mdr = { percentBps: 300, fixedCents: 0 };
assert.equal(feeFromRule(mdr, peso(10_000)), peso(300));
assert.equal(feeFromRule({ percentBps: 250, fixedCents: peso(15) }, peso(1_000)), peso(40));
assert.equal(describeFeeRule({ percentBps: 250, fixedCents: peso(15) }), "2.5% + ₱ 15.00");
assert.equal(feeRuleProblem({ name: "Terminal", kind: "card", percentBps: 10_000, fixedCents: 0 }) !== null, true, "100% is refused");
assert.equal(feeRuleProblem({ name: "Terminal", kind: "card", percentBps: 0, fixedCents: 0 }) !== null, true, "a rule must take something");
assert.equal(feeRuleProblem({ name: "Terminal", kind: "card", percentBps: 300, fixedCents: 0 }), null);
assert.notEqual(feeProblem({ cents: peso(10_000), kind: "card", ruleRef: null }, peso(10_000), "in"), null, "a fee cannot take all money received");
assert.equal(feeProblem({ cents: peso(10_000), kind: "bank", ruleRef: null }, peso(10_000), "out"), null, "on money out it is paid on top");
assert.equal(feeProblem(null, peso(10_000), "in"), null);

const feeAccounts: MoneyAccount[] = [account("MA-BDO", "bank", 0, "2026-10-01", "account"), account("MA-GC", "ewallet", 5_000, "2026-10-01")];
const feeInvoices = [invoice("INV-F1", "2026-10-05", 10_000)];
const feeBills = [bill("BL-F1", "2026-10-06", 1_000, "parts", "2026-10-20")];
const cardCollection = payment("PY-F1", "MA-BDO", "in", 10_000, "2026-10-07", {
  kind: "collection",
  invoiceRef: "INV-F1",
  fee: { cents: peso(300), kind: "card" },
});
const billWithCharge = payment("PY-F2", "MA-BDO", "out", 1_000, "2026-10-08", { kind: "bill", billRef: "BL-F1", fee: { cents: peso(25), kind: "bank" } });
const feePayments = [cardCollection, billWithCharge];

assert.equal(netMovementCents(cardCollection), peso(9_700));
assert.equal(netMovementCents(billWithCharge), -peso(1_025));
assert.equal(settledCents(feePayments, { invoiceRef: "INV-F1" }, "2026-10-31"), peso(10_000), "the gross settles the invoice");
assert.equal(settledCents(feePayments, { billRef: "BL-F1" }, "2026-10-31"), peso(1_000), "the bill is settled by the amount, not the fee");
const feeStanding = standingFigures("2026-10-31", feeAccounts, feePayments, feeInvoices, feeBills);
assert.equal(feeStanding.bank.cents, peso(9_700 - 1_025), "the account holds what actually arrived and left");
assert.equal(feeStanding.receivable.cents, 0);
assert.equal(feeStanding.payable.cents, 0);
assert.ok(feeStanding.bank.rows.some((row) => row.ref === "PY-F1" && row.label.includes("net ₱ 9,700.00")));
assert.equal(formatFeeLine(peso(10_000), peso(300), "in"), "gross ₱ 10,000.00 less fee ₱ 300.00 = net ₱ 9,700.00");
console.log("✓ fees: 10,000 gross - 300 MDR = 9,700 deposited; a bank charge is paid on top; the gross settles the invoice or bill");

const feeIncome = incomeFigures("2026-10", feeInvoices, feeBills, feePayments);
assert.equal(feeIncome.sales.cents, peso(10_000));
assert.equal(feeIncome.costs.cents, peso(1_000 + 300 + 25), "the bill and both fees");
assert.equal(feeIncome.byCategory[FEE_CATEGORY].cents, peso(325));
assert.ok(figureAddsUp(feeIncome.costs) && figureAddsUp(feeIncome.byCategory[FEE_CATEGORY]));
assert.equal(EXPENSE_CATEGORIES.reduce((sum, { key }) => sum + feeIncome.byCategory[key].cents, 0), feeIncome.costs.cents);
assert.equal(incomeFigures("2026-09", feeInvoices, feeBills, feePayments).costs.cents, 0, "a fee is a cost of the month it was paid");
assert.equal(
  incomeFigures("2026-10", feeInvoices, feeBills, feePayments.map((entry) => ({ ...entry, status: "void" as const }))).costs.cents,
  peso(1_000),
  "a void payment's fee is no cost",
);
// Income and Standing still agree: the position fell by exactly the fees, the only cost not on a bill.
const noFees = standingFigures("2026-10-31", feeAccounts, feePayments.map((entry) => ({ ...entry, fee: undefined })), feeInvoices, feeBills);
assert.equal(noFees.positionCents - feeStanding.positionCents, peso(325));
console.log("✓ fees are costs under Other Expenses in the month paid, and the position falls by exactly the fees");

const plainTransfer = payment("PY-F3", "MA-GC", "out", 2_000, "2026-10-09", { kind: "transfer", toAccountRef: "MA-BDO" });
const feeTransfer = { ...plainTransfer, ref: "PY-F4", fee: { cents: peso(15), kind: "ewallet" as const } };
const beforeTransfer = standingFigures("2026-10-31", feeAccounts, feePayments, feeInvoices, feeBills);
const withTransfer = standingFigures("2026-10-31", feeAccounts, [...feePayments, plainTransfer], feeInvoices, feeBills);
assert.equal(withTransfer.positionCents, beforeTransfer.positionCents, "a transfer changes no position");
assert.equal(withTransfer.ewallet.cents, beforeTransfer.ewallet.cents - peso(2_000), "the source decreases");
assert.equal(withTransfer.bank.cents, beforeTransfer.bank.cents + peso(2_000), "the destination increases");
assert.equal(
  incomeFigures("2026-10", feeInvoices, feeBills, [...feePayments, plainTransfer]).netIncomeCents,
  feeIncome.netIncomeCents,
  "a transfer is neither income nor expense",
);
const withFeeTransfer = standingFigures("2026-10-31", feeAccounts, [...feePayments, feeTransfer], feeInvoices, feeBills);
assert.equal(withFeeTransfer.ewallet.cents, beforeTransfer.ewallet.cents - peso(2_015), "the source pays the fee");
assert.equal(withFeeTransfer.bank.cents, beforeTransfer.bank.cents + peso(2_000), "the destination receives the full amount");
assert.equal(
  incomeFigures("2026-10", feeInvoices, feeBills, [...feePayments, feeTransfer]).netIncomeCents,
  feeIncome.netIncomeCents - peso(15),
  "only the transfer's fee is an expense",
);
console.log("✓ transfers: source down, destination up, no income or expense; a transfer fee is the only cost in it");

// Duplicates: the same document on reference, name, date and amount.
const onFile = [
  { ref: "BL-D1", party: "Davao Auto Parts, Inc.", reference: "D.R. 4471", dateKey: "2026-10-03", amountCents: peso(12_500), label: "BL-D1" },
  { ref: "BL-D2", party: "Davao Light", reference: "", dateKey: "2026-10-05", amountCents: peso(8_200), label: "BL-D2" },
];
const lookup = (party: string, reference: string, dateKey: string, pesos: number) =>
  findDuplicates({ party, reference, dateKey, amountCents: peso(pesos) }, onFile).map((match) => match.ref);
assert.deepEqual(lookup("davao auto parts inc", "DR4471", "2026-10-04", 12_000), ["BL-D1"], "same reference and name, however typed");
assert.deepEqual(lookup("DAP Davao", "dr-4471", "2026-10-03", 12_500), ["BL-D1"], "same reference and amount under another spelling of the name");
assert.deepEqual(lookup("Davao Light", "", "2026-10-05", 8_200), ["BL-D2"], "same name, date and amount with no reference");
assert.deepEqual(lookup("Davao Light", "", "2026-11-05", 8_200), [], "the next month's bill for the same amount is not a duplicate");
assert.deepEqual(lookup("Davao Auto Parts", "DR 4472", "2026-10-03", 9_000), [], "another reference and amount");
assert.equal(sameText("", ""), false, "two empty references are not a match");
console.log("✓ duplicates: reference, name, date and amount compared, punctuation and case ignored");

// Corrections keep every changed field, old and new.
const changed = fieldChanges([
  { field: "Amount", from: "₱ 4,500.00", to: "₱ 5,400.00" },
  { field: "Payee", from: "Davao Light", to: "Davao Light" },
  { field: "Remarks", from: "", to: "Typo on entry" },
]);
assert.deepEqual(changed.map((change) => change.field), ["Amount", "Remarks"]);
assert.equal(changeSummary(changed), "Amount: ₱ 4,500.00 to ₱ 5,400.00; Remarks: (empty) to Typo on entry");
console.log("✓ corrections: only changed fields are recorded, each with its old and new value");

// An expense's row says its name once, and an edit that does not move it keeps its category.
assert.equal(noteBeyond("SNACKS · PCV.N0.0000234", ["SNACKS", "PCV.N0.0000234"]), "", "the name and the voucher have their own columns");
assert.equal(noteBeyond("Snacks · For the night shift · PCV.N0.0000234", ["SNACKS", "PCV.N0.0000234"]), "For the night shift", "what else was typed stays");
assert.equal(noteBeyond("", ["SNACKS", null]), "");
const placed = { section: "check" as const, line: "Rental fee", category: "rent" as const, payee: "Landlord" };
assert.equal(editedCategory({ ...placed, category: "other" }, "check", "Rental fee"), "other", "a category picked by hand stays");
assert.equal(editedCategory(placed, "check", "Utility bills"), "utilities", "renamed, it is read again");
assert.equal(editedCategory(placed, "costing", "Rental fee"), categoryFor("costing", "Rental fee"), "moved, it is read again");
console.log("✓ expenses: a row says its name once; an edit changes the category only when the name or heading does");

// How money in was paid.
assert.equal(paymentTypeProblem("GCash"), null);
assert.equal(paymentTypeProblem("Home Credit"), null, "one not suggested can be typed");
assert.notEqual(paymentTypeProblem(" "), null, "money in says how it was paid");
assert.notEqual(paymentTypeProblem(" / "), null, "a slash alone is no type");
assert.notEqual(paymentTypeProblem("x".repeat(41)), null, "short enough for the PDF");
assert.equal(tidyPaymentType(" g-cash "), "GCash", "one type is never written two ways");
assert.equal(tidyPaymentType("credit  CARD"), "Credit card");
assert.equal(tidyPaymentType(" Home  Credit"), "Home Credit");
assert.equal(tidyPaymentType("GCASH/QR"), "GCash / QR", "paid two ways, typed with a slash");
assert.equal(tidyPaymentType("gcash / "), "GCash", "a trailing slash is dropped");
assert.deepEqual(suggestPaymentTypes("ca"), ["Cash", "GCash", "Credit card", "Debit card"], "starting with it first");
assert.equal(suggestPaymentTypes("").length, PAYMENT_TYPES.length, "an empty box lists them all");
assert.equal(suggestPaymentTypes("Cash").length, PAYMENT_TYPES.length, "so does one already picked");
assert.deepEqual(suggestPaymentTypes("GCASH/q"), ["QR", "Cheque"], "after a slash, the second is suggested");
assert.ok(!suggestPaymentTypes("GCASH/").includes("GCash"), "and not the one already there");
assert.equal(pickPaymentType("GCASH/q", "QR"), "GCash / QR", "picking fills in the part being typed");
assert.equal(pickPaymentType("ca", "Cash"), "Cash");
console.log("✓ payment type: typed or suggested, one or several with a slash");

// Money In and Money Out on their own.
const entry = {
  direction: "in" as const,
  nature: "owner-capital" as const,
  accountRef: "MA-BDO",
  amountCents: peso(20_000),
  paidOn: "2026-10-10",
  party: "",
  reference: "",
  description: "",
};
assert.equal(moneyEntryProblem(entry, "2026-10-24"), null, "owner's money needs no name or description");
assert.notEqual(moneyEntryProblem({ ...entry, direction: "out" }, "2026-10-24"), null, "owner's money in is not money out");
assert.notEqual(moneyEntryProblem({ ...entry, paidOn: "2026-10-25" }, "2026-10-24"), null, "not in the future");
assert.notEqual(moneyEntryProblem({ ...entry, nature: "sale", party: "Walk-in" }, "2026-10-24"), null, "a sale needs its receipt number");
assert.equal(moneyEntryProblem({ ...entry, nature: "sale", party: "Walk-in", reference: "OR 1001" }, "2026-10-24"), null);
assert.notEqual(
  moneyEntryProblem({ ...entry, direction: "out", nature: "expense" as never, party: "Petron" }, "2026-10-24"),
  null,
  "a cost is entered on Expenses, not as money out",
);
assert.notEqual(moneyEntryProblem({ ...entry, nature: "other-in" }, "2026-10-24"), null, "other money says what it is");
assert.notEqual(moneyEntryProblem({ ...entry, nature: "loan-received" }, "2026-10-24"), null, "a loan names its lender");
assert.deepEqual(
  MONEY_NATURES.filter((item) => item.effect !== "none").map((item) => item.key),
  ["sale"],
  "only a sale touches Income",
);

const capital = payment("PY-M1", "MA-BDO", "in", 20_000, "2026-10-10", { nature: "owner-capital", party: "Owner" });
const drawing = payment("PY-M2", "MA-GC", "out", 1_000, "2026-10-11", { nature: "owner-drawing" });
const moneyBefore = standingFigures("2026-10-31", feeAccounts, feePayments, feeInvoices, feeBills);
const moneyAfter = standingFigures("2026-10-31", feeAccounts, [...feePayments, capital, drawing], feeInvoices, feeBills);
assert.equal(moneyAfter.bank.cents - moneyBefore.bank.cents, peso(20_000), "money in raises the account");
assert.equal(moneyAfter.ewallet.cents - moneyBefore.ewallet.cents, -peso(1_000), "money out lowers the account");
assert.equal(moneyAfter.positionCents - moneyBefore.positionCents, peso(19_000), "and the position by the same");
assert.equal(
  incomeFigures("2026-10", feeInvoices, feeBills, [...feePayments, capital, drawing]).netIncomeCents,
  feeIncome.netIncomeCents,
  "owner's money is neither income nor expense",
);
assert.ok(moneyAfter.bank.rows.some((row) => row.ref === "PY-M1" && row.label.startsWith("Owner's money in · Owner")));
console.log("✓ money in and out: owner's money and loans move a balance only; a sale is an invoice, a cost goes on Expenses");

// Invoice and receipt intake.
const schema = INTAKE_SCHEMA as { required: string[]; properties: Record<string, unknown> };
assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort(), "strict JSON schema: every field required");
const clear = { party: "high", reference: "high", date: "high", amount: "high", dueDate: "high", category: "high" };
const answer = {
  docType: "supplier-invoice",
  issuedByThisBusiness: false,
  seller: "Davao Auto Parts",
  buyer: "AUTOBLITZ",
  reference: "SI 4471",
  date: "2026-10-03",
  dueDate: "2026-11-02",
  total: 12500,
  fee: null,
  paymentMethod: "unpaid",
  paid: false,
  category: "parts",
  description: "Brake pads and rotors",
  businessName: "AUTOBLITZ Auto Care",
  branch: "",
  confidence: clear,
  summary: "A supplier invoice for brake parts.",
  warnings: [],
};
const parsed = parseIntakeExtraction(answer, "AUTOBLITZ")!;
assert.equal(parsed.direction, "out");
assert.equal(parsed.party, "Davao Auto Parts", "the other side is the seller when the business buys");
assert.equal(parsed.amountCents, peso(12_500));
assert.equal(parsed.category, "parts");
assert.deepEqual(intakeReviewReasons(parsed, "AUTOBLITZ", "2026-10-24"), [], "a clean reading of this business's document needs no review");
// A supplier's own invoice headed "SALES INVOICE", sold to this business, is still a bill.
const headed = parseIntakeExtraction({ ...answer, docType: "sales-invoice", issuedByThisBusiness: true }, "AUTOBLITZ")!;
assert.equal(headed.direction, "out", "the business as buyer decides the side, not the heading");
assert.equal(headed.docType, "supplier-invoice");
assert.equal(headed.party, "Davao Auto Parts");
const ourReceipt = parseIntakeExtraction({ ...answer, docType: "official-receipt", seller: "AUTOBLITZ AUTO CARE", buyer: "Juan Dela Cruz" }, "AUTOBLITZ")!;
assert.equal(ourReceipt.direction, "in", "the business as seller is money in");
assert.equal(ourReceipt.party, "Juan Dela Cruz");
assert.equal(ourReceipt.category, null, "money in has no expense category");
assert.equal(ourReceipt.paid, true, "a receipt is paid");
assert.equal(parseIntakeExtraction({ ...answer, seller: "X", buyer: "Y", issuedByThisBusiness: true, docType: "sales-invoice" }, "AUTOBLITZ")!.direction, "in", "with no name to go on, the model's reading is used");
assert.ok(
  intakeReviewReasons({ ...parsed, party: "AUTOBLITZ" }, "AUTOBLITZ", "2026-10-24").some((reason) => reason.includes("your own business")),
  "the business's own name as the other side is flagged",
);
assert.equal(parseIntakeExtraction({ ...answer, date: "2026-02-30" })!.date, null, "an impossible date is dropped");
assert.equal(parseIntakeExtraction({ ...answer, dueDate: "2026-09-01" })!.dueDate, null, "a due date before the date is dropped");
assert.equal(parseIntakeExtraction({ ...answer, total: -5 })!.amountCents, null);
assert.equal(parseIntakeExtraction({ ...answer, docType: "letter" }), null, "an unknown type rejects the answer");
assert.equal(intakeDay("2026-10-03"), "2026-10-03");

const doubtful = parseIntakeExtraction({ ...answer, confidence: { ...clear, amount: "low" }, businessName: "Other Motors Inc.", warnings: ["Total is handwritten"] }, "AUTOBLITZ")!;
const reasons = intakeReviewReasons(doubtful, "AUTOBLITZ", "2026-10-24");
assert.ok(reasons.some((reason) => reason.startsWith("Amount is not clearly readable")), "low confidence sends it to review");
assert.ok(reasons.some((reason) => reason.includes("Other Motors")), "another business's document is flagged");
assert.ok(reasons.includes("Total is handwritten"), "the AI's warnings are shown");
assert.ok(intakeReviewReasons(parseIntakeExtraction({ ...answer, total: null }, "AUTOBLITZ")!, "AUTOBLITZ", "2026-10-24").includes("Amount was not found."));
assert.deepEqual(intakeReviewReasons(null, "AUTOBLITZ", "2026-10-24").length, 1, "an unread upload says so");

const confirm = {
  direction: "out" as const,
  party: "Davao Auto Parts",
  reference: "SI 4471",
  date: "2026-10-03",
  dueDate: "2026-11-02",
  amountCents: peso(12_500),
  category: "parts" as const,
  paid: false,
  accountRef: null,
  description: "",
};
assert.equal(intakePostProblem(confirm, "2026-10-24"), null);
assert.notEqual(intakePostProblem({ ...confirm, category: null }, "2026-10-24"), null, "a bill needs its category");
assert.notEqual(intakePostProblem({ ...confirm, paid: true }, "2026-10-24"), null, "paid needs the account");
assert.notEqual(intakePostProblem({ ...confirm, direction: "in", reference: "" }, "2026-10-24"), null, "an invoice needs its number");
assert.notEqual(intakePostProblem({ ...confirm, date: "2026-10-25" }, "2026-10-24"), null, "not in the future");
console.log("✓ intake: the AI's answer is narrowed, doubtful or foreign readings go to Needs Review, posting needs every field");

// ---- Part six: the database ---------------------------------------------------

const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
const db = mongo.db(process.env.MONGODB_DB_NAME!);
const businessId = `FINANCE-CHECK-${randomUUID().slice(0, 8)}`;

const isDuplicate = (error: unknown) => (error as { code?: number }).code === 11000;

try {
  for (const index of FINANCE_INDEXES) {
    await db.collection(index.collection).createIndex(index.keys, index.options ?? {});
  }
  console.log(`✓ ${FINANCE_INDEXES.length} finance indexes present on ${process.env.MONGODB_DB_NAME}`);

  const moneyAccounts = db.collection("moneyAccounts");
  const key = accountIdentity("BDO", "001234567890");
  await moneyAccounts.insertOne({ businessId, ref: "MA-1", type: "bank", bankKind: "account", accountKey: key });
  await assert.rejects(
    moneyAccounts.insertOne({ businessId, ref: "MA-2", type: "bank", bankKind: "passbook", accountKey: key }),
    isDuplicate,
  );
  await moneyAccounts.insertOne({ businessId, ref: "MA-3", type: "cash" });
  await moneyAccounts.insertOne({ businessId, ref: "MA-4", type: "cash" });
  console.log("✓ the database refuses a passbook for a bank account already on record; cash accounts need no number");

  const invoiceCollection = db.collection("invoices");
  await invoiceCollection.insertOne({ businessId, ref: "INV-A", number: "0001" });
  await assert.rejects(invoiceCollection.insertOne({ businessId, ref: "INV-B", number: "0001" }), isDuplicate);
  await invoiceCollection.insertOne({ businessId, ref: "INV-C", number: "0002", jobOrderRef: "JO-1" });
  await assert.rejects(invoiceCollection.insertOne({ businessId, ref: "INV-D", number: "0003", jobOrderRef: "JO-1" }), isDuplicate);
  console.log("✓ one invoice per number and per job order");

  const billCollection = db.collection("bills");
  await billCollection.insertOne({ businessId, ref: "BL-A", receiptRef: "GR-1" });
  await assert.rejects(billCollection.insertOne({ businessId, ref: "BL-B", receiptRef: "GR-1" }), isDuplicate);
  await billCollection.insertOne({ businessId, ref: "BL-C" });
  await billCollection.insertOne({ businessId, ref: "BL-D" });
  console.log("✓ one bill per supplier receipt; typed bills need no receipt");

  const reports = db.collection("financeReports");
  await reports.insertOne({ businessId, kind: "income", period: "2026-09", revision: 1 });
  await reports.insertOne({ businessId, kind: "standing", period: "2026-09", revision: 1 });
  await assert.rejects(reports.insertOne({ businessId, kind: "income", period: "2026-09", revision: 1 }), isDuplicate);
  await reports.insertOne({ businessId, kind: "income", period: "2026-09", revision: 2 });
  console.log("✓ income and standing are separate reports; each revision is written once");
} finally {
  for (const collection of new Set(FINANCE_INDEXES.map((index) => index.collection))) {
    await db.collection(collection).deleteMany({ businessId });
  }
  await mongo.close();
}

// ---- The daily sales sheet, on the shop's own page for 26 Nov 2026 ---------------------------

const sheetSale = (dateKey: string, at: number, label: string, paid: number, charge = 0): DailySale => ({
  ref: label,
  dateKey,
  label,
  customer: "Sumifru",
  makeModel: "Hilux",
  plate: "WQN-730",
  paymentType: paid ? "Cash" : "",
  paidCents: paid,
  chargeCents: charge,
  remarks: "",
  createdAt: new Date(Date.UTC(2026, 10, 26, 1, at)).toISOString(),
});
const sheetDays = dailySales(
  [
    sheetSale("2026-11-26", 0, "DR#7539", 0, 3_933_000),
    ...[45_000, 50_000, 120_000, 465_500, 319_900, 340_000, 50_000].map((paid, i) => sheetSale("2026-11-26", i + 1, `DR#${7825 + i}`, paid)),
    sheetSale("2026-11-02", 0, "DR#7000", 186_836_533),
    sheetSale("2026-12-01", 0, "DR#7900", 10_000),
  ],
  "2026-11-26",
  "2026-12-01",
);
assert.deepEqual(
  [sheetDays[0].paidCents, sheetDays[0].chargeCents, sheetDays[0].totalCents, sheetDays[0].monthCents],
  [1_390_400, 3_933_000, 5_323_400, 192_159_933],
  "13,904.00 paid, 39,330.00 charged, 53,234.00 for the day, 1,921,599.33 for the month",
);
assert.equal(sheetDays[0].rows.at(-1)?.label, "DR#7539", "charged DRs come last");
assert.equal(sheetDays[0].rows[0].label, "DR#7825");
assert.deepEqual(sheetDays.map((day) => day.dateKey), ["2026-11-26", "2026-12-01"], "earlier days only count toward the month");
assert.equal(sheetDays[1].monthCents, 10_000, "the month starts again");
assert.equal(saleParticulars(sheetDays[0].rows[0]), "SUMIFRU / HILUX / WQN-730");
assert.equal(saleLabel(["7825"], "DR 7825"), "DR#7825");
assert.equal(saleLabel([], "0099"), "0099");
console.log("✓ the daily sales sheet adds up as the shop's own does");

console.log("\nFinance check passed.");
