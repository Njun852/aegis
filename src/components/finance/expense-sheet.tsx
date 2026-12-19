"use client";

import Link from "next/link";
import { Fragment } from "react";
import { sheetDay } from "@/lib/account-periods";
import { expenseSection, type ExpenseGroup } from "@/lib/expenses";
import { formatAmount } from "@/lib/quotations";
import { SHEET_AMOUNT, SHEET_CELL, SHEET_HEAD, SHEET_LINK, SHEET_RED, SHEET_RULED, SHEET_TABLE, SHEET_TEXT } from "./sheet-style";
import type { ExpenseRecord, ExpenseSection } from "@/types";

const COLUMNS: [name: string, width?: number][] = [
  ["DATE", 96],
  ["CHECK / REF NO.", 150],
  ["REQST."],
  ["TYPE", 190],
  ["PAID FROM", 130],
  ["AMOUNT EXPENSE", 120],
  ["RUNNING TOTAL", 120],
];

/** Opens the expense, or for a fee the account it was taken from. */
function recordHref(record: ExpenseRecord): string {
  return record.kind === "bill"
    ? `/finance?tab=payables&bill=${encodeURIComponent(record.ref)}`
    : `/finance?tab=accounts&account=${encodeURIComponent(record.accountRef ?? "")}`;
}

/**
 * One kind of expense for a month, laid out as the petty cash sheet: each day
 * opens with its date in red, then its expenses, then a ruled line with the
 * day's total and the total so far. These are not paid from one cash box, so
 * the account that paid and the running total stand where the sheet has its
 * balances. The PCV No. is the petty cash sheet's own, so here the number is
 * the cheque's, else the receipt or reference. Takes the records oldest
 * first; each opens its expense.
 */
export function ExpenseSheet({ label, records }: { label: string; records: ExpenseRecord[] }) {
  const days: { dateKey: string; rows: ExpenseRecord[]; cents: number; toDateCents: number }[] = [];
  let running = 0;
  for (const record of records) {
    let day = days[days.length - 1];
    if (!day || day.dateKey !== record.dateKey) {
      day = { dateKey: record.dateKey, rows: [], cents: 0, toDateCents: 0 };
      days.push(day);
    }
    running += record.amountCents;
    day.rows.push(record);
    day.cents += record.amountCents;
    day.toDateCents = running;
  }

  return (
    <div className="overflow-x-auto">
      <table style={{ ...SHEET_TABLE, minWidth: 960 }} aria-label={label}>
        <colgroup>
          {COLUMNS.map(([name, width]) => (
            <col key={name} style={width ? { width } : undefined} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {COLUMNS.map(([name]) => (
              <th key={name} scope="col" style={SHEET_HEAD}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {days.map((day) => (
            <Fragment key={day.dateKey}>
              {day.rows.map((record, index) => (
                <tr key={`${record.kind}-${record.ref}`}>
                  <td style={{ ...SHEET_CELL, color: SHEET_RED, fontWeight: 700 }}>{index === 0 ? sheetDay(day.dateKey) : ""}</td>
                  <td style={{ ...SHEET_CELL, fontWeight: 700, whiteSpace: "normal" }}>{record.checks || record.reference}</td>
                  <td style={SHEET_TEXT}>
                    <Link href={recordHref(record)} style={SHEET_LINK} title={`Open ${record.ref}`}>
                      {/* The reference is in its own column unless a cheque took it. */}
                      {[record.payee, record.checks ? record.reference : "", record.remarks].filter(Boolean).join(" · ").toUpperCase()}
                    </Link>
                  </td>
                  <td style={SHEET_TEXT}>{record.line.toUpperCase()}</td>
                  <td style={{ ...SHEET_CELL, whiteSpace: "normal", ...(record.state === "Paid" ? {} : { color: SHEET_RED }) }}>
                    {(record.state === "Paid" ? record.paidFrom : record.state).toUpperCase()}
                  </td>
                  <td style={SHEET_AMOUNT}>{formatAmount(record.amountCents)}</td>
                  <td style={SHEET_CELL} />
                </tr>
              ))}
              <tr>
                {COLUMNS.slice(0, -2).map(([name]) => (
                  <td key={name} style={SHEET_CELL} />
                ))}
                <td style={SHEET_RULED}>{formatAmount(day.cents)}</td>
                <td style={{ ...SHEET_RULED, fontWeight: 700 }}>{formatAmount(day.toDateCents)}</td>
              </tr>
            </Fragment>
          ))}
          {days.length === 0 && <EmptyRow columns={COLUMNS.length} />}
        </tbody>
      </table>
    </div>
  );
}

/** Every kind of expense in a month with its lines and, in red as on the statement, its total. A kind opens its own sheet. */
export function ExpenseSummarySheet({ groups, totalCents, onOpen }: { groups: ExpenseGroup[]; totalCents: number; onOpen: (section: ExpenseSection) => void }) {
  return (
    <div className="overflow-x-auto">
      <table style={{ ...SHEET_TABLE, minWidth: 450 }} aria-label="All expenses">
        <colgroup>
          <col />
          <col className="w-[116px] sm:w-[150px]" />
          <col className="w-[150px] sm:w-[190px]" />
        </colgroup>
        <thead>
          <tr>
            {["EXPENSE", "AMOUNT", "TOTAL"].map((name) => (
              <th key={name} scope="col" style={SHEET_HEAD}>
                {name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => (
            <Fragment key={group.key}>
              <tr>
                <td style={{ ...SHEET_TEXT, fontWeight: 700 }}>
                  <button
                    type="button"
                    onClick={() => onOpen(group.key)}
                    title={`Open ${expenseSection(group.key).label}`}
                    style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "inherit", cursor: "pointer", textAlign: "left", textDecoration: "underline dotted #999", textUnderlineOffset: 3 }}
                  >
                    {expenseSection(group.key).label.toUpperCase()}
                  </button>
                </td>
                <td style={SHEET_CELL} />
                <td style={SHEET_CELL} />
              </tr>
              {group.lines.map((line, index) => (
                <tr key={line.label}>
                  <td style={{ ...SHEET_TEXT, paddingLeft: 20 }}>{line.label.toUpperCase()}</td>
                  <td style={SHEET_AMOUNT}>{formatAmount(line.cents)}</td>
                  <td style={{ ...SHEET_AMOUNT, color: SHEET_RED, fontWeight: 700 }}>{index === group.lines.length - 1 ? formatAmount(group.cents) : ""}</td>
                </tr>
              ))}
            </Fragment>
          ))}
          {groups.length === 0 ? (
            <EmptyRow columns={3} />
          ) : (
            <tr>
              <td style={{ ...SHEET_TEXT, fontWeight: 700 }}>TOTAL EXPENSES</td>
              <td style={SHEET_CELL} />
              <td style={{ ...SHEET_RULED, fontWeight: 700 }}>{formatAmount(totalCents)}</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function EmptyRow({ columns }: { columns: number }) {
  return (
    <tr>
      <td colSpan={columns} style={{ ...SHEET_CELL, padding: "30px 10px", color: "#666", whiteSpace: "normal" }}>
        No expenses in this month. Use Add expense to enter one.
      </td>
    </tr>
  );
}
