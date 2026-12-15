"use client";

import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { INPUT } from "@/components/forms/form-kit";
import { Button, Icon } from "@/components/ui";
import { quickRanges } from "@/lib/account-periods";
import {
  INVENTORY_COLUMNS,
  MOVE_FILTERS,
  filterStockRows,
  inventoryCells,
  rangeHeading,
  rangeProblem,
  type MoveFilter,
} from "@/lib/costing-sheets";
import { CARD, Chip } from "./records-panel";
import type { DateKey, InventorySheet, StockSheetRow } from "@/types";

export interface SheetQuery {
  from: DateKey;
  to: DateKey;
}

/**
 * The shop's paper Inventory form over any days, with what is shown exported
 * to Excel or a PDF for printing. The costing sheet is in Finance, under
 * Expenses.
 */
export function SheetsPanel({
  sheet,
  today,
  search,
  loading,
  onQuery,
}: {
  sheet: InventorySheet;
  /** The Manila day, from the server so both sides agree. */
  today: DateKey;
  search: string;
  loading: boolean;
  onQuery: (query: SheetQuery) => void;
}) {
  const { from, to } = sheet;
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
  const total = sheet.stock.length;

  const setDays = (days: { from: string; to: string }) => {
    setTyped(days);
    if (!rangeProblem(days.from, days.to)) onQuery(days);
  };

  const href = (extra: Record<string, string>) => {
    const params = new URLSearchParams({ from, to, ...extra });
    if (move !== "all") params.set("move", move);
    if (search.trim()) params.set("q", search.trim());
    return `/api/costing/sheet?${params}`;
  };
  // The files hold the days last loaded, so they wait while other days are loading or half typed.
  const ready = !loading && !problem;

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
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {MOVE_FILTERS.map((entry) => (
          <Chip key={entry.id} label={entry.label} active={move === entry.id} onClick={() => setMove(entry.id)} />
        ))}
        <span role="status" style={{ fontSize: "12px", color: problem ? "var(--status-negative)" : "var(--text-muted)", marginLeft: 6 }}>
          {problem ?? (loading ? "Loading…" : `${stock.length} of ${total} ${total === 1 ? "row" : "rows"}`)}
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
        <InventoryTable rows={stock} range={rangeHeading(from, to)} empty={total === 0 ? "No stock moved in these days." : "No rows match."} />
      </div>

      <span className="flex items-start gap-1.5" style={{ fontSize: "11px", color: "var(--text-muted)", textWrap: "pretty" }}>
        <Icon name="circle-alert" size={12} style={{ flex: "0 0 auto", marginTop: 2 }} />
        Every stock in and out, on the day it was recorded. Charge to is the plate on the job order or booking, or who it was billed to when
        there is no plate. In-charge is the technician on the job order: who took a part is not recorded, so others are blank to sign.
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

const LABEL: CSSProperties = { fontSize: "11px", color: "var(--text-muted)" };

/** A sheet of paper, the same in either theme, since it is what prints. */
const PAPER: CSSProperties = { background: "#fff", color: "#111" };

const TABLE: CSSProperties = { width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: "12.5px", fontVariantNumeric: "tabular-nums" };

const FORM_CELL: CSSProperties = { border: "1px solid #111", padding: "4px 8px", overflowWrap: "anywhere" };
