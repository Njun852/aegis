"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { CARD } from "@/components/costing/records-panel";
import { Button, SearchInput } from "@/components/ui";
import { filterRecords } from "@/lib/costing";
import { PURCHASE_COLUMNS, purchaseValues, spreadsheetDay } from "@/lib/costing-sheets";
import { formatMoney } from "@/lib/format";
import { formatAmount } from "@/lib/quotations";
import { EntryName, EntryRow } from "./entry-row";
import { PrintButton } from "./print-button";
import { SHEET_AMOUNT, SHEET_CELL, SHEET_HEAD, SHEET_LINK, SHEET_RULED, SHEET_TABLE } from "./sheet-style";
import type { CostingRecord, MonthKey } from "@/types";

/** Where a purchase was entered, which is where it is changed: the job order it was bought for, or its supplier receipt. */
function recordHref(record: CostingRecord): string {
  if (record.jobOrderRef) return `/quotations/jobs/${encodeURIComponent(record.jobOrderRef)}`;
  return `/suppliers/receipts/${encodeURIComponent(record.receiptRef)}`;
}

/**
 * The shop's costing sheet for the days shown, in its own columns. Nobody fills it
 * in here: job orders and purchase orders do. Its total is
 * the statement's Purchases / cost of sales. An expense on it opens beside the
 * sheet; a purchase where it was entered.
 */
export function CostSheet({
  records,
  period,
  month,
  days,
  filter,
  loading,
  costingEnabled,
  onOpen,
}: {
  records: CostingRecord[];
  /** The days shown, in words. */
  period: string;
  month: MonthKey;
  /** The same days, as the PDF and Excel files ask for them. */
  days: { month: string } | { from: string; to: string };
  /** The date filter, above the search and Print. */
  filter: ReactNode;
  loading: boolean;
  costingEnabled: boolean;
  onOpen: (ref: string) => void;
}) {
  const [search, setSearch] = useState("");
  const shown = useMemo(() => filterRecords(records, { use: "all", search }), [records, search]);
  const total = shown.reduce((sum, record) => sum + (record.totalCents ?? 0), 0);
  const file = (format: "pdf" | "xlsx") => {
    const params = new URLSearchParams({ ...days, format });
    if (search.trim()) params.set("q", search.trim());
    return `/api/finance/costing?${params}`;
  };

  const table = (
    <table style={{ ...SHEET_TABLE, tableLayout: "auto", minWidth: 1180 }} aria-label="Costing sheet">
      <thead>
        <tr>
          {PURCHASE_COLUMNS.map((header) => (
            <th key={header} scope="col" style={{ ...SHEET_HEAD, position: "sticky", top: 0 }}>
              {header}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {shown.map((record) => {
          const row = purchaseValues(record);
          const amount = (cents: number | null) => (cents === null ? "" : formatAmount(cents));
          const expense = record.source === "expense";
          return (
            <EntryRow key={record.key} entryRef={expense ? record.key : null} onOpen={onOpen}>
              <td style={SHEET_CELL}>{spreadsheetDay(row.date)}</td>
              <td style={SHEET_CELL}>{row.poNumber}</td>
              <td style={WRAP}>{row.supplier}</td>
              <td style={WRAP}>{row.invoiceNo}</td>
              <td style={WRAP}>
                {expense ? (
                  <EntryName entryRef={record.key}>{row.description}</EntryName>
                ) : (
                  <Link href={recordHref(record)} style={SHEET_LINK}>
                    {row.description}
                  </Link>
                )}
              </td>
              <td style={SHEET_CELL}>{expense ? "" : row.qty}</td>
              <td style={SHEET_CELL}>{row.unit}</td>
              <td style={SHEET_AMOUNT}>{expense ? "" : amount(row.unitCostCents)}</td>
              <td style={SHEET_AMOUNT}>{amount(row.totalCents)}</td>
              <td style={WRAP}>{row.vehicle}</td>
              <td style={WRAP}>{row.chargeTo}</td>
              <td style={WRAP}>{row.drNo}</td>
            </EntryRow>
          );
        })}
        {shown.length === 0 ? (
          <tr>
            <td colSpan={PURCHASE_COLUMNS.length} style={{ ...SHEET_CELL, padding: "30px 10px", color: "#666", whiteSpace: "normal" }}>
              {records.length === 0 ? "Nothing bought in these days. Parts show here when they are picked on a job order or received on a purchase order." : "No rows match."}
            </td>
          </tr>
        ) : (
          <tr>
            <td colSpan={8} style={{ ...SHEET_CELL, textAlign: "right", fontWeight: 700 }}>
              {shown.length === records.length ? "TOTAL COST OF SALES" : "TOTAL OF THE ROWS SHOWN"}
            </td>
            <td style={{ ...SHEET_RULED, fontWeight: 700 }}>{formatAmount(total)}</td>
            <td colSpan={3} style={SHEET_CELL} />
          </tr>
        )}
      </tbody>
    </table>
  );

  return (
    <section style={{ ...CARD, opacity: loading ? 0.6 : 1 }}>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "14px", fontWeight: 700 }}>Costing sheet</h3>
          <span role="status" style={{ fontSize: "12px", color: "var(--text-muted)" }}>
            {loading ? "Loading…" : `${shown.length === records.length ? "" : `${shown.length} of `}${records.length} ${records.length === 1 ? "row" : "rows"} · ${formatMoney(total)}`}
          </span>
        </div>
        <div className="lg:ml-auto">{filter}</div>
        <div className="flex flex-wrap items-center gap-2 lg:ml-auto">
          <SearchInput placeholder="Search part, supplier, plate, DR…" value={search} onChange={setSearch} width={230} />
          <PrintButton
            title={shown.length === records.length ? "Costing sheet" : `Costing sheet, rows matching "${search.trim()}"`}
            period={period}
            landscape
            disabled={loading || shown.length === 0}
          >
            {table}
          </PrintButton>
          <Button size="sm" variant="secondary" icon="eye" disabled={loading} onClick={() => window.open(file("pdf"), "_blank", "noopener")}>
            View PDF
          </Button>
          <Button size="sm" variant="secondary" icon="arrow-down" disabled={loading} onClick={() => window.location.assign(file("xlsx"))}>
            Excel
          </Button>
        </div>
      </div>

      <div className="overflow-auto" style={{ maxHeight: "70vh" }}>
        {table}
      </div>

      {costingEnabled && (
        <div className="flex flex-wrap justify-end gap-3" style={{ fontSize: "11.5px" }}>
          <Link href={`/costing?month=${month}`} style={{ color: "var(--text-accent)" }}>
            Cost and profit by job
          </Link>
          <Link href="/costing?tab=sheets" style={{ color: "var(--text-accent)" }}>
            Inventory sheet
          </Link>
        </div>
      )}
    </section>
  );
}

const WRAP = { ...SHEET_CELL, whiteSpace: "normal" } as const;
