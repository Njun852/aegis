import Link from "next/link";
import type { CSSProperties } from "react";
import { INVENTORY_COLUMNS, inventoryCells } from "@/lib/costing-sheets";
import type { StockSheetRow } from "@/types";

/** The shop's paper Inventory form on the screen, as it prints. A part opens where it was used when `hrefOf` says where. */
export function InventoryForm({
  rows,
  range,
  empty,
  hrefOf,
}: {
  rows: StockSheetRow[];
  /** "11/01/2026 to 11/30/2026", over the title. */
  range: string;
  empty: string;
  hrefOf?: (row: StockSheetRow) => string;
}) {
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
                    {i === 1 && hrefOf ? (
                      <Link href={hrefOf(row)} title={`Open ${row.documentRef}`} style={{ color: "inherit", textDecoration: "none" }}>
                        {cell}
                      </Link>
                    ) : (
                      cell
                    )}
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

/** A sheet of paper, the same in either theme, since it is what prints. */
const PAPER: CSSProperties = { background: "#fff", color: "#111" };

const TABLE: CSSProperties = { width: "100%", borderCollapse: "collapse", tableLayout: "fixed", fontSize: "12.5px", fontVariantNumeric: "tabular-nums" };

const FORM_CELL: CSSProperties = { border: "1px solid #111", padding: "4px 8px", overflowWrap: "anywhere" };
