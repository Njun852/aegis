"use client";

import { Button } from "@/components/ui";
import { addMonths, monthLabel } from "@/lib/finance-periods";
import type { MonthKey } from "@/types";

/** Earlier and later months, from the first with records to the one running. */
export function MonthStepper({
  month,
  firstMonth,
  currentMonth,
  label = monthLabel(month),
  onGo,
}: {
  month: MonthKey;
  firstMonth: MonthKey;
  currentMonth: MonthKey;
  /** What is shown, when it is not the whole month. */
  label?: string;
  onGo: (month: MonthKey) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="secondary" icon="arrow-left" disabled={month <= firstMonth} onClick={() => onGo(addMonths(month, -1))}>
        Earlier
      </Button>
      {/* On a phone the month takes its own line, so its buttons stay together. */}
      <strong className="order-first w-full sm:order-none sm:w-auto sm:text-center" style={{ fontFamily: "var(--font-display)", fontSize: "16px", minWidth: 150 }}>
        {label}
      </strong>
      <Button size="sm" variant="secondary" iconRight="arrow-right" disabled={month >= currentMonth} onClick={() => onGo(addMonths(month, 1))}>
        Later
      </Button>
      {month !== currentMonth && (
        <Button size="sm" variant="ghost" onClick={() => onGo(currentMonth)}>
          This month
        </Button>
      )}
    </div>
  );
}
