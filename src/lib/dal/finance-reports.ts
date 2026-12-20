import "server-only";

import { manilaDateKey } from "@/lib/booking-slots";
import { ar90Problems, isOver90, reportTitle } from "@/lib/finance";
import { monthKeyOf, periodLabel } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { figureAt } from "@/lib/figure-rows";
import { listUnbilledReceipts } from "./finance-bills";
import { accountNamesOf, firstMonthOf, incomeOf, readBooksFor, standingOf, statementOf, type Books } from "./finance-books";
import { findReport, isEarlierFormat, listArchive } from "./finance-close";
import { listUninvoicedJobs } from "./finance-invoices";
import { requireCapability } from "./session";
import type {
  ArchiveMonth,
  Business,
  FinanceAlert,
  FinanceOverview,
  FinanceReportKind,
  FigureSource,
  FinanceReportView,
  MonthKey,
  OfficialReport,
  SourceRow,
  StatementFigures,
} from "@/types";

/**
 * The owner's reports, worked out live from the records. The Overview and the
 * Financial Standing statement read the same sales and expenses, so both end
 * on the same net income. Administrators only: these are the owner's figures.
 */

/** The signed-in administrator's business, and its records. */
async function readBooks(): Promise<{ businessId: string; books: Books }> {
  const { activeBusinessId } = await requireCapability("financeReports");
  return { businessId: activeBusinessId, books: await readBooksFor(activeBusinessId) };
}

/** The month's frozen standing report, once it has closed. */
function officialOf(archive: ArchiveMonth[], month: MonthKey): OfficialReport | null {
  const entry = archive.find((item) => item.period === month);
  const latest = entry?.standing.at(-1);
  if (!entry || !latest) return null;
  return {
    kind: "standing",
    period: month,
    title: reportTitle("standing", month, latest.revision),
    revision: latest.revision,
    generatedAt: latest.generatedAt,
    changed: entry.standingChanges.length > 0,
  };
}

/** The Financial Standing Report, live: the month's cash flow statement. */
export async function loadStatement(month: MonthKey): Promise<{
  statement: StatementFigures;
  firstMonth: MonthKey;
  accountNames: Record<string, string>;
  official: OfficialReport | null;
  /** The month's saved reports, and for December its year's. */
  saved: ArchiveMonth[];
}> {
  const { businessId, books } = await readBooks();
  const archive = await listArchive(businessId, books);
  return {
    statement: statementOf(books, month),
    firstMonth: firstMonthOf(books) ?? month,
    accountNames: accountNamesOf(books),
    official: officialOf(archive, month),
    saved: archive.filter((entry) => entry.period === month || (month.endsWith("-12") && entry.period === month.slice(0, 4))),
  };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/**
 * The owner's Finance screen: this month's sales, expenses and net income,
 * what is held and owed today beside them, and only the items that need someone. Anything normal stays
 * on the other tabs.
 */
export async function loadOverview(business: Business): Promise<FinanceOverview & { accountNames: Record<string, string> }> {
  const now = new Date();
  const today = manilaDateKey(now);
  const month = monthKeyOf(now);
  const has = (key: "quotes" | "suppliers") => business.modules.includes(key);
  const [{ businessId, books }, jobs, receipts] = await Promise.all([
    readBooks(),
    has("quotes") ? listUninvoicedJobs() : Promise.resolve([]),
    has("suppliers") ? listUnbilledReceipts() : Promise.resolve([]),
  ]);
  const archive = await listArchive(businessId, books);
  const income = incomeOf(books, month);
  const { standing, attention } = standingOf(books, today);

  // The 90+ day control is judged on the follow-up as it stands now.
  const owedRefs = new Set(standing.receivable.rows.map((row) => row.ref));
  const missingFollowUp = books.invoices.filter(
    (doc) => owedRefs.has(doc.ref) && isOver90(doc.invoiceDate, today) && ar90Problems(doc.followUp, today).length > 0,
  );

  const alerts: FinanceAlert[] = [];
  if (attention.ar90.rows.length > 0) {
    alerts.push({
      key: "ar90",
      title: `${plural(attention.ar90.rows.length, "receivable", "receivables")} over 90 days`,
      detail: attention.ar90.rows.slice(0, 2).map((row) => row.label).join(", "),
      amount: formatMoney(attention.ar90.cents),
      href: "/finance?tab=receivables",
      tone: "negative",
    });
  }
  if (missingFollowUp.length > 0) {
    alerts.push({
      key: "follow-up",
      title: `${plural(missingFollowUp.length, "receivable", "receivables")} over 90 days without the required follow-up`,
      detail: missingFollowUp.slice(0, 2).map((doc) => `Invoice ${doc.number} · ${doc.customerName}`).join(", "),
      amount: "",
      href: "/finance?tab=receivables",
      tone: "negative",
    });
  }
  if (attention.apOverdue.rows.length > 0) {
    alerts.push({
      key: "ap-overdue",
      title: `${plural(attention.apOverdue.rows.length, "bill", "bills")} overdue`,
      detail: attention.apOverdue.rows.slice(0, 2).map((row) => row.label).join(", "),
      amount: formatMoney(attention.apOverdue.cents),
      href: "/finance?tab=payables",
      tone: "negative",
    });
  }
  if (attention.apDue7.rows.length > 0) {
    alerts.push({
      key: "ap-due7",
      title: `${plural(attention.apDue7.rows.length, "bill", "bills")} due within 7 days`,
      detail: attention.apDue7.rows.slice(0, 2).map((row) => row.label).join(", "),
      amount: formatMoney(attention.apDue7.cents),
      href: "/finance?tab=payables",
      tone: "warning",
    });
  }
  if (attention.differences.rows.length > 0) {
    const names = new Map(books.accounts.map((account) => [account.ref, account.name]));
    alerts.push({
      key: "differences",
      title: `${plural(attention.differences.rows.length, "cash or bank count differs", "cash or bank counts differ")} from the book`,
      detail: attention.differences.rows.slice(0, 2).map((row) => names.get(row.accountRef ?? "") ?? row.ref).join(", "),
      amount: "",
      href: "/finance?tab=accounts",
      tone: "negative",
    });
  }
  // Records missing from AR and AP make every figure above incomplete, so the
  // owner hears about them here rather than only on the tabs.
  if (jobs.length > 0) {
    alerts.push({
      key: "uninvoiced",
      title: `${plural(jobs.length, "completed job order has", "completed job orders have")} no invoice`,
      detail: "Finished work is not counted as a sale or a receivable until it is invoiced.",
      amount: formatMoney(jobs.reduce((sum, job) => sum + job.approvedTotalCents, 0)),
      href: "/finance?tab=receivables",
      tone: "warning",
    });
  }
  if (receipts.length > 0) {
    alerts.push({
      key: "unbilled",
      title: `${plural(receipts.length, "supplier receipt has", "supplier receipts have")} no bill`,
      detail: "Their cost is counted, but what is owed for them is not on Payables until billed.",
      amount: formatMoney(receipts.reduce((sum, receipt) => sum + receipt.totalCents, 0)),
      href: "/finance?tab=payables",
      tone: "warning",
    });
  }
  // A closed month whose records no longer match its report: an entry, edit
  // or void dated in it since the close. Only an administrator can decide
  // whether that is a correction and issue the next revision.
  const changed = archive.filter((entry) => entry.incomeChanges.length > 0 || entry.standingChanges.length > 0);
  if (changed.length > 0) {
    alerts.push({
      key: "corrections",
      title: `${plural(changed.length, "closed report period has", "closed report periods have")} changes waiting for review`,
      detail: `${changed.map((entry) => periodLabel(entry.period)).join(", ")}: records dated in ${changed.length === 1 ? "it" : "them"} changed after the report was made.`,
      amount: "",
      // The latest of them; a year's reports are under its December.
      href: `/finance?tab=standing&month=${changed[0].annual ? `${changed[0].period}-12` : changed[0].period}`,
      tone: "negative",
    });
  }

  return {
    today,
    month,
    income,
    standing,
    alerts,
    accountNames: accountNamesOf(books),
  };
}

/** One frozen revision, to view on screen with its own drill-down. None for a standing report in the earlier format. */
export async function loadReport(kind: FinanceReportKind, period: string, revision: number): Promise<FinanceReportView | null> {
  const { activeBusinessId } = await requireCapability("financeReports");
  const doc = await findReport(activeBusinessId, kind, period, revision);
  if (!doc || isEarlierFormat(doc)) return null;
  const { businessId, generatedAt, ...rest } = doc;
  void businessId;
  return { ...rest, generatedAt: generatedAt.toISOString() };
}

/**
 * The rows of one figure that was sent without them (see `holdRows`), for
 * its drill-down. Live figures are worked out again from the records; a
 * frozen report's are read from the revision itself. Null when there is no
 * such figure.
 */
export async function loadFigureRows(source: FigureSource, path: string): Promise<SourceRow[] | null> {
  if (source.from === "report") {
    const report = await loadReport(source.kind, source.period, source.revision);
    return report ? (figureAt(report, path)?.rows ?? null) : null;
  }
  const { books } = await readBooks();
  const root =
    source.from === "standing"
      ? standingOf(books, source.asOf)
      : source.from === "statement"
        ? { statement: statementOf(books, source.period) }
        : { income: incomeOf(books, source.month) };
  return figureAt(root, path)?.rows ?? null;
}
