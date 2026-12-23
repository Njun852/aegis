"use client";

import { useState, type CSSProperties } from "react";
import { Chip } from "@/components/costing/records-panel";
import { INPUT } from "@/components/forms/form-kit";
import { quickRanges } from "@/lib/account-periods";
import { rangeProblem } from "@/lib/costing-sheets";
import type { DayRange } from "@/lib/finance-periods";
import type { DateKey } from "@/types";

/** The days shown: From and To, or Today, This week, This month and Last month in one click. Sits in a sheet's own heading, beside Print. */
export function DateRangeFilter({ from, to, today, onChange }: DayRange & { today: DateKey; onChange: (days: DayRange) => void }) {
  // The days as typed, which may not make a range yet.
  const [typed, setTyped] = useState({ from, to });
  const [seen, setSeen] = useState({ from, to });
  if (seen.from !== from || seen.to !== to) {
    setSeen({ from, to });
    setTyped({ from, to });
  }
  const problem = rangeProblem(typed.from, typed.to);
  const setDays = (days: DayRange) => {
    setTyped(days);
    if (!rangeProblem(days.from, days.to)) onChange(days);
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2">
      <label className="flex items-center gap-1.5" style={LABEL}>
        From
        <input style={DAY} type="date" value={typed.from} max={typed.to || today} onChange={(event) => setDays({ ...typed, from: event.target.value })} />
      </label>
      <label className="flex items-center gap-1.5" style={LABEL}>
        To
        <input style={DAY} type="date" value={typed.to} min={typed.from} max={today} onChange={(event) => setDays({ ...typed, to: event.target.value })} />
      </label>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick ranges">
        {quickRanges(today).map((range) => (
          <Chip
            key={range.label}
            label={range.label}
            active={range.from === typed.from && range.to === typed.to}
            onClick={() => setDays({ from: range.from, to: range.to })}
          />
        ))}
      </div>
      {problem && (
        <span role="alert" style={{ fontSize: "12px", color: "var(--status-negative)" }}>
          {problem}
        </span>
      )}
    </div>
  );
}

const LABEL: CSSProperties = { fontSize: "11px", color: "var(--text-muted)" };
const DAY: CSSProperties = { ...INPUT, width: 136, padding: "4px 9px" };
