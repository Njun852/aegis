import { vehicleLabel } from "@/lib/costing";
import { isDateKey, manilaDateKey } from "@/lib/quotations";
import type { CostingRecord, DateKey, JobPartUse, StockMoveKind, StockSheetRow } from "@/types";

/**
 * The shop's own two sheets: the paper "Inventory" form (parts in and out,
 * whose car, who), on Costing, and the costing spreadsheet of what was
 * bought, on Finance as its cost of sales. The screen, the Excel file and the PDF all read their columns and rows from
 * here, so they cannot disagree. Pure, so `scripts/costing-check.ts` proves it.
 */

// ---- The range of days --------------------------------------------------------------

/** A year of days at most, so one request cannot ask for every day ever. */
export const MAX_SHEET_DAYS = 366;

/** Why a range of days cannot be shown, or null when it can. */
export function rangeProblem(from: string, to: string): string | null {
  if (!isDateKey(from) || !isDateKey(to) || from > to) return "Choose a start date on or before the end date.";
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_SHEET_DAYS) return `Choose up to ${MAX_SHEET_DAYS} days at a time.`;
  return null;
}

/** "11/12/2026", as the paper sheet dates itself. */
export function paperDay(dateKey: DateKey): string {
  const [year, month, day] = dateKey.split("-");
  return `${month}/${day}/${year}`;
}

/** "7/3/2026", as the spreadsheet does. */
export function spreadsheetDay(dateKey: DateKey): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return `${month}/${day}/${year}`;
}

/** The days over the Inventory title: "11/12/2026", "11/11/2026 & 11/12/2026", "11/01/2026 to 11/30/2026". */
export function rangeHeading(from: DateKey, to: DateKey): string {
  if (from === to) return paperDay(from);
  const nextDay = Date.parse(to) - Date.parse(from) === 86_400_000;
  return `${paperDay(from)} ${nextDay ? "&" : "to"} ${paperDay(to)}`;
}

/** "AutoBlitz inventory sheet 2026-11-01 to 2026-11-30.pdf" */
export function sheetFilename(businessName: string, sheet: "inventory" | "costing", from: DateKey, to: DateKey, extension: string): string {
  const name = businessName.replace(/[^A-Za-z0-9 ]+/g, "").trim() || "AEGIS";
  return `${name} ${sheet} sheet ${from === to ? from : `${from} to ${to}`}.${extension}`;
}

// ---- The Inventory sheet --------------------------------------------------------------

export const INVENTORY_COLUMNS = ["DATE", "PARTS", "QTY", "STOCK IN/ STOCK OUT", "CHARGE TO", "SIGNATURE/ IN-CHARGE"];

export type MoveFilter = "all" | StockMoveKind;

export const MOVE_FILTERS: { id: MoveFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "out", label: "Stock out" },
  { id: "in", label: "Stock in" },
];

export function stockMark(kind: StockMoveKind): string {
  return kind === "out" ? "S/O" : "S/I";
}

/** "4 pcs". */
export function stockQty(row: Pick<StockSheetRow, "qty" | "unit">): string {
  return row.unit ? `${row.qty} ${row.unit}` : String(row.qty);
}

/** A row as the paper form writes it, column by column. */
export function inventoryCells(row: StockSheetRow): string[] {
  return [paperDay(row.date), row.part, stockQty(row), stockMark(row.kind), row.chargeTo, row.inCharge];
}

const plain = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");

export function filterStockRows(rows: StockSheetRow[], options: { move: MoveFilter; search: string }): StockSheetRow[] {
  const term = options.search.trim().toLowerCase();
  const key = plain(term);
  return rows.filter((row) => {
    if (options.move !== "all" && row.kind !== options.move) return false;
    if (!term) return true;
    return (
      // A plate however it is spaced.
      (key !== "" && plain(row.chargeTo).includes(key)) ||
      [row.part, row.inCharge, row.documentRef, stockMark(row.kind)].some((value) => value.toLowerCase().includes(term))
    );
  });
}

/**
 * The parts used on jobs over a range of days, oldest first as the form is
 * filled, and how many more were put back in stock when their job was
 * cancelled: those were not used, so they are not on it.
 */
export function jobUsesShown(uses: JobPartUse[], options: { from: DateKey; to: DateKey; search: string }): { shown: JobPartUse[]; returned: number } {
  const term = options.search.trim().toLowerCase();
  const key = plain(term);
  const found = uses.filter((use) => {
    const day = manilaDateKey(new Date(use.occurredAt));
    if (day < options.from || day > options.to) return false;
    return (
      !term ||
      (key !== "" && plain(use.plate).includes(key)) ||
      [use.description, use.sku, use.customer, use.makeModel, use.jobOrderRef, use.moveRef, use.technician].some((value) => value.toLowerCase().includes(term))
    );
  });
  const shown = found.filter((use) => !use.returned).sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  return { shown, returned: found.length - shown.length };
}

/** A part used on a job as the form writes it: charged to the plate, or the customer when no car is on record. */
export function jobUseRow(use: JobPartUse): StockSheetRow {
  return {
    ref: use.moveRef,
    kind: "out",
    date: manilaDateKey(new Date(use.occurredAt)),
    part: use.description,
    qty: use.quantity,
    unit: use.unit,
    chargeTo: use.plate.trim() || use.customer.trim(),
    inCharge: use.technician.trim(),
    documentRef: use.jobOrderRef,
  };
}

// ---- The purchases spreadsheet -----------------------------------------------------------

export const PURCHASE_COLUMNS = [
  "DATE",
  "PO NO.",
  "SUPPLIER'S NAME",
  "INV. NO",
  "PRODUCT DESCRIPTION",
  "QTY.",
  "UNIT",
  "PRICE/COST",
  "TOTAL",
  "VEHICLE",
  "CHARGE TO",
  "DR #",
];

/**
 * Only what was bought: a supplier's invoice, the PO written on a quotation,
 * a cost typed on a job order, a part ticked on one, or a part used on a
 * finished one. A part taken from stock was bought when it was stocked (Finance
 * counts it as used), and one only quoted is not bought yet.
 */
export function isPurchase(record: Pick<CostingRecord, "source">): boolean {
  return ["invoice", "quotation", "typed", "checked", "used"].includes(record.source);
}

/** A row as the spreadsheet writes it, column by column, before amounts and dates are formatted. */
export function purchaseValues(record: CostingRecord) {
  return {
    date: record.date,
    poNumber: record.poNumber,
    supplier: record.supplierName,
    invoiceNo: record.receiptNo,
    description: record.description,
    qty: record.qty,
    unit: record.unit,
    unitCostCents: record.unitCostCents,
    totalCents: record.totalCents,
    vehicle: vehicleLabel(record),
    chargeTo: record.chargeTo,
    drNo: record.drNos.join(", "),
  };
}

// ---- Laying the paper form out -------------------------------------------------------------

/** One printed page of the form: its rows, then blank ruled ones down to the bottom. */
export interface FormPage {
  /** Each cell as its wrapped lines. */
  rows: { cells: string[][]; height: number }[];
  blank: number;
}

export interface FormGrid {
  /** Text width of each column, in points. */
  widths: number[];
  /** A one-line row, as tall as the paper form's. */
  rowHeight: number;
  fontSize: number;
  lineHeight: number;
  /** Space for rows on each page. */
  pageHeight: number;
}

/** A character's width in Helvetica, rounded up: too wide an estimate costs a little paper, too narrow one costs text. */
function charWidth(char: string): number {
  if (char === " ") return 0.28;
  if (".,:;|!()[]/-ijlftr".includes(char)) return 0.34;
  if ("mwMW@%".includes(char)) return 0.95;
  if (char >= "0" && char <= "9") return 0.56;
  return char >= "A" && char <= "Z" ? 0.74 : 0.57;
}

function textWidth(text: string, fontSize: number): number {
  return [...text].reduce((sum, char) => sum + charWidth(char), 0) * fontSize;
}

/** Lines of a text wrapped at words; a word too long for the column is broken. */
export function wrapText(text: string, width: number, fontSize: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && textWidth(`${line} ${word}`, fontSize) <= width) {
      line = `${line} ${word}`;
      continue;
    }
    if (line) lines.push(line);
    let rest = word;
    while (textWidth(rest, fontSize) > width && rest.length > 1) {
      let fit = 1;
      while (textWidth(rest.slice(0, fit + 1), fontSize) <= width) fit += 1;
      lines.push(rest.slice(0, fit));
      rest = rest.slice(fit);
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines.length > 0 ? lines : [""];
}

/** The rows over as many pages as they need, each ruled to the bottom like the pad of paper. Always one page at least. */
export function layOutForm(rows: string[][], grid: FormGrid): FormPage[] {
  const pages: FormPage[] = [];
  let page: FormPage = { rows: [], blank: 0 };
  let used = 0;
  const close = () => {
    page.blank = Math.max(0, Math.floor((grid.pageHeight - used) / grid.rowHeight));
    pages.push(page);
    page = { rows: [], blank: 0 };
    used = 0;
  };
  for (const cells of rows) {
    const wrapped = cells.map((cell, index) => wrapText(cell, grid.widths[index], grid.fontSize));
    const lines = Math.max(...wrapped.map((entry) => entry.length));
    const height = Math.max(grid.rowHeight, lines * grid.lineHeight + 6);
    if (page.rows.length > 0 && used + height > grid.pageHeight) close();
    page.rows.push({ cells: wrapped, height });
    used += height;
  }
  close();
  return pages;
}
