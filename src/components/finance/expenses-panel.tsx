"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { CARD, Chip } from "@/components/costing/records-panel";
import { Button, Icon } from "@/components/ui";
import { EXPENSE_SECTIONS, expenseSection, groupExpenses } from "@/lib/expenses";
import { monthDays } from "@/lib/finance-periods";
import { formatMoney } from "@/lib/format";
import { CostSheet } from "./cost-sheet";
import { ExpenseSheet, ExpenseSummarySheet } from "./expense-sheet";
import { ExpenseModal } from "./lazy";
import { MonthStepper } from "./month-stepper";
import type { CostingRecord, ExpenseRecord, ExpenseSection, FeeRule, MoneyAccountSummary, MonthKey, UncountedOut } from "@/types";

/**
 * Every expense of a month, sorted the way the cash flow statement lists
 * them. "All" is the month at a glance, each section with its lines; a
 * sub-tab is one section as a sheet. Petty Cash is the cash box's own sheet,
 * with its balances, and Costing the shop's costing sheet, filled by job
 * orders and purchase orders; the others are laid out like petty cash.
 */
export function ExpensesPanel({
  records,
  costSheet,
  costingEnabled,
  uncounted,
  section,
  month,
  firstMonth,
  currentMonth,
  accounts,
  feeRules,
  today,
  userName,
  sheet,
}: {
  records: ExpenseRecord[];
  /** The month of the costing sheet. */
  costSheet: CostingRecord[];
  /** Whether the jobs behind it can be opened. */
  costingEnabled: boolean;
  uncounted: UncountedOut[];
  /** The sub-tab open; null for all of them. */
  section: ExpenseSection | null;
  month: MonthKey;
  firstMonth: MonthKey;
  currentMonth: MonthKey;
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  today: string;
  userName: string;
  /** The petty cash sheet, on its own sub-tab. */
  sheet: ReactNode;
}) {
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [loading, startLoading] = useTransition();
  const go = (next: ExpenseSection | null, at = month) => {
    const query = new URLSearchParams({ tab: "expenses" });
    if (next) query.set("section", next);
    if (at !== currentMonth) query.set("month", at);
    startLoading(() => router.replace(`/finance?${query}`, { scroll: false }));
  };

  const shown = section ? records.filter((record) => record.section === section) : records;
  const total = shown.reduce((sum, record) => sum + record.amountCents, 0);
  const info = section ? expenseSection(section) : null;
  // Every account's on All; only the cash box's on Petty Cash.
  const others = section === null ? uncounted : section === "petty-cash" ? uncounted.filter((entry) => entry.cash) : [];
  // A voucher is what puts an expense on the petty cash sheet.
  const offSheet = section === "petty-cash" ? shown.filter((record) => !/PCV/i.test(record.voucher)) : [];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <MonthStepper month={month} firstMonth={firstMonth} currentMonth={currentMonth} onGo={(at) => go(section, at)} />
          <Button icon="plus" onClick={() => setAdding(true)}>
            Add expense
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Expense sections">
          <Chip label="All" active={section === null} onClick={() => go(null)} />
          {EXPENSE_SECTIONS.map((entry) => (
            <Chip key={entry.key} label={entry.label} active={section === entry.key} onClick={() => go(entry.key)} />
          ))}
        </div>

        {others.length > 0 && (
          <Notice href={`/finance?tab=accounts&account=${encodeURIComponent(others[0].accountRef)}`} action="See the account">
            {formatMoney(others.reduce((sum, entry) => sum + entry.amountCents, 0))} in {others.length} {others.length === 1 ? "payment" : "payments"} went out
            this month as Other money out, so {others.length === 1 ? "it is" : "they are"} not counted here. If any was a cost, void it and add it as an expense.
          </Notice>
        )}

        {offSheet.length > 0 && (
          <Notice href={`/finance?tab=payables&bill=${encodeURIComponent(offSheet[0].ref)}`} action={`Open ${offSheet[0].ref}`}>
            {formatMoney(offSheet.reduce((sum, record) => sum + record.amountCents, 0))} in {offSheet.length} petty cash{" "}
            {offSheet.length === 1 ? "expense was" : "expenses were"} not paid from a cash account, so {offSheet.length === 1 ? "it is" : "they are"} counted but
            not on this sheet.
          </Notice>
        )}

        {section === "costing" && <CostSheet records={costSheet} month={month} loading={loading} costingEnabled={costingEnabled} />}

        {/* Petty cash is its own sheet, with the balance of the cash box. */}
        {section !== "petty-cash" && section !== "costing" && (
          <section style={{ ...CARD, opacity: loading ? 0.6 : 1 }}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 700 }}>{info ? info.heading : "All expenses"}</h3>
              <span role="status" style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                {loading ? "Loading…" : `${shown.length} ${shown.length === 1 ? "expense" : "expenses"} · ${formatMoney(total)}`}
              </span>
            </div>
            {info ? (
              <ExpenseSheet label={info.heading} records={shown} />
            ) : (
              <ExpenseSummarySheet
                groups={groupExpenses(
                  records,
                  EXPENSE_SECTIONS.map((entry) => entry.key),
                )}
                totalCents={total}
                onOpen={go}
              />
            )}
          </section>
        )}

        {sheet}
      </div>

      {adding && (
        <ExpenseModal
          section={section ?? "petty-cash"}
          accounts={accounts}
          feeRules={feeRules}
          today={today}
          startDate={month === currentMonth ? today : monthDays(month).last}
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
