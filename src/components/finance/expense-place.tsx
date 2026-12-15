"use client";

import { useEffect, useId, useState, type ReactNode } from "react";
import { expenseLinesAction } from "@/app/actions/finance";
import { Field, INPUT, SELECT } from "@/components/forms/form-kit";
import { EXPENSE_LINE_MAX, EXPENSE_SECTIONS, defaultLine, expenseSection, tidyLine } from "@/lib/expenses";
import type { ExpenseCategory, ExpenseSection } from "@/types";

/**
 * Where an expense goes on the cash flow statement: its section and its line.
 * Every form that enters a cost uses it, so the two read the same everywhere.
 * The section follows `auto` until a person picks one; the line can be left
 * empty, and its placeholder says what it will then go by.
 */
export function useExpensePlace({
  auto,
  initial = null,
  category,
  payee,
  active = true,
}: {
  /** The section worked out from the rest of the form. */
  auto: ExpenseSection;
  /** A saved expense's place, when correcting one. */
  initial?: { section: ExpenseSection; line: string } | null;
  /** The form's own category, or null when the section and line decide it. */
  category: ExpenseCategory | null;
  payee: string;
  /** False while the form is not entering a cost. */
  active?: boolean;
}): { section: ExpenseSection; line: string; fields: ReactNode } {
  const list = useId();
  const [picked, setPicked] = useState<ExpenseSection | null>(initial?.section ?? null);
  const section = picked ?? auto;
  const fallback = category ? defaultLine(section, category, payee) : null;
  const [line, setLine] = useState(() =>
    // A line nobody typed stays empty, so it keeps following the payee and category.
    initial && category && initial.line === defaultLine(initial.section, category, payee) ? "" : (initial?.line ?? ""),
  );
  const [used, setUsed] = useState<Partial<Record<ExpenseSection, string[]>>>({});

  useEffect(() => {
    if (!active) return;
    let live = true;
    void expenseLinesAction().then((result) => {
      if (live && result.ok) setUsed(result.lines);
    });
    return () => {
      live = false;
    };
  }, [active]);

  const info = expenseSection(section);
  const options = [...new Set([...info.lines.map((entry) => entry.label), ...(used[section] ?? [])])];
  return {
    section,
    line: tidyLine(line, section),
    fields: (
      <>
        <Field label="Expense section" required hint={info.hint}>
          <select style={SELECT} value={section} onChange={(event) => setPicked(event.target.value as ExpenseSection)}>
            {EXPENSE_SECTIONS.map((entry) => (
              <option key={entry.key} value={entry.key}>
                {entry.label}
              </option>
            ))}
          </select>
        </Field>
        <Field
          label="Statement line"
          required={fallback === null}
          hint={
            fallback === null
              ? "Pick one or type your own. Expenses on the same line add up on the statement."
              : "Pick one, type your own, or leave it as shown."
          }
        >
          <input
            style={INPUT}
            value={line}
            maxLength={EXPENSE_LINE_MAX}
            list={list}
            placeholder={fallback ?? info.lines[0].label}
            onChange={(event) => setLine(event.target.value)}
          />
          <datalist id={list}>
            {options.map((option) => (
              <option key={option} value={option} />
            ))}
          </datalist>
        </Field>
      </>
    ),
  };
}
