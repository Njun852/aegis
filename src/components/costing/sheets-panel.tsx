"use client";

import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { INPUT } from "@/components/forms/form-kit";
import { Button, Icon } from "@/components/ui";
import { quickRanges } from "@/lib/account-periods";
import { USE_FILTERS, USE_LABEL, filterRecords, type UseFilter } from "@/lib/costing";
import {
  INVENTORY_COLUMNS,
  MOVE_FILTERS,
  PURCHASE_COLUMNS,
  SHEET_LAYOUTS,
  filterStockRows,
  inventoryCells,
  purchaseValues,
  rangeHeading,
  rangeProblem,
  spreadsheetDay,
  type MoveFilter,
  type SheetLayout,
} from "@/lib/costing-sheets";
import { formatAmount } from "@/lib/quotations";
import { CARD, Chip } from "./records-panel";
import type { CostingRecord, CostingSheet, DateKey, StockSheetRow } from "@/types";

export interface SheetQuery {
  layout: SheetLayout;
  from: DateKey;
  to: DateKey;
}

/**
 * Costing as either of the sheets the shop already uses: the purchases
 * spreadsheet or the paper Inventory form, over any days, with what is shown
 * exported to Excel or a PDF for printing.
 */
export function SheetsPanel({
  sheet,
  today,
  search,
  use,
  onUse,
  loading,
  onQuery,
}: {
  sheet: CostingSheet;
  /** The Manila day, from the server so both sides agree. */
  today: DateKey;
  search: string;
  use: UseFilter;
  onUse: (use: UseFilter) => void;
  loading: boolean;
  onQuery: (query: SheetQuery) => void;
}) {
  const { layout, from, to } = sheet;
  const [move, setMove] = useState<MoveFilter>("all");
  // The days as typed, which may not make a range yet.
  const [typed, setTyped] = useState({ from, to });
  // What the server last sent, so a quick range or the back button shows in the boxes too.
  const [seen, setSeen] = useState({ from, to });
  if (seen.from !== from || seen.to !== to) {
    setSeen({ from, to });
    setTyped({ from, to });
  }
  const problem = rangeProblem(typed.from, typed.to);

  const stock = useMemo(() => filterStockRows(sheet.stock, { move, search }), [sheet.stock, move, search]);
  const purchases = useMemo(() => filterRecords(sheet.purchases, { use, search }), [sheet.purchases, use, search]);
  const shown = layout === "inventory" ? stock.length : purchases.length;
  const total = layout === "inventory" ? sheet.stock.length : sheet.purchases.length;

  const setDays = (days: { from: string; to: string }) => {
    setTyped(days);
    if (!rangeProblem(days.from, days.to)) onQuery({ layout, ...days });
  };

  const href = (extra: Record<string, string>) => {
    const params = new URLSearchParams({ layout, from, to, ...extra });
    if (layout === "inventory" && move !== "all") params.set("move", move);
    if (layout === "purchases" && use !== "all") params.set("use", use);
    if (search.trim()) params.set("q", search.trim());
    return `/api/costing/sheet?${params}`;
  };
  // The files hold the days last loaded, so they wait while other days are loading or half typed.
  const ready = !loading && !problem;

  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
        <div className="flex flex-col gap-1">
          <span style={LABEL}>Layout</span>
          <div role="group" aria-label="Layout" className="flex items-center" style={TOGGLE}>
            {SHEET_LAYOUTS.map((option) => {
              const on = option.id === layout;
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={on}
                  disabled={loading}
                  onClick={() => !on && onQuery({ layout: option.id, from, to })}
                  style={{
                    ...TOGGLE_BUTTON,
                    fontWeight: on ? 700 : 500,
                    color: on ? "var(--text-accent)" : "var(--text-secondary)",
                    background: on ? "var(--accent-soft)" : "transparent",
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>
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
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {layout === "inventory"
          ? MOVE_FILTERS.map((entry) => <Chip key={entry.id} label={entry.label} active={move === entry.id} onClick={() => setMove(entry.id)} />)
          : USE_FILTERS.map((entry) => (
              <Chip
                key={entry}
                label={entry === "all" ? "All" : entry === "no-dr" ? "No DR yet" : USE_LABEL[entry]}
                active={use === entry}
                onClick={() => onUse(entry)}
              />
            ))}
        <span role="status" style={{ fontSize: "12px", color: problem ? "var(--status-negative)" : "var(--text-muted)", marginLeft: 6 }}>
          {problem ?? (loading ? "Loading…" : `${shown} of ${total} ${total === 1 ? "row" : "rows"}`)}
        </span>
        <span className="ml-auto flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon="eye" disabled={!ready} onClick={() => window.open(href({ format: "pdf" }), "_blank", "noopener")}>
            View PDF
          </Button>
          <Button size="sm" variant="secondary" icon="arrow-down" disabled={!ready} onClick={() => window.location.assign(href({ format: "pdf", download: "1" }))}>
            Download PDF
          </Button>
          <Button size="sm" icon="arrow-down" disabled={!ready} onClick={() => window.location.assign(href({ format: "xlsx" }))}>
            Export to Excel
          </Button>
        </span>
      </div>

      <div style={{ opacity: loading ? 0.6 : 1 }}>
        {layout === "inventory" ? (
          <InventoryTable rows={stock} range={rangeHeading(from, to)} empty={total === 0 ? "No stock moved in these days." : "No rows match."} />
        ) : (
          <PurchasesTable records={purchases} empty={total === 0 ? "Nothing bought in these days." : "No rows match."} />
        )}
      </div>

      <span className="flex items-start gap-1.5" style={{ fontSize: "11px", color: "var(--text-muted)", textWrap: "pretty" }}>
        <Icon name="circle-alert" size={12} style={{ flex: "0 0 auto", marginTop: 2 }} />
        {layout === "inventory"
          ? "Every stock in and out, on the day it was recorded. Charge to is the plate on the job order or booking, or who it was billed to when there is no plate. In-charge is the technician on the job order: who took a part is not recorded, so others are blank to sign."
          : "What was bought: supplier invoices, and parts with a PO No. on the quotation or a cost on the job order, dated when the job order was made. Parts taken from stock or not bought yet are in Records."}
      </span>
    </section>
  );
}

/** The paper form on the screen. */
function InventoryTable({ rows, range, empty }: { rows: StockSheetRow[]; range: string; empty: string }) {
  return (
    <div className="overflow-x-auto">
      <div style={{ ...PAPER, maxWidth: 860, minWidth: 760, margin: "0 auto", padding: "18px 22px 24px" }}>
        <div style={{ textAlign: "center", fontSize: "13px", lineHeight: 1.5, marginBottom: 12 }}>
          {range}
          <div style={{ fontSize: "15px" }}>Inventory</div>
        </div>
        <table style={TABLE}>
          <colgroup>
            {["13%", "31%", "10%", "11%", "17%", "18%"].map((width, i) => (
              <col key={i} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {INVENTORY_COLUMNS.map((header, i) => (
                <th key={header} scope="col" style={{ ...FORM_CELL, height: 58, verticalAlign: "top", fontWeight: 400, textAlign: i < 2 ? "center" : "left" }}>
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.ref}>
                {inventoryCells(row).map((cell, i) => (
                  <td key={i} style={{ ...FORM_CELL, height: 32, textAlign: i === 1 ? "left" : "center" }}>
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={INVENTORY_COLUMNS.length} style={{ ...FORM_CELL, height: 60, textAlign: "center", color: "#666" }}>
                  {empty}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The purchases spreadsheet on the screen. */
function PurchasesTable({ records, empty }: { records: CostingRecord[]; empty: string }) {
  return (
    <div className="overflow-x-auto" style={{ maxHeight: "70vh" }}>
      <table style={{ ...TABLE, ...PAPER, tableLayout: "auto", minWidth: 1180, fontSize: "12px" }}>
        <thead>
          <tr>
            {PURCHASE_COLUMNS.map((header) => (
              <th key={header} scope="col" style={{ position: "sticky", top: 0, background: "#000", color: "#fff", fontWeight: 700, padding: "8px 8px", textAlign: "center", whiteSpace: "nowrap" }}>
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {records.map((record) => {
            const row = purchaseValues(record);
            const amount = (cents: number | null) => (cents === null ? "" : formatAmount(cents));
            return (
              <tr key={record.key}>
                <td style={{ ...GRID_CELL, whiteSpace: "nowrap" }}>{spreadsheetDay(row.date)}</td>
                <td style={{ ...GRID_CELL, whiteSpace: "nowrap" }}>{row.poNumber}</td>
                <td style={GRID_CELL}>{row.supplier}</td>
                <td style={GRID_CELL}>{row.invoiceNo}</td>
                <td style={GRID_CELL}>{row.description}</td>
                <td style={GRID_CELL}>{row.qty}</td>
                <td style={GRID_CELL}>{row.unit}</td>
                <td style={{ ...GRID_CELL, textAlign: "right" }}>{amount(row.unitCostCents)}</td>
                <td style={{ ...GRID_CELL, textAlign: "right" }}>{amount(row.totalCents)}</td>
                <td style={GRID_CELL}>{row.vehicle}</td>
                <td style={GRID_CELL}>{row.chargeTo}</td>
                <td style={GRID_CELL}>{row.drNo}</td>
              </tr>
            );
          })}
          {records.length === 0 && (
            <tr>
              <td colSpan={PURCHASE_COLUMNS.length} style={{ ...GRID_CELL, padding: "26px 10px", color: "#666" }}>
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

const LABEL: CSSProperties = { fontSize: "11px", color: "var(--text-muted)" };

const TOGGLE: CSSProperties = {
  padding: 2,
  gap: 2,
  border: "1px solid var(--border-default)",
  borderRadius: 999,
  background: "var(--surface-card)",
};

const TOGGLE_BUTTON: CSSProperties = {
  height: 26,
  padding: "0 13px",
  border: "none",
  borderRadius: 999,
  cursor: "pointer",
  fontFamily: "var(--font-body)",
  fontSize: "12px",
};

/** A sheet of paper, the same in either theme, since it is what prints. */
const PAPER: CSSProperties = { background: "#fff", color: "#111" };

const TABLE: CSSProperties = { width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: "12.5px", fontVariantNumeric: "tabular-nums" };

const FORM_CELL: CSSProperties = { border: "1px solid #111", padding: "4px 8px", overflowWrap: "anywhere" };

const GRID_CELL: CSSProperties = { border: "1px solid #d9d9d9", padding: "5px 8px", textAlign: "center" };
