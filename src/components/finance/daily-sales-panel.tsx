"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition, type CSSProperties } from "react";
import { CARD, Chip } from "@/components/costing/records-panel";
import { INPUT } from "@/components/forms/form-kit";
import { quickRanges, sheetDay } from "@/lib/account-periods";
import { rangeProblem } from "@/lib/costing-sheets";
import { saleParticulars } from "@/lib/daily-sales";
import { formatAmount, formatPeso } from "@/lib/quotations";
import { SHEET_HEAD } from "./sheet-style";
import type { DailySalesDay, DateKey } from "@/types";

const COLUMNS = ["Date", "DR No.", "Customer / Car / Plate", "Payment type", "Cash", "A/R", "Day total", "Month to date", "Remarks"];

/**
 * The shop's daily sales sheet: one line per DR, paid beside charged, and
 * under each day its totals and the month so far. Read only: a finished job
 * order or a sale recorded in Finance puts itself here.
 */
export function DailySalesPanel({ days, from, to, today }: { days: DailySalesDay[]; from: DateKey; to: DateKey; today: DateKey }) {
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

  const setDays = (next: { from: string; to: string }) => {
    setTyped(next);
    if (rangeProblem(next.from, next.to)) return;
    startLoading(() => router.replace(`/finance?tab=sales&from=${next.from}&to=${next.to}`, { scroll: false }));
  };

  const count = days.reduce((sum, day) => sum + day.rows.length, 0);
  const total = days.reduce((sum, day) => sum + day.totalCents, 0);

  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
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
        <span role="status" className="ml-auto" style={{ fontSize: "12px", color: problem ? "var(--status-negative)" : "var(--text-muted)" }}>
          {problem ?? (loading ? "Loading…" : `${count} ${count === 1 ? "sale" : "sales"} · ${formatPeso(total)}`)}
        </span>
      </div>

      <div className="overflow-x-auto" style={{ opacity: loading ? 0.6 : 1 }}>
        <table style={TABLE}>
          <thead>
            <tr>
              {COLUMNS.map((column) => (
                <th key={column} scope="col" style={{ ...SHEET_HEAD, fontSize: "11px", whiteSpace: "nowrap", padding: "4px 8px" }}>
                  {column}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map((day) => (
              <Fragment key={day.dateKey}>
                {day.rows.map((row, index) => (
                  <tr key={row.ref}>
                    <td style={CELL}>{index === 0 ? sheetDay(day.dateKey) : ""}</td>
                    <td style={CELL}>
                      <Link href={`/finance?tab=receivables&invoice=${encodeURIComponent(row.ref)}`} style={{ color: "inherit", textDecoration: "none" }} title={`Open ${row.ref}`}>
                        {row.label}
                      </Link>
                    </td>
                    <td style={{ ...CELL, whiteSpace: "normal" }}>{saleParticulars(row)}</td>
                    <td style={CELL}>{row.paymentType.toUpperCase()}</td>
                    <td style={AMOUNT}>{row.paidCents ? formatAmount(row.paidCents) : ""}</td>
                    <td style={AMOUNT}>{row.chargeCents ? formatAmount(row.chargeCents) : ""}</td>
                    <td style={CELL} />
                    <td style={CELL} />
                    <td style={{ ...CELL, whiteSpace: "normal", color: "#e00000", fontSize: "11.5px" }}>{row.remarks.toUpperCase()}</td>
                  </tr>
                ))}
                <tr>
                  <td style={CELL} />
                  <td style={CELL} />
                  <td style={CELL} />
                  <td style={CELL} />
                  <td style={RULED}>{formatAmount(day.paidCents)}</td>
                  <td style={RULED}>{formatAmount(day.chargeCents)}</td>
                  <td style={{ ...RULED, fontWeight: 700 }}>{formatAmount(day.totalCents)}</td>
                  <td style={RULED}>{formatAmount(day.monthCents)}</td>
                  <td style={CELL} />
                </tr>
                <tr aria-hidden>
                  {COLUMNS.map((column) => (
                    <td key={column} style={{ ...CELL, height: 18, padding: 0 }} />
                  ))}
                </tr>
              </Fragment>
            ))}
            {days.length === 0 && (
              <tr>
                <td colSpan={COLUMNS.length} style={{ ...CELL, padding: "30px 10px", color: "#666" }}>
                  No sales in these days.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <span style={{ fontSize: "11px", color: "var(--text-muted)", textWrap: "pretty" }}>
        Every finished job order and sale recorded in Finance, on its day. Cash is what came in that same day, before any fee; the rest is
        A/R. What an A/R customer pays later is a collection, not another sale.
      </span>
    </section>
  );
}

const LABEL: CSSProperties = { fontSize: "11px", color: "var(--text-muted)" };

/** A sheet of paper, the same in either theme. */
const TABLE: CSSProperties = {
  width: "100%",
  minWidth: 1080,
  borderCollapse: "collapse",
  background: "#fff",
  color: "#111",
  fontSize: "12.5px",
  fontVariantNumeric: "tabular-nums",
};

const CELL: CSSProperties = { border: "1px solid #d9d9d9", padding: "4px 8px", textAlign: "center", whiteSpace: "nowrap" };
const AMOUNT: CSSProperties = { ...CELL, textAlign: "right" };
const RULED: CSSProperties = { ...AMOUNT, borderTop: "2px solid #111" };
