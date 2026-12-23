"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { CARD, Chip } from "@/components/costing/records-panel";
import { Button, Icon } from "@/components/ui";
import { OPEN_SECTIONS, expenseSection, groupExpenses } from "@/lib/expenses";
import { monthOfRange, type DayRange } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { CostSheet } from "./cost-sheet";
import { DateRangeFilter } from "./date-range-filter";
import { ExpenseSheet, ExpenseSummarySheet } from "./expense-sheet";
import { ExpenseDrawer, ExpenseHistoryDrawer, ExpenseModal, PaymentDrawer } from "./lazy";
import { MonthStepper } from "./month-stepper";
import { PettyCashPanel, type PettyCash } from "./petty-cash-panel";
import { PrintButton } from "./print-button";
import { useExpenseView } from "./use-expense-view";
import type {
  BillSummary,
  CostingRecord,
  DateKey,
  ExpenseRecord,
  ExpenseSection,
  FeeRule,
  FinanceEventLine,
  MoneyAccountSummary,
  MonthKey,
  PaymentDetail,
  RecordTrail,
  UncountedOut,
} from "@/types";

/** What a clicked row opens: an expense, or money that is not one, such as a transfer into petty cash. */
export type ExpenseEntry =
  | { kind: "expense"; bill: BillSummary; trail: RecordTrail; accounts: MoneyAccountSummary[] }
  | { kind: "payment"; payment: PaymentDetail; trail: RecordTrail };

/**
 * Every expense of a month, or of the days picked, sorted the way the cash
 * flow statement lists them. "All" is them at a glance, each section with its lines; a
 * sub-tab is one of them as a sheet. Petty Cash is the cash box's own sheet,
 * with its balances, and Costing the shop's costing sheet, filled by job
 * orders and purchase orders; the others are laid out like petty cash. Every
 * entry opens beside its sheet, to edit, delete or read its history.
 */
export function ExpensesPanel({
  records,
  costSheet,
  costingEnabled,
  uncounted,
  section,
  from,
  to,
  period,
  month,
  wholeMonth,
  firstMonth,
  currentMonth,
  accounts,
  feeRules,
  today,
  userName,
  petty,
  entry,
  history,
  isAdmin,
}: {
  records: ExpenseRecord[];
  /** The same days of the costing sheet. */
  costSheet: CostingRecord[];
  /** Whether the jobs behind it can be opened. */
  costingEnabled: boolean;
  uncounted: UncountedOut[];
  /** The sub-tab open; null for all of them. */
  section: ExpenseSection | null;
  /** The days shown; a month still running, up to today. */
  from: DateKey;
  to: DateKey;
  /** Those days in words: "December 2026", "Dec 21, 2026 to Dec 23, 2026". */
  period: string;
  /** The month shown, or the one the days start in. */
  month: MonthKey;
  wholeMonth: boolean;
  firstMonth: MonthKey;
  currentMonth: MonthKey;
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  today: string;
  userName: string;
  /** The petty cash sheet, on its own sub-tab. */
  petty: PettyCash | null;
  /** The entry open beside the sheet. */
  entry: ExpenseEntry | null;
  /** Every change to the expenses, when that is open. */
  history: { events: FinanceEventLine[]; limit: number; names: Record<string, string> } | null;
  /** Keeps the books: may delete, and change what was paid. */
  isAdmin: boolean;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [moving, startLoading] = useTransition();
  const view = useExpenseView();
  const loading = moving || view.opening;
  // Another section keeps the days, and other days the section.
  const go = (next: ExpenseSection | null, at: MonthKey | DayRange = wholeMonth ? month : { from, to }) => {
    const query = new URLSearchParams({ tab: "expenses" });
    if (next) query.set("section", next);
    const whole = typeof at === "string" ? at : monthOfRange(at, today);
    if (whole && whole !== currentMonth) query.set("month", whole);
    if (!whole && typeof at !== "string") {
      query.set("from", at.from);
      query.set("to", at.to);
    }
    startLoading(() => router.replace(`/finance?${query}`, { scroll: false }));
  };

  const shown = section ? records.filter((record) => record.section === section) : records;
  const total = shown.reduce((sum, record) => sum + record.amountCents, 0);
  const info = section ? expenseSection(section) : null;
  // Every account's on All; only the cash box's on Petty Cash.
  const others = section === null ? uncounted : section === "petty-cash" ? uncounted.filter((entry) => entry.cash) : [];
  // A voucher paid from petty cash is what puts an expense on its sheet; one from another cash account is not on it.
  const onSheet = (record: ExpenseRecord) => /PCV/i.test(record.voucher) && !!petty && record.paidFrom.split(", ").includes(petty.accountName);
  const offSheet = section === "petty-cash" ? shown.filter((record) => !onSheet(record)) : [];
  const offSheetTable = <ExpenseSheet label="Petty cash expenses not on the sheet" records={offSheet} onOpen={view.openEntry} />;
  const filter = <DateRangeFilter from={from} to={to} today={today} onChange={(days) => go(section, days)} />;
  const heading = info ? info.heading : "All expenses";
  const table = info ? (
    <ExpenseSheet label={heading} records={shown} onOpen={view.openEntry} />
  ) : (
    <ExpenseSummarySheet
      groups={groupExpenses(
        records,
        OPEN_SECTIONS.map((entry) => entry.key),
      )}
      totalCents={total}
      onOpen={(next) => go(next)}
    />
  );

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <MonthStepper month={month} firstMonth={firstMonth} currentMonth={currentMonth} label={period} onGo={(at) => go(section, at)} />
          <span className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" icon="clock" onClick={view.openHistory}>
              Expense history
            </Button>
            <Button icon="plus" onClick={() => setAdding(true)}>
              Add expense
            </Button>
          </span>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Expense sections">
          <Chip label="All" active={section === null} onClick={() => go(null)} />
          {OPEN_SECTIONS.map((entry) => (
            <Chip key={entry.key} label={entry.label} active={section === entry.key} onClick={() => go(entry.key)} />
          ))}
        </div>

        {others.length > 0 && (
          <Notice href={`/finance?tab=accounts&account=${encodeURIComponent(others[0].accountRef)}`} action="See the account">
            {formatMoney(others.reduce((sum, entry) => sum + entry.amountCents, 0))} in {others.length} {others.length === 1 ? "payment" : "payments"} went out{" "}
            {wholeMonth ? "this month" : "in these days"} as Other money out, so {others.length === 1 ? "it is" : "they are"} not counted here. If any was a cost, void it and add it as an expense.
          </Notice>
        )}

        {section === "costing" && (
          <CostSheet
            records={costSheet}
            period={period}
            month={month}
            days={wholeMonth ? { month } : { from, to }}
            filter={filter}
            loading={loading}
            costingEnabled={costingEnabled}
            onOpen={view.openEntry}
          />
        )}

        {/* Petty cash is its own sheet, with the balance of the cash box. */}
        {section !== "petty-cash" && section !== "costing" && (
          <section style={{ ...CARD, opacity: loading ? 0.6 : 1 }}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 700 }}>{heading}</h3>
                <span role="status" style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                  {loading ? "Loading…" : `${shown.length} ${shown.length === 1 ? "expense" : "expenses"} · ${formatMoney(total)}`}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                {filter}
                <PrintButton title={heading} period={period} landscape={info !== null} disabled={loading || shown.length === 0}>
                  {table}
                </PrintButton>
              </div>
            </div>
            {table}
          </section>
        )}

        {section === "petty-cash" && (
          <PettyCashPanel petty={petty} from={from} to={to} period={period} filter={filter} loading={loading} onOpen={view.openEntry} />
        )}

        {offSheet.length > 0 && (
          <section style={{ ...CARD, opacity: loading ? 0.6 : 1 }}>
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 700 }}>Not on the petty cash sheet</h3>
                <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                  {formatMoney(offSheet.reduce((sum, record) => sum + record.amountCents, 0))}, counted, but not paid from petty cash with a PCV No.
                </span>
              </div>
              <PrintButton title="Petty cash expenses not on the sheet" period={period} landscape disabled={loading}>
                {offSheetTable}
              </PrintButton>
            </div>
            {offSheetTable}
          </section>
        )}
      </div>

      {history && <ExpenseHistoryDrawer {...history} onOpen={view.openEntry} onClose={view.closeHistory} />}
      {entry?.kind === "expense" && (
        <ExpenseDrawer
          key={entry.bill.ref}
          bill={entry.bill}
          trail={entry.trail}
          accounts={entry.accounts}
          feeRules={feeRules}
          isAdmin={isAdmin}
          today={today}
          userName={userName}
          onClose={view.closeEntry}
        />
      )}
      {entry?.kind === "payment" && <PaymentDrawer key={entry.payment.ref} payment={entry.payment} trail={entry.trail} isAdmin={isAdmin} onClose={view.closeEntry} />}

      {adding && (
        <ExpenseModal
          section={section ?? "petty-cash"}
          accounts={accounts}
          feeRules={feeRules}
          today={today}
          startDate={to > today ? today : to}
          userName={userName}
          onClose={() => setAdding(false)}
        />
      )}
    </>
  );
}

/** Something the figures leave out, in one line, with where to settle it. */
function Notice({ href, action, children }: { href: string; action: string; children: ReactNode }) {
  return (
    <Link href={href} className="flex items-start gap-2" style={{ fontSize: "12px", color: "var(--text-secondary)", textDecoration: "none" }}>
      <span style={{ color: "var(--status-warning)", marginTop: 1 }}>
        <Icon name="alert-triangle" size={15} />
      </span>
      <span>
        {children} <span style={{ color: "var(--text-accent)" }}>{action}</span>
      </span>
    </Link>
  );
}
