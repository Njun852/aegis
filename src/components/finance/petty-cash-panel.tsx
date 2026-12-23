"use client";

import { Fragment, type ReactNode } from "react";
import { CARD } from "@/components/costing/records-panel";
import { Button } from "@/components/ui";
import { sheetDay, type CashSheet } from "@/lib/account-periods";
import { formatAmount, formatPeso } from "@/lib/quotations";
import { EntryName, EntryRow } from "./entry-row";
import { PrintButton } from "./print-button";
import { SHEET_AMOUNT, SHEET_CELL, SHEET_HEAD, SHEET_RED, SHEET_RULED, SHEET_TABLE, SHEET_TEXT } from "./sheet-style";
import type { DateKey } from "@/types";

/** The petty cash account and its sheet for the days shown. */
export interface PettyCash {
  accountRef: string;
  accountName: string;
  sheet: CashSheet;
}

/**
 * The shop's petty cash sheet, on screen, in the columns of its spreadsheet:
 * Date, PCV No., Reqst., Amount Expense, Beginning Balance, Running Balance.
 * Each day opens with its date in red and the BALANCE it begins with, then
 * its vouchers, then a ruled line: the day's expenses, the beginning balance
 * plus anything received, and the running balance left. Money that came in,
 * such as a refund or a replenishment, reads in red in the Beginning Balance
 * column. Money out of the account, recorded in Finance, puts itself here, and
 * a row opens its entry beside the sheet to read, edit or delete. The same
 * sheet prints from the Print and PDF buttons.
 */
export function PettyCashPanel({
  petty,
  from,
  to,
  period,
  filter,
  loading,
  onOpen,
}: {
  /** Null while there is no cash account. */
  petty: PettyCash | null;
  from: DateKey;
  to: DateKey;
  /** Those days in words, for the printed sheet. */
  period: string;
  /** The date filter, beside Print. */
  filter: ReactNode;
  loading: boolean;
  onOpen: (ref: string) => void;
}) {
  if (!petty) {
    return (
      <section style={CARD}>
        {filter}
        <span style={{ fontSize: "12.5px", color: "var(--text-muted)" }}>
          Add a cash account named Petty cash in Finance, on the Accounts tab, and its vouchers show here as the petty cash sheet.
        </span>
      </section>
    );
  }

  const { accountRef, accountName, sheet } = petty;
  const vouchers = sheet.days.reduce((sum, day) => sum + day.rows.length, 0);
  const pdf = `/api/finance/accounts/${encodeURIComponent(accountRef)}/sheet?from=${from}&to=${to}`;

  const table = (
    <table style={SHEET_TABLE}>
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
            <th key={column} scope="col" style={SHEET_HEAD}>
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
                <td style={{ ...SHEET_CELL, color: SHEET_RED, fontWeight: 700 }}>{sheetDay(day.dateKey)}</td>
                <td style={SHEET_CELL} />
                <td style={{ ...SHEET_CELL, textAlign: "right", fontWeight: 700 }}>BALANCE</td>
                <td style={SHEET_CELL} />
                <td style={{ ...SHEET_AMOUNT, fontWeight: 700, fontSize: "13.5px" }}>{formatAmount(beginningCents)}</td>
                <td style={SHEET_CELL} />
              </tr>
              {day.rows.map((row, index) => {
                // Money in (a refund, a replenishment) reads in red and adds to the beginning balance.
                const received = row.inCents > 0;
                return (
                  <EntryRow key={`${row.voucher}-${index}`} entryRef={row.entryRef} onOpen={onOpen}>
                    <td style={SHEET_CELL} />
                    <td style={{ ...SHEET_CELL, fontWeight: 700 }}>{row.voucher}</td>
                    <td style={{ ...SHEET_TEXT, ...(received ? { color: SHEET_RED } : {}) }}>
                      <EntryName entryRef={row.entryRef}>{row.particulars.toUpperCase()}</EntryName>
                    </td>
                    <td style={SHEET_AMOUNT}>{row.outCents ? formatAmount(row.outCents) : ""}</td>
                    <td style={{ ...SHEET_AMOUNT, color: SHEET_RED }}>{received ? formatAmount(row.inCents) : ""}</td>
                    <td style={SHEET_CELL} />
                  </EntryRow>
                );
              })}
              {/* The day's expenses, what there was to spend, and what is left. */}
              <tr>
                <td style={SHEET_CELL} />
                <td style={SHEET_CELL} />
                <td style={SHEET_CELL} />
                <td style={SHEET_RULED}>{formatAmount(day.outCents)}</td>
                <td style={SHEET_RULED}>{formatAmount(beginningCents + day.inCents)}</td>
                <td style={{ ...SHEET_RULED, fontWeight: 700 }}>{formatAmount(day.endCents)}</td>
              </tr>
            </Fragment>
          );
        })}
        {sheet.days.length === 0 && (
          <tr>
            <td colSpan={COLUMNS.length} style={{ ...SHEET_CELL, padding: "30px 10px", color: "#666" }}>
              Nothing in or out of this account in these days.
            </td>
          </tr>
        )}
      </tbody>
    </table>
  );

  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 700 }}>Petty cash sheet</h3>
          <span role="status" style={{ fontSize: "12px", color: "var(--text-muted)" }}>
            {loading ? "Loading…" : `${vouchers} ${vouchers === 1 ? "voucher" : "vouchers"} · ${formatPeso(sheet.outCents)} out`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {filter}
          <span className="flex items-center gap-2">
            <PrintButton
              title={`${accountName} sheet`}
              period={period}
              landscape
              disabled={loading || sheet.days.length === 0}
            >
              {table}
            </PrintButton>
            <Button size="sm" variant="secondary" icon="file-text" disabled={loading} onClick={() => window.open(pdf, "_blank", "noopener")}>
              PDF
            </Button>
          </span>
        </div>
      </div>

      <div className="overflow-x-auto" aria-busy={loading} style={{ opacity: loading ? 0.6 : 1 }}>
        {table}
      </div>
    </section>
  );
}

/** As the shop's sheet names them. */
const COLUMNS = ["DATE", "PCV NO.", "REQST.", "AMOUNT EXPENSE", "BEGINNING BALANCE", "RUNNING BALANCE"];
