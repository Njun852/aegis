import "server-only";

import { INVENTORY_COLUMNS, PURCHASE_COLUMNS, purchaseValues, rangeHeading, stockMark } from "@/lib/costing-sheets";
import { buildXlsx, type XlsxCell } from "@/lib/xlsx";
import type { CostingRecord, DateKey, StockSheetRow } from "@/types";

/**
 * The shop's two sheets as Excel files, with real dates and numbers to sort,
 * filter and add up. The columns and what they hold are `costing-sheets.ts`.
 */

const INVENTORY_WIDTHS = [12, 38, 12, 12, 22, 22];
const PURCHASE_WIDTHS = [12, 12, 26, 12, 40, 8, 8, 14, 14, 30, 26, 14];

/** Rows on a printed page of the Inventory sheet, filled or blank. */
const FORM_ROWS = 33;

/** Printed, the last page is ruled to the bottom, as the paper form is. */
function blankRows(filled: number): number {
  return filled === 0 ? FORM_ROWS : (FORM_ROWS - (filled % FORM_ROWS)) % FORM_ROWS;
}

export function inventoryXlsx(rows: StockSheetRow[], from: DateKey, to: DateKey): Uint8Array {
  const body = rows.map((row): XlsxCell[] => [
    { date: row.date },
    row.part,
    { qty: row.qty, unit: row.unit },
    stockMark(row.kind),
    row.chargeTo,
    row.inCharge,
  ]);
  return buildXlsx(
    "Inventory",
    INVENTORY_COLUMNS.map((header, i) => ({ header, width: INVENTORY_WIDTHS[i] })),
    body,
    { kind: "form", dateFormat: "mm/dd/yyyy", landscape: false, titles: [rangeHeading(from, to), "Inventory"], blankRows: blankRows(rows.length) },
  );
}

export function purchasesXlsx(records: CostingRecord[]): Uint8Array {
  const money = (cents: number | null): XlsxCell => (cents === null ? null : { money: cents });
  const body = records.map((record): XlsxCell[] => {
    const row = purchaseValues(record);
    return [
      { date: row.date },
      row.poNumber,
      row.supplier,
      row.invoiceNo,
      row.description,
      row.qty,
      row.unit,
      money(row.unitCostCents),
      money(row.totalCents),
      row.vehicle,
      row.chargeTo,
      row.drNo,
    ];
  });
  const total = records.reduce((sum, record) => sum + (record.totalCents ?? 0), 0);
  return buildXlsx(
    "Costing",
    PURCHASE_COLUMNS.map((header, i) => ({ header, width: PURCHASE_WIDTHS[i] })),
    body,
    {
      kind: "black",
      dateFormat: "m/d/yyyy",
      landscape: true,
      foot: records.length > 0 ? [null, null, null, null, null, null, null, "TOTAL", money(total), null, null, null] : undefined,
    },
  );
}
