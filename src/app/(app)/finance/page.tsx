import type { ReactNode } from "react";
import { redirect } from "next/navigation";
import { cashSheet, EMPTY_HISTORY, historyView } from "@/lib/account-periods";
import type { ExpenseEntry } from "@/components/finance/expenses-panel";
import { FinanceWorkspace } from "@/components/finance/finance-workspace";
import {
  AccountsPanel,
  DailySalesPanel,
  ExpensesPanel,
  IntakePanel,
  OverviewPanel,
  PayablesPanel,
  ReceivablesPanel,
  SavedReports,
  StandingPanel,
} from "@/components/finance/panels";
import { FINANCE_TABS, defaultFinanceTab, type FinanceTab } from "@/lib/finance-tabs";
import { isAiConfigured } from "@/lib/ai/client";
import { cachedFinanceSummary } from "@/lib/ai/finance-summary";
import { manilaDateKey } from "@/lib/booking-slots";
import { rangeProblem } from "@/lib/costing-sheets";
import { ModulePage } from "@/components/modules/module-page";
import { can } from "@/lib/business-roles";
import { isModuleEnabled } from "@/lib/businesses";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { verifySession } from "@/lib/dal/session";
import { EXPENSE_HISTORY_MAX, financeActor, listExpenseEvents } from "@/lib/dal/finance";
import { loadDailySales } from "@/lib/dal/daily-sales";
import { listAccountSummaries, listCounts, loadAccountHistory } from "@/lib/dal/finance-accounts";
import { listFeeRules } from "@/lib/dal/finance-fees";
import { countIntakeWaiting, intakeAllowance, listIntake } from "@/lib/dal/finance-intake";
import { findPaymentDetail } from "@/lib/dal/finance-money";
import { listBills, listPayees, listUnbilledReceipts } from "@/lib/dal/finance-bills";
import {
  listCustomerOptions,
  listInvoiceNumbers,
  listInvoices,
  listUninvoicedJobs,
} from "@/lib/dal/finance-invoices";
import { loadOverview, loadReport, loadStatement } from "@/lib/dal/finance-reports";
import { loadExpenses } from "@/lib/dal/finance-expenses";
import { isExpenseSection, openSection } from "@/lib/expenses";
import { isMonthKey, isYearKey, monthDays, monthKeyOf, monthLabel, monthOfDay, monthOfRange, rangeLabel, type DayRange } from "@/lib/finance-periods";
import type { FinanceReportKind } from "@/types";
import { billDocRecords, clientKey, clientPath, invoiceDocRecords, resolveDocTypes } from "@/lib/finance-clients";
import { listClientDocTypes } from "@/lib/dal/finance-clients";
import { holdRows } from "@/lib/figure-rows";
import { customerRows, payablesTotals, receivablesTotals, supplierRows } from "@/lib/finance-client-rows";
import { loadTrail } from "./load-trail";

export default async function FinancePage(props: PageProps<"/finance">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!isModuleEnabled(business, "finance")) return <ModulePage moduleKey="finance" />;

  const params = await props.searchParams;
  const [session, actor] = await Promise.all([verifySession(), financeActor()]);
  // Two powers, by role: the owner's report tabs (Overview and
  // Standing), and keeping the books — money accounts, voids, resolving counts.
  // The panels still call the second one `isAdmin`; it is the same check.
  const canSeeReports = can(session, "financeReports");
  const isAdmin = can(session, "financeBooks");
  // A person asking for a report tab they cannot see gets their own default
  // rather than an error.
  const allowed = FINANCE_TABS.filter((entry) => canSeeReports || !entry.adminOnly).map((entry) => entry.id);
  // Petty Cash was a tab of its own before it became a part of Expenses.
  if (params.tab === "petty") redirect("/finance?tab=expenses&section=petty-cash");
  // So was Income: Standing lists the same month and ends on the same net income.
  if (params.tab === "income") {
    const month = typeof params.month === "string" && isMonthKey(params.month) ? `&month=${params.month}` : "";
    redirect(`/finance?tab=standing${month}`);
  }
  // And Reports: each month's saved reports are under it on Standing, a year's under its December.
  if (params.tab === "reports") {
    const report = typeof params.report === "string" ? params.report : "";
    const period = report.split(":")[1] ?? "";
    const month = isYearKey(period) ? `${period}-12` : period;
    redirect(isMonthKey(month) ? `/finance?tab=standing&month=${month}&report=${encodeURIComponent(report)}` : "/finance?tab=standing");
  }
  const tab: FinanceTab = allowed.find((entry) => entry === params.tab) ?? defaultFinanceTab(canSeeReports);
  const now = new Date();
  const today = manilaDateKey(now);
  const currentMonth = monthKeyOf(now);
  const has = (key: "suppliers" | "quotes" | "crm") => business.modules.includes(key);
  const openInvoice = tab === "receivables" && typeof params.invoice === "string" ? params.invoice : null;
  const openBill = tab === "payables" && typeof params.bill === "string" ? params.bill : null;

  // Every tab shows the attention counts, which need the accounts, bills,
  // invoices and the records not yet entered.
  const [accounts, counts, bills, invoices, receipts, jobs, waiting] = await Promise.all([
    listAccountSummaries(today),
    listCounts(),
    listBills(today),
    listInvoices(today),
    has("suppliers") ? listUnbilledReceipts() : Promise.resolve([]),
    has("quotes") ? listUninvoicedJobs() : Promise.resolve([]),
    countIntakeWaiting(),
  ]);

  // A bill or invoice opens on its client's page, so every link to one lands there.
  const invoice = openInvoice ? invoices.find((entry) => entry.ref === openInvoice) : null;
  if (invoice) redirect(clientPath("receivables", clientKey(invoice.customerRef, invoice.customerName), { param: "invoice", ref: invoice.ref }));
  const bill = openBill ? bills.find((entry) => entry.ref === openBill) : null;
  if (bill) redirect(clientPath("payables", clientKey(bill.supplierRef, bill.payee), { param: "bill", ref: bill.ref }));

  const alerts = {
    intake: waiting,
    accounts: counts.filter((count) => count.status === "open").length,
    receivables: invoices.filter((invoice) => invoice.problems.length > 0).length + jobs.length,
    payables: bills.filter((bill) => bill.group === "overdue" || bill.group === "critical-overdue").length + receipts.length,
  };

  /** The petty cash sheet under its sub-tab, for the days the tab shows. */
  const pettyCash = async (range: DayRange) => {
    // The cash account named petty cash, else the first cash account.
    const usable = accounts.filter((account) => account.active);
    const account =
      usable.find((entry) => entry.type === "cash" && /petty/i.test(entry.name)) ??
      usable.find((entry) => entry.type === "cash") ??
      null;
    if (!account) return null;
    const history = await loadAccountHistory(account.ref, range.to > today ? today : range.to);
    return { accountRef: account.ref, accountName: account.name, sheet: cashSheet(history, range.from, range.to) };
  };

  /** What a row of the Expenses tab opens: an expense by its ref or its payment's, else the payment itself. */
  const expenseEntry = async (ref: string): Promise<ExpenseEntry | null> => {
    const payment = ref.startsWith("PY-") ? await findPaymentDetail(ref) : null;
    const bill = bills.find((entry) => entry.ref === (payment?.billRef ?? ref));
    if (bill) {
      const paidFrom = bill.payments.map((entry) => entry.accountRef);
      return { kind: "expense", bill, trail: await loadTrail(bill), accounts: accounts.filter((account) => account.active || paidFrom.includes(account.ref)) };
    }
    return payment && { kind: "payment", payment, trail: await loadTrail({ ref: payment.ref, payments: [] }) };
  };

  let panel: ReactNode;
  if (tab === "overview") {
    const { accountNames, ...overview } = await loadOverview(business);
    // Long drill-down lists stay on the server until a figure is opened.
    const light = {
      ...overview,
      income: holdRows(overview.income, { from: "income", month: overview.month }, "income"),
      standing: holdRows(overview.standing, { from: "standing", asOf: overview.today }, "standing"),
    };
    panel = <OverviewPanel overview={light} accountNames={accountNames} />;
  } else if (tab === "standing") {
    const month = typeof params.month === "string" && isMonthKey(params.month) && params.month <= currentMonth ? params.month : currentMonth;
    // ?report=income:2026-09:2 opens that revision as it was frozen.
    const [kind, period = "", rev] = typeof params.report === "string" ? params.report.split(":") : [];
    const revision = Number.parseInt(rev ?? "", 10);
    const valid =
      Number.isInteger(revision) &&
      (((kind === "income" || kind === "standing") && isMonthKey(period)) ||
        ((kind === "annual-income" || kind === "year-end-standing") && isYearKey(period)));
    const [{ statement, firstMonth, accountNames, official, saved }, openReport] = await Promise.all([
      loadStatement(month),
      valid ? loadReport(kind as FinanceReportKind, period, revision) : Promise.resolve(null),
    ]);
    // A cache read only: opening a report never pays for a summary.
    const openSummary = openReport ? await cachedFinanceSummary(openReport) : null;
    // A frozen standing report keeps every record behind each line; those load when opened.
    const source = openReport && { from: "report" as const, kind: openReport.kind, period: openReport.period, revision: openReport.revision };
    const lightReport =
      openReport && source
        ? {
            ...openReport,
            statement: openReport.statement && holdRows(openReport.statement, source, "statement"),
          }
        : null;
    panel = (
      <StandingPanel
        statement={holdRows(statement, { from: "statement", period: month }, "statement")}
        currentMonth={currentMonth}
        firstMonth={firstMonth}
        accountNames={accountNames}
        official={official}
        // Finished work not invoiced is no sale yet. Goods not billed do count: the costing sheet has them.
        uninvoiced={jobs.length}
        saved={
          saved.length > 0 || lightReport ? (
            <SavedReports key={month} month={month} archive={saved} openReport={lightReport} openSummary={openSummary} aiReady={isAiConfigured()} />
          ) : null
        }
      />
    );
  } else if (tab === "sales") {
    const asked = { from: String(params.from ?? ""), to: String(params.to ?? "") };
    const range = rangeProblem(asked.from, asked.to) ? { from: `${currentMonth}-01`, to: today } : asked;
    panel = <DailySalesPanel days={await loadDailySales(range.from, range.to)} {...range} today={today} />;
  } else if (tab === "expenses") {
    // A link to a section no longer used opens the one its expenses moved to.
    const section = isExpenseSection(params.section) ? openSection(params.section) : null;
    // The days asked for (?from=…&to=…), else a month. Days that make a month are shown as that month.
    const asked = { from: String(params.from ?? ""), to: String(params.to ?? "") };
    const picked = rangeProblem(asked.from, asked.to) ? null : asked;
    const askedMonth = typeof params.month === "string" && isMonthKey(params.month) && params.month <= currentMonth ? params.month : currentMonth;
    const wholeMonth = picked ? monthOfRange(picked, today) : askedMonth;
    const month = wholeMonth ?? monthOfDay(asked.from);
    const { first, last } = monthDays(month);
    const days = wholeMonth ? { from: first, to: last } : asked;
    // As the date boxes show them: a month still running, up to today.
    const range = wholeMonth && last > today ? { from: first, to: today } : days;
    const period = wholeMonth ? monthLabel(wholeMonth) : rangeLabel(days);
    const [expenses, feeRules, petty, entry, events] = await Promise.all([
      loadExpenses(days, bills),
      listFeeRules(),
      section === "petty-cash" ? pettyCash(range) : Promise.resolve(null),
      typeof params.entry === "string" ? expenseEntry(params.entry) : Promise.resolve(null),
      params.history === "1" ? listExpenseEvents() : Promise.resolve(null),
    ]);
    const history = events && {
      events,
      limit: EXPENSE_HISTORY_MAX,
      names: Object.fromEntries(bills.filter((bill) => events.some((event) => event.ref === bill.ref)).map((bill) => [bill.ref, bill.line])),
    };
    panel = (
      <ExpensesPanel
        key={section ?? "all"}
        {...expenses}
        // Only its own sub-tab shows the sheet's rows.
        costSheet={section === "costing" ? expenses.costSheet : []}
        costingEnabled={business.modules.includes("costing")}
        section={section}
        {...range}
        period={period}
        month={month}
        wholeMonth={wholeMonth !== null}
        currentMonth={currentMonth}
        accounts={accounts.filter((account) => account.active)}
        feeRules={feeRules}
        today={today}
        userName={actor.name}
        petty={petty}
        entry={entry}
        history={history}
        isAdmin={isAdmin}
      />
    );
  } else if (tab === "accounts") {
    const paymentRef = typeof params.payment === "string" ? params.payment : null;
    const openRef = typeof params.account === "string" ? params.account : null;
    const [feeRules, payment, history] = await Promise.all([
      listFeeRules(),
      paymentRef ? findPaymentDetail(paymentRef) : Promise.resolve(null),
      // Only the open account's history is built: it reads its documents too.
      openRef ? loadAccountHistory(openRef, today).then(historyView) : Promise.resolve(EMPTY_HISTORY),
    ]);
    const openPayment = payment ? { payment, trail: await loadTrail({ ref: payment.ref, payments: [] }) } : null;
    panel = (
      <AccountsPanel
        accounts={accounts}
        counts={counts}
        feeRules={feeRules}
        openPayment={openPayment}
        history={history}
        openRef={openRef}
        isAdmin={isAdmin}
        today={today}
      />
    );
  } else if (tab === "intake") {
    const [items, feeRules, allowance] = await Promise.all([listIntake(business.name), listFeeRules(), intakeAllowance()]);
    panel = (
      <IntakePanel
        items={items}
        openRef={typeof params.item === "string" ? params.item : null}
        accounts={accounts.filter((account) => account.active)}
        feeRules={feeRules}
        allowance={allowance}
        isAdmin={isAdmin}
        today={today}
      />
    );
  } else if (tab === "receivables") {
    const [customers, numbers, feeRules, stored] = await Promise.all([
      has("crm") ? listCustomerOptions() : Promise.resolve([]),
      listInvoiceNumbers(),
      listFeeRules(),
      listClientDocTypes("receivables"),
    ]);
    panel = (
      <ReceivablesPanel
        rows={customerRows(invoices)}
        totals={receivablesTotals(invoices)}
        accounts={accounts}
        customers={customers}
        jobs={jobs}
        numbers={numbers}
        docTypes={resolveDocTypes(stored, invoiceDocRecords(invoices), "si")}
        feeRules={feeRules}
        today={today}
        userName={actor.name}
      />
    );
  } else {
    const [payees, feeRules, stored] = await Promise.all([
      has("suppliers") ? listPayees() : Promise.resolve([]),
      listFeeRules(),
      listClientDocTypes("payables"),
    ]);
    panel = (
      <PayablesPanel
        rows={supplierRows(bills)}
        totals={payablesTotals(bills)}
        accounts={accounts}
        payees={payees}
        receipts={receipts}
        docTypes={resolveDocTypes(stored, billDocRecords(bills), null)}
        feeRules={feeRules}
        today={today}
        userName={actor.name}
        canWaive={isAdmin}
      />
    );
  }

  return (
    <FinanceWorkspace tab={tab} isAdmin={canSeeReports} alerts={alerts}>
      {panel}
    </FinanceWorkspace>
  );
}
