import { expenseCategoryLabel, figureChange, figureOf, incomeOver, type IncomeBill, type IncomeInvoice, type IncomePayment, type IncomePurchase } from "@/lib/finance";
import { monthLabel } from "@/lib/finance-periods";
import type {
  BillDocument,
  BillSummary,
  DateKey,
  ExpenseCategory,
  ExpenseRecord,
  ExpenseSection,
  Figure,
  FigureChange,
  PaymentDocument,
  SourceRow,
  StatementFigures,
} from "@/types";

/**
 * Where an expense belongs on the shop's cash flow statement, and the
 * statement itself. Pure, so the Expenses tab, the Financial Standing Report,
 * its frozen copies and `scripts/finance-check.ts` all sort and add the same.
 *
 * Every expense is a bill (or a payment's fee). Its section is the green
 * heading it sits under on the owner's sheet, or Costing, whose lines sit above
 * them all; its line is the row it adds to.
 */

export interface ExpenseSectionInfo {
  key: ExpenseSection;
  /** Its sub-tab. */
  label: string;
  /** Its heading on the statement. */
  heading: string;
  hint: string;
  /** The Income Report category its expenses count under, unless the line says another. */
  category: ExpenseCategory;
  /** The usual lines, in the order printed. Anything else can be typed. */
  lines: { label: string; category?: ExpenseCategory }[];
}

/**
 * In the order the forms offer them. Payroll and Bills & Others were headings
 * of their own until 20 Dec 2026; they stay here only to read what was saved
 * under them, which now counts under Expenses thru check.
 */
export const EXPENSE_SECTIONS: ExpenseSectionInfo[] = [
  {
    key: "petty-cash",
    label: "Petty Cash",
    heading: "Petty cash expenses",
    hint: "Small costs paid from the cash box, each with its PCV.",
    category: "other",
    lines: [
      { label: "Mechanical outsource expenses", category: "contractors" },
      { label: "Office expenses", category: "shop-supplies" },
      { label: "Snacks / lunch (admin and mechanic)" },
      { label: "Referral fee", category: "advertising" },
      { label: "Allowance", category: "payroll" },
    ],
  },
  {
    key: "payroll",
    label: "Payroll",
    heading: "Payroll",
    hint: "Salaries, incentives and cash advances.",
    category: "payroll",
    lines: [{ label: "Salaries & wages" }, { label: "Incentives" }, { label: "Cash advance" }, { label: "Job order pay" }],
  },
  {
    key: "costing",
    label: "Costing",
    heading: "Cost of sales",
    hint: "What the jobs cost. Parts from job orders and purchase orders count here by themselves; enter only what is on neither, such as work sent out.",
    category: "parts",
    lines: [{ label: "Purchases / cost of sales (mechanical)" }, { label: "Outsourced work", category: "contractors" }],
  },
  {
    key: "check",
    label: "Through Check",
    heading: "Expenses thru check",
    hint: "Rent, loans, salaries and bills.",
    category: "other",
    lines: [
      { label: "Rental fee", category: "rent" },
      { label: "Loan payment" },
      { label: "Purchases paid by check", category: "parts" },
      { label: "Forms and booklets", category: "shop-supplies" },
      { label: "Salaries & wages", category: "payroll" },
      { label: "Incentives", category: "payroll" },
      { label: "Cash advance", category: "payroll" },
      { label: "Job order pay", category: "payroll" },
      { label: "Utility bills", category: "utilities" },
      { label: "Advertising", category: "advertising" },
      { label: "Repairs and maintenance", category: "equipment" },
    ],
  },
  {
    key: "owner",
    label: "Owner",
    heading: "Owner expenses thru check, card and online",
    hint: "The owners' costs the business pays.",
    category: "other",
    lines: [{ label: "Monthly payment" }, { label: "School" }, { label: "Refund of expenses" }, { label: "House allowance" }, { label: "Credit card" }, { label: "Online expenses" }],
  },
  {
    key: "taxes",
    label: "Taxes (eFPS)",
    heading: "Payment thru eFPS account",
    hint: "BIR payments, by form.",
    category: "other",
    lines: [{ label: "0619-E" }, { label: "1601-EQ" }, { label: "1601-C" }, { label: "2550-Q" }, { label: "1702-Q" }],
  },
  {
    key: "other",
    label: "Bills & Others",
    heading: "Bills and other expenses",
    hint: "Utilities, advertising and anything that fits nowhere else. Card, bank and e-wallet fees are counted here.",
    category: "utilities",
    lines: [{ label: "Utility bills" }, { label: "Advertising", category: "advertising" }, { label: "Repairs and maintenance", category: "equipment" }, { label: "Other expenses", category: "other" }],
  },
];

/** The order on the statement: cost of sales on top, outside the green headings, then each of those. */
export const STATEMENT_ORDER: ExpenseSection[] = ["costing", "check", "owner", "taxes", "petty-cash"];

/** The same ones as the forms and sub-tabs offer them: the one used daily first. */
export const OPEN_SECTIONS: ExpenseSectionInfo[] = EXPENSE_SECTIONS.filter((entry) => STATEMENT_ORDER.includes(entry.key));

/** The section an expense counts under: its own, or Expenses thru check for the two no longer used. */
export function openSection(section: ExpenseSection): ExpenseSection {
  return STATEMENT_ORDER.includes(section) ? section : "check";
}

export const FEE_LINE = "Card, bank and e-wallet fees";
export const EXPENSE_LINE_MAX = 80;

export function expenseSection(key: ExpenseSection): ExpenseSectionInfo {
  return EXPENSE_SECTIONS.find((entry) => entry.key === key)!;
}

export function isExpenseSection(value: unknown): value is ExpenseSection {
  return EXPENSE_SECTIONS.some((entry) => entry.key === value);
}

const same = (a: string, b: string) => tidyLine(a).toLowerCase() === tidyLine(b).toLowerCase();

/**
 * Other ways pay is typed: "Salary", "Salary for employee", "Employees' wages",
 * "Salaries and wages". Only the whole line counts, so "Salary advance" and
 * "Salary of Juan" stay lines of their own.
 */
const SALARY_LINE = /^(employees?'?s?'? )?(salary|salaries|wages?)( ?(and|&|\/) ?(salary|salaries|wages?))?( (for|of) (the |our )?(employees?|staff))?$/i;

/** A line as typed, its spaces tidied and, when it is one of the usual ones, in the usual spelling. */
export function tidyLine(text: string, section?: ExpenseSection): string {
  const line = text.trim().replace(/\s+/g, " ").slice(0, EXPENSE_LINE_MAX);
  if (!section) return line;
  if (section === "payroll" && SALARY_LINE.test(line)) return "Salaries & wages";
  return expenseSection(section).lines.find((entry) => entry.label.toLowerCase() === line.toLowerCase())?.label ?? line;
}

/** Pay, however it was typed: "Payroll", "Salary of Juan", "Incentive for June". */
const PAY_LINE = /\b(payroll|salary|salaries|wages?|incentives?)\b/i;

/**
 * The Income Report category for an expense entered by its section and line.
 * The line decides first, since salaries or a bill can be under any heading.
 */
export function categoryFor(section: ExpenseSection, line: string): ExpenseCategory {
  for (const info of [expenseSection(section), ...EXPENSE_SECTIONS]) {
    const usual = info.lines.find((entry) => same(entry.label, line));
    if (usual) return usual.category ?? info.category;
  }
  return PAY_LINE.test(line) ? "payroll" : expenseSection(section).category;
}

/**
 * The category of an expense after an edit: its own while what it is stays the
 * same, else the one its new section and line count under. `line` is empty
 * when nobody typed one and it goes by the usual line.
 */
export function editedCategory(bill: { section: ExpenseSection; line: string; category: ExpenseCategory; payee: string }, section: ExpenseSection, line: string): ExpenseCategory {
  const now = line || defaultLine(section, bill.category, bill.payee);
  return section === bill.section && same(now, bill.line) ? bill.category : categoryFor(section, line);
}

/** Where an expense nobody placed belongs, by the sections there were before Payroll and Bills & Others were dropped. */
function unplacedSection(bill: { category: ExpenseCategory; receiptRef?: string | null; cash: boolean }): ExpenseSection {
  if (bill.receiptRef) return "costing";
  if (bill.cash) return "petty-cash";
  if (bill.category === "payroll") return "payroll";
  if (bill.category === "parts" || bill.category === "contractors") return "costing";
  return "other";
}

/** The section of an expense nobody placed: supplier receipts, parts and work sent out are costing, cash is petty cash, the rest go thru check. */
export function defaultSection(bill: { category: ExpenseCategory; receiptRef?: string | null; cash: boolean }): ExpenseSection {
  return openSection(unplacedSection(bill));
}

/** The line of an expense that has none typed. */
export function defaultLine(section: ExpenseSection, category: ExpenseCategory, payee: string): string {
  if (section === "payroll" || (section === "check" && category === "payroll")) return "Salaries & wages";
  if (section === "costing") return category === "contractors" ? "Outsourced work" : "Purchases / cost of sales (mechanical)";
  if (section === "check" || section === "owner" || section === "taxes") return payee.trim() || expenseSection(section).label;
  return expenseCategoryLabel(category);
}

type PlacedBill = Pick<BillDocument, "category" | "payee" | "billDate" | "section" | "line"> & { receiptRef?: string | null };
type PlacingPayment = Pick<PaymentDocument, "paidOn" | "status" | "pcvNo">;

/**
 * Where a bill is on the statement: as it was saved, else worked out. Only a
 * voucher of the bill's own day makes an unplaced bill petty cash, so paying
 * an old bill later never moves it on a month already reported. One saved
 * under a heading no longer used is under Expenses thru check, by its line.
 */
export function placeExpense(bill: PlacedBill, payments: PlacingPayment[]): { section: ExpenseSection; line: string } {
  const cash = payments.some((payment) => payment.status === "recorded" && Boolean(payment.pcvNo) && payment.paidOn === bill.billDate);
  const saved = bill.section ?? unplacedSection({ category: bill.category, receiptRef: bill.receiptRef, cash });
  const line = printedLine(saved, tidyLine(bill.line ?? "", saved) || defaultLine(saved, bill.category, bill.payee));
  return { section: openSection(saved), line };
}

// ---- Grouping ------------------------------------------------------------------

/**
 * The row an expense adds to. What was saved under Payroll, when that was a
 * heading, is its four usual lines only: each person's pay is part of
 * Salaries & wages, and the record itself keeps what was typed.
 */
export function printedLine(section: ExpenseSection, line: string): string {
  if (section !== "payroll") return line;
  if (/\bincentives?\b/i.test(line)) return "Incentives";
  if (/\badvances?\b|\bc\/a\b/i.test(line)) return "Cash advance";
  if (/\bjob orders?\b|\bj\.?o\b/i.test(line)) return "Job order pay";
  return "Salaries & wages";
}

/** One section's rows, under their lines. */
export interface ExpenseGroup<T = unknown> {
  key: ExpenseSection;
  cents: number;
  lines: { label: string; cents: number; rows: T[] }[];
}

/** Rows grouped into sections (in `order`) and lines: the usual lines first, then the rest by name. */
export function groupExpenses<T extends { section: ExpenseSection; line: string; amountCents: number }>(
  rows: T[],
  order: ExpenseSection[] = STATEMENT_ORDER,
): ExpenseGroup<T>[] {
  return order.flatMap((key) => {
    const own = rows.filter((row) => row.section === key);
    if (own.length === 0) return [];
    const lines = new Map<string, { label: string; cents: number; rows: T[] }>();
    for (const row of own) {
      const label = row.line;
      const id = tidyLine(label).toLowerCase();
      const line = lines.get(id) ?? { label, cents: 0, rows: [] };
      line.cents += row.amountCents;
      line.rows.push(row);
      lines.set(id, line);
    }
    const usual = expenseSection(key).lines;
    const place = (label: string) => {
      const index = usual.findIndex((entry) => same(entry.label, label));
      return index < 0 ? usual.length : index;
    };
    return [
      {
        key,
        cents: own.reduce((sum, row) => sum + row.amountCents, 0),
        lines: [...lines.values()].sort((a, b) => place(a.label) - place(b.label) || a.label.localeCompare(b.label)),
      },
    ];
  });
}

// ---- The statement -------------------------------------------------------------

export type StatementBill = IncomeBill & Pick<BillDocument, "section" | "line" | "receiptRef">;
/** A purchase on the costing sheet, with the line its bill was put on when it has one. */
export type StatementPurchase = IncomePurchase & { line: string };
export type StatementPayment = IncomePayment & Pick<PaymentDocument, "billRef" | "pcvNo">;

/** The line of cost of sales a purchase goes on. */
function purchaseLine(purchase: StatementPurchase): string {
  return tidyLine(purchase.line, "costing") || defaultLine("costing", purchase.category, "");
}

/**
 * Sales less expenses for a month ("2026-07") or a year ("2026"), the
 * expenses by section and line. Its rows are the Income Report's own, so the
 * two can never show a different net income.
 */
export function statementFigures(
  period: string,
  invoices: IncomeInvoice[],
  bills: StatementBill[],
  payments: StatementPayment[] = [],
  purchases: StatementPurchase[] = [],
): StatementFigures {
  const income = incomeOver(period, invoices, bills, payments, purchases);
  const byRef = new Map(bills.map((bill) => [bill.ref, bill]));
  const bought = new Map(purchases.map((purchase) => [purchase.ref, purchaseLine(purchase)]));
  const paid = new Map<string, StatementPayment[]>();
  for (const payment of payments) {
    if (payment.billRef) paid.set(payment.billRef, [...(paid.get(payment.billRef) ?? []), payment]);
  }
  const placed = income.costs.rows.map((row) => {
    if (row.kind === "purchase") return { section: "costing" as const, line: bought.get(row.ref)!, amountCents: row.amountCents, row };
    const bill = row.kind === "bill" ? byRef.get(row.ref) : undefined;
    const place = bill ? placeExpense(bill, paid.get(bill.ref) ?? []) : { section: "check" as const, line: FEE_LINE };
    return { ...place, amountCents: row.amountCents, row };
  });
  return {
    period,
    sales: income.sales,
    sections: groupExpenses(placed).map((section) => ({
      key: section.key,
      cents: section.cents,
      lines: section.lines.map((line) => ({ label: line.label, figure: figureOf(line.rows.map((entry) => entry.row)) })),
    })),
    expensesCents: income.costs.cents,
    netIncomeCents: income.netIncomeCents,
  };
}

/**
 * What the history keeps as the reason an expense was deleted. Giving one is
 * optional, and a word or two will do, while the voids it is made of ask for
 * at least five characters.
 */
export function deleteReason(typed: string): string {
  const why = typed.trim();
  if (!why) return "No reason given";
  return why.length < 5 ? `Reason: ${why}` : why;
}

/** Where an expense opens: on the Expenses tab, in the month it is dated, beside its section's sheet when that is known. */
export function expenseHref(ref: string, day: DateKey, section?: ExpenseSection): string {
  const query = new URLSearchParams({ tab: "expenses" });
  if (section) query.set("section", openSection(section));
  query.set("month", day.slice(0, 7));
  query.set("entry", ref);
  return `/finance?${query}`;
}

/** The parts of the total expenses, for its drill-down: every line of every section. */
export function expenseParts(statement: StatementFigures): { label: string; section: ExpenseSection; figure: Figure }[] {
  return statement.sections.flatMap((section) =>
    section.lines.map((line) => ({ label: `${expenseSection(openSection(section.key)).heading}: ${line.label}`, section: section.key, figure: line.figure })),
  );
}

/** One block of the printed sheet: its heading, its lines and the one total beside them. */
export interface StatementBlock {
  key: ExpenseSection;
  heading: string;
  /** Whether the heading is printed, in green. Cost of sales prints its lines only. */
  green: boolean;
  /** `section` is the one the statement was made with, which an earlier frozen one may have had two more of. */
  lines: { section: ExpenseSection; label: string; figure: Figure }[];
  cents: number;
}

/**
 * The expenses as the owner's sheet lays them out: cost of sales, then the
 * green headings, every one every month. Cost of sales always has its line,
 * 0.00 when nothing was bought. Worked out from the sections, so a report
 * frozen with Payroll or Bills prints them under Expenses thru check.
 */
export function statementBlocks(statement: StatementFigures): StatementBlock[] {
  return STATEMENT_ORDER.map((key) => {
    const own = statement.sections.filter((section) => openSection(section.key) === key).sort((a, b) => Number(b.key === key) - Number(a.key === key));
    const lines = own.flatMap((section) => section.lines.map((line) => ({ ...line, section: section.key })));
    const green = key !== "costing";
    return {
      key,
      heading: expenseSection(key).heading,
      green,
      lines: green || lines.length > 0 ? lines : [{ section: key, label: defaultLine(key, "parts", ""), figure: figureOf([]) }],
      cents: own.reduce((sum, section) => sum + section.cents, 0),
    };
  });
}

/** Everything in one block, as one figure. */
export function blockFigure(block: StatementBlock): Figure {
  return figureOf(block.lines.flatMap((line) => line.figure.rows));
}

/** What differs between a frozen statement and the records now: sales, then heading by heading. */
export function statementChanges(frozen: StatementFigures, live: StatementFigures): FigureChange[] {
  const now = statementBlocks(live);
  return [
    figureChange("Sales", frozen.sales, live.sales),
    ...statementBlocks(frozen).map((block, index) => figureChange(block.heading, blockFigure(block), blockFigure(now[index]))),
  ].filter((change): change is FigureChange => change !== null);
}

/** "July 2026", or "2026" for a year. */
export function statementPeriod(period: string): string {
  return period.length === 4 ? period : monthLabel(period);
}

/** "July 2026 cash flow statement", "2026 cash flow statement". */
export function statementTitle(period: string): string {
  return `${statementPeriod(period)} cash flow statement`;
}

// ---- The Expenses tab ----------------------------------------------------------

/** A month's expenses as records to list, from its costs and the bills and purchases behind them. */
export function expenseRecords(
  costs: SourceRow[],
  bills: BillSummary[],
  accountNames: Record<string, string>,
  purchases: StatementPurchase[] = [],
): ExpenseRecord[] {
  const byRef = new Map(bills.map((bill) => [bill.ref, bill]));
  const bought = new Map(purchases.map((purchase) => [purchase.ref, purchaseLine(purchase)]));
  return costs
    .map((row): ExpenseRecord => {
      if (row.kind === "purchase") {
        return { kind: "purchase", ref: row.ref, dateKey: row.dateKey, payee: row.label, reference: "", remarks: "", section: "costing", line: bought.get(row.ref)!, amountCents: row.amountCents, state: "Paid", paidFrom: "", voucher: "", checks: "" };
      }
      const bill = row.kind === "bill" ? byRef.get(row.ref) : undefined;
      if (!bill) {
        const account = row.accountRef ? (accountNames[row.accountRef] ?? "") : "";
        return { kind: "payment", ref: row.ref, dateKey: row.dateKey, payee: row.label, reference: "", remarks: "", section: "check", line: FEE_LINE, amountCents: row.amountCents, state: "Paid", paidFrom: account, voucher: "", checks: "", accountRef: row.accountRef };
      }
      const live = bill.payments.filter((payment) => payment.status === "recorded");
      const list = (values: (string | undefined)[]) => [...new Set(values.filter(Boolean))].join(", ");
      const check = (payment: (typeof live)[number]) => (payment.checkNo ? `Check ${payment.checkNo}` : undefined);
      const voucher = list(live.map((payment) => payment.pcvNo ?? check(payment)));
      return {
        kind: "bill",
        ref: bill.ref,
        dateKey: bill.billDate,
        payee: bill.payee,
        // A cash expense with no paper of its own goes by its voucher, shown once: on the petty cash sheet, not as a reference.
        reference: bill.reference === voucher || live.some((payment) => payment.pcvNo === bill.reference) ? "" : bill.reference,
        // Less than the bill when the costing sheet already counts the rest of it.
        remarks: row.amountCents === bill.amountCents ? bill.remarks : `Billed above the costing sheet on ${bill.ref}`,
        section: bill.section,
        line: bill.line,
        amountCents: row.amountCents,
        state: bill.state,
        paidFrom: list(live.map((payment) => payment.accountName)),
        voucher,
        checks: list(live.map(check)),
      };
    })
    .sort((a, b) => (a.dateKey < b.dateKey ? -1 : a.dateKey > b.dateKey ? 1 : a.ref.localeCompare(b.ref)));
}
