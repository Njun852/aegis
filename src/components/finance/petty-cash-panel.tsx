"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition, type CSSProperties } from "react";
import { CARD, Chip } from "@/components/costing/records-panel";
import { INPUT, SELECT } from "@/components/forms/form-kit";
import { Button } from "@/components/ui";
import { quickRanges, sheetDay, type CashSheet } from "@/lib/account-periods";
import { rangeProblem } from "@/lib/costing-sheets";
import { formatAmount, formatPeso } from "@/lib/quotations";
import type { DateKey, MoneyAccountType } from "@/types";

/**
 * The shop's petty cash sheet, on screen, in the columns of its spreadsheet:
 * Date, PCV No., Reqst., Amount Expense, Beginning Balance, Running Balance.
 * Each day opens with its date in red and the BALANCE it begins with, then
 * its vouchers, then a ruled line: the day's expenses, the beginning balance
 * plus anything received, and the running balance left. Money that came in,
 * such as a refund or a replenishment, reads in red in the Beginning Balance
 * column. Read only: money out of the account, recorded in Finance, puts
 * itself here. The same sheet prints from the PDF button.
 */
export function PettyCashPanel({
  accounts,
  accountRef,
  sheet,
  from,
  to,
  today,
}: {
  accounts: { ref: string; name: string; type: MoneyAccountType }[];
  accountRef: string | null;
  sheet: CashSheet | null;
  from: DateKey;
  to: DateKey;
  today: DateKey;
}) {
  const router = useRouter();
  const [loading, startLoading] = useTransition();
  // The days as typed, which may not make a range yet.
  const [typed, setTyped] = useState({ from, to });
  const [seen, setSeen] = useState({ from, to });
  if (seen.from !== from || seen.to !== to) {
    setSeen({ from, to });
    setTyped({ from, to });
  }
  const problem = rangeProblem(typed.from, typed.to);

  const go = (next: { from: string; to: string; account: string | null }) => {
    const query = new URLSearchParams({ tab: "petty", from: next.from, to: next.to });
    if (next.account) query.set("account", next.account);
    startLoading(() => router.replace(`/finance?${query}`, { scroll: false }));
  };
  const setDays = (next: { from: string; to: string }) => {
    setTyped(next);
    if (rangeProblem(next.from, next.to)) return;
    go({ ...next, account: accountRef });
  };

  if (!accountRef || !sheet) {
    return (
      <section style={CARD}>
        <span style={{ fontSize: "12.5px", color: "var(--text-muted)" }}>
          Add a cash account named Petty cash in Finance, on the Accounts tab, and its vouchers show here as the petty cash sheet.
        </span>
      </section>
    );
  }

  const anyIn = sheet.inCents > 0;
  const vouchers = sheet.days.reduce((sum, day) => sum + day.rows.length, 0);
  const pdf = `/api/finance/accounts/${encodeURIComponent(accountRef)}/sheet?from=${from}&to=${to}`;

  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
        <label className="flex flex-col gap-1" style={LABEL}>
          Account
          <select
            style={{ ...SELECT, width: 190, padding: "5px 30px 5px 9px" }}
            value={accountRef}
            onChange={(event) => go({ from, to, account: event.target.value })}
          >
            {accounts.map((entry) => (
              <option key={entry.ref} value={entry.ref}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1" style={LABEL}>
          From
          <input style={{ ...INPUT, width: 145, padding: "5px 9px" }} type="date" value={typed.from} max={typed.to || today} onChange={(event) => setDays({ ...typed, from: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1" style={LABEL}>
          To
          <input style={{ ...INPUT, width: 145, padding: "5px 9px" }} type="date" value={typed.to} min={typed.from} max={today} onChange={(event) => setDays({ ...typed, to: event.target.value })} />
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
        <span className="ml-auto flex flex-wrap items-center gap-3">
          <span role="status" style={{ fontSize: "12px", color: problem ? "var(--status-negative)" : "var(--text-muted)" }}>
            {problem ?? (loading ? "Loading…" : `${vouchers} ${vouchers === 1 ? "voucher" : "vouchers"} · ${formatPeso(sheet.outCents)} out`)}
          </span>
          <Button size="sm" variant="secondary" icon="file-text" disabled={loading} onClick={() => window.open(pdf, "_blank", "noopener")}>
            PDF
          </Button>
        </span>
      </div>

      <div className="overflow-x-auto" style={{ opacity: loading ? 0.6 : 1 }}>
        <table style={TABLE}>
          <colgroup>
            <col style={{ width: 96 }} />
            <col style={{ width: 150 }} />
            <col />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
            <col style={{ width: 120 }} />
          </colgroup>
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th key={column} scope="col" style={HEAD}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sheet.days.map((day) => {
              // What the account held going into the day, then what came in on it.
              const beginningCents = day.endCents - day.inCents + day.outCents;
              return (
                <Fragment key={day.dateKey}>
                  <tr>
                    <td style={{ ...CELL, color: RED, fontWeight: 700 }}>{sheetDay(day.dateKey)}</td>
                    <td style={CELL} />
                    <td style={{ ...CELL, textAlign: "right", fontWeight: 700 }}>BALANCE</td>
                    <td style={CELL} />
                    <td style={{ ...AMOUNT, fontWeight: 700, fontSize: "13.5px" }}>{formatAmount(beginningCents)}</td>
                    <td style={CELL} />
                  </tr>
                  {day.rows.map((row, index) => {
                    // Money in (a refund, a replenishment) reads in red and adds to the beginning balance.
                    const received = row.inCents > 0;
                    return (
                      <tr key={`${row.voucher}-${index}`}>
                        <td style={CELL} />
                        <td style={{ ...CELL, fontWeight: 700 }}>{row.voucher}</td>
                        <td style={{ ...CELL, textAlign: "left", whiteSpace: "normal", ...(received ? { color: RED } : {}) }}>
                          {row.particulars.toUpperCase()}
                        </td>
                        <td style={AMOUNT}>{row.outCents ? formatAmount(row.outCents) : ""}</td>
                        <td style={{ ...AMOUNT, color: RED }}>{received ? formatAmount(row.inCents) : ""}</td>
                        <td style={CELL} />
                      </tr>
                    );
                  })}
                  {/* The day's expenses, what there was to spend, and what is left. */}
                  <tr>
                    <td style={CELL} />
                    <td style={CELL} />
                    <td style={CELL} />
                    <td style={RULED}>{formatAmount(day.outCents)}</td>
                    <td style={RULED}>{formatAmount(beginningCents + day.inCents)}</td>
                    <td style={{ ...RULED, fontWeight: 700 }}>{formatAmount(day.endCents)}</td>
                  </tr>
                  <Spacer columns={COLUMNS.length} />
                </Fragment>
              );
            })}
            {sheet.days.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} style={{ ...CELL, padding: "30px 10px", color: "#666" }}>
                  Nothing in or out of this account in these days.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <span style={{ fontSize: "11px", color: "var(--text-muted)", textWrap: "pretty" }}>
        Every expense paid out of this account in Finance, on its day, with its PCV No. Balance is what the account holds after the day:{" "}
        {formatPeso(sheet.startCents)} going in{anyIn ? `, ${formatPeso(sheet.inCents)} received` : ""}, {formatPeso(sheet.outCents)} out,{" "}
        {formatPeso(sheet.endCents)} left.
      </span>
    </section>
  );
}

function Spacer({ columns }: { columns: number }) {
  return (
    <tr aria-hidden>
      {Array.from({ length: columns }, (_, index) => (
        <td key={index} style={{ ...CELL, height: 18, padding: 0 }} />
      ))}
    </tr>
  );
}

const RED = "#C00000";

/** As the shop's sheet names them. */
const COLUMNS = ["DATE", "PCV NO.", "REQST.", "AMOUNT EXPENSE", "BEGINNING BALANCE", "RUNNING BALANCE"];

const LABEL: CSSProperties = { fontSize: "11px", color: "var(--text-muted)" };

/** A sheet of paper, the same in either theme. */
const TABLE: CSSProperties = {
  width: "100%",
  minWidth: 820,
  borderCollapse: "collapse",
  background: "#fff",
  color: "#111",
  fontSize: "12.5px",
  fontVariantNumeric: "tabular-nums",
};

const CELL: CSSProperties = { border: "1px solid #d9d9d9", padding: "4px 8px", textAlign: "center", whiteSpace: "nowrap" };
const HEAD: CSSProperties = {
  ...CELL,
  background: "#f3f3f3",
  fontSize: "12px",
  fontWeight: 700,
  color: "#111",
  whiteSpace: "normal",
  lineHeight: "15px",
  padding: "6px 8px",
};
/** Amounts sit in the middle of their column, as on the sheet. */
const AMOUNT: CSSProperties = { ...CELL, fontSize: "13px" };
const RULED: CSSProperties = { ...AMOUNT, borderTop: "2px solid #111" };
