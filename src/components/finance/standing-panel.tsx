"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { CARD } from "@/components/costing/records-panel";
import { Notice } from "@/components/forms/form-kit";
import { monthLabel } from "@/lib/finance-periods";
import { DrillModal, type DrillRequest } from "./drill-down";
import { MonthStepper } from "./month-stepper";
import { OfficialNotice } from "./official-notice";
import { PrintButton } from "./print-button";
import { StatementSheet } from "./statement-sheet";
import type { MonthKey, OfficialReport, StatementFigures } from "@/types";

/**
 * The live report: the shop's cash flow statement for a month. Sales less
 * expenses is the net income; receivables, payables and balances are no part
 * of it. A closed month has its saved reports under it.
 */
export function StandingPanel({
  statement,
  currentMonth,
  firstMonth,
  accountNames,
  official,
  uninvoiced,
  saved,
}: {
  statement: StatementFigures;
  currentMonth: MonthKey;
  firstMonth: MonthKey;
  accountNames: Record<string, string>;
  /** The frozen month-end report, once the month has closed. */
  official: OfficialReport | null;
  /** Finished jobs with no invoice, as of today. */
  uninvoiced: number;
  /** The month's saved reports, once it has closed. */
  saved: ReactNode;
}) {
  const router = useRouter();
  const [drill, setDrill] = useState<DrillRequest | null>(null);
  const [loading, startNavigation] = useTransition();
  const month = statement.period;
  const go = (next: MonthKey) =>
    startNavigation(() => router.replace(next === currentMonth ? "/finance?tab=standing" : `/finance?tab=standing&month=${next}`, { scroll: false }));
  const sheet = <StatementSheet statement={statement} onDrill={setDrill} />;

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <MonthStepper month={month} firstMonth={firstMonth} currentMonth={currentMonth} onGo={go} />

        {official && <OfficialNotice official={official} />}
        {month === currentMonth && <Notice tone="info">The month is still running, so these figures will change until it closes.</Notice>}
        {uninvoiced > 0 && (
          <Notice tone="warning">
            Not counted as a sale yet, whichever month they belong to:{" "}
            <Link href="/finance?tab=receivables" style={{ color: "var(--text-accent)" }}>
              {uninvoiced} finished {uninvoiced === 1 ? "job" : "jobs"} with no invoice
            </Link>
            .
          </Notice>
        )}

        <section style={{ ...CARD, opacity: loading ? 0.6 : 1 }}>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
            <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 700 }}>Financial Standing Report</h3>
            <PrintButton
              title="Financial Standing Report"
              period={`${monthLabel(month)}${month === currentMonth ? " (month still running)" : ""}`}
              disabled={loading}
            >
              {sheet}
            </PrintButton>
          </div>
          {sheet}
          <span style={{ fontSize: "11.5px", color: "var(--text-muted)", textWrap: "pretty" }}>
            Net Income = Sales - Total Expenses dated in {monthLabel(month)}, paid or not. Purchases / cost of sales is the costing sheet,
            filled by job orders and purchase orders. Receivables, payables and account balances are not
            part of it. Click any amount to see its records; to move an expense to another line, open its record and choose Correct.
          </span>
        </section>

        {saved}
      </div>

      {drill && <DrillModal request={drill} accountNames={accountNames} onClose={() => setDrill(null)} />}
    </>
  );
}
