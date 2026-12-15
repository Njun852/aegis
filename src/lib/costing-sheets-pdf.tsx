import "server-only";

import { Document, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import {
  INVENTORY_COLUMNS,
  PURCHASE_COLUMNS,
  inventoryCells,
  layOutForm,
  purchaseValues,
  rangeHeading,
  spreadsheetDay,
  type FormGrid,
} from "@/lib/costing-sheets";
import { formatAmount } from "@/lib/quotations";
import type { CostingRecord, DateKey, StockSheetRow } from "@/types";

/**
 * The shop's two sheets for printing: the Inventory sheet as the paper form,
 * ruled to the bottom of the page, and the costing spreadsheet across A4.
 * Built-in fonts, as on the petty cash sheet, so amounts have no peso sign.
 */

const BLACK = "#000";

interface SheetPdfProps {
  from: DateKey;
  to: DateKey;
  businessName: string;
  /** "Nov 30 · 14:05" */
  printedAt: string;
}

// ---- Inventory: the paper form ------------------------------------------------------

/** Column widths in points, in the paper form's proportions. */
const FORM_WIDTHS = [64, 170, 58, 54, 100, 93];
const FORM_PADDING = 5;

const FORM: FormGrid = {
  widths: FORM_WIDTHS.map((width) => width - 2 * FORM_PADDING - 1),
  rowHeight: 26,
  fontSize: 9.5,
  lineHeight: 11.5,
  // A4 less its margins, the title, the headings and the page number.
  pageHeight: 654,
};

const form = StyleSheet.create({
  page: { paddingTop: 30, paddingBottom: 30, paddingHorizontal: 28, fontFamily: "Helvetica", fontSize: 9.5, color: BLACK },
  title: { height: 56, alignItems: "center", justifyContent: "flex-end", paddingBottom: 10 },
  range: { fontSize: 11 },
  name: { fontSize: 13, marginTop: 4 },
  row: { flexDirection: "row", borderLeftWidth: 1, borderColor: BLACK },
  cell: { borderRightWidth: 1, borderBottomWidth: 1, borderColor: BLACK, paddingHorizontal: FORM_PADDING, justifyContent: "center" },
  head: { borderTopWidth: 1, height: 58, justifyContent: "flex-start", paddingTop: 7 },
  headText: { fontSize: 10, lineHeight: 1.2 },
  // One line, exactly as tall as `layOutForm` allowed for it.
  line: { height: FORM.lineHeight, justifyContent: "center" },
  foot: { position: "absolute", bottom: 14, left: 28, right: 28, textAlign: "right", fontSize: 7, color: "#666" },
});

/** Text is wrapped already, so nothing here may break a word again. */
const whole = (word: string) => [word];

function FormRow({ cells, height }: { cells: string[][]; height: number }) {
  return (
    <View style={[form.row, { height }]}>
      {cells.map((lines, i) => (
        <View key={i} style={[form.cell, { width: FORM_WIDTHS[i], alignItems: i === 1 ? "flex-start" : "center" }]}>
          {lines.map((line, number) => (
            <View key={number} style={form.line}>
              <Text hyphenationCallback={whole}>{line}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function InventoryDocument({ rows, from, to, businessName }: SheetPdfProps & { rows: StockSheetRow[] }) {
  const pages = layOutForm(rows.map(inventoryCells), FORM);
  const range = rangeHeading(from, to);
  return (
    <Document title={`Inventory · ${range}`} author={businessName}>
      {pages.map((page, number) => (
        <Page key={number} size="A4" style={form.page} wrap={false}>
          <View style={form.title}>
            <Text style={form.range}>{range}</Text>
            <Text style={form.name}>Inventory</Text>
          </View>
          <View style={form.row}>
            {INVENTORY_COLUMNS.map((header, i) => (
              <View key={header} style={[form.cell, form.head, { width: FORM_WIDTHS[i], alignItems: i === 1 || i === 0 ? "center" : "flex-start" }]}>
                <Text style={form.headText} hyphenationCallback={whole}>
                  {header}
                </Text>
              </View>
            ))}
          </View>
          {page.rows.map((row, i) => (
            <FormRow key={i} cells={row.cells} height={row.height} />
          ))}
          {Array.from({ length: page.blank }, (_, i) => (
            <FormRow key={`blank-${i}`} cells={INVENTORY_COLUMNS.map(() => [])} height={FORM.rowHeight} />
          ))}
          {pages.length > 1 && (
            <Text style={form.foot}>
              Page {number + 1} of {pages.length}
            </Text>
          )}
        </Page>
      ))}
    </Document>
  );
}

// ---- Purchases: the spreadsheet across A4 -----------------------------------------------

const PURCHASE_WIDTHS = [48, 46, 84, 50, 138, 30, 32, 58, 60, 108, 92, 50];
/** The columns of amounts, which line up on the right. */
const AMOUNT_COLUMNS = [7, 8];
const GRID = "#BFBFBF";

const sheet = StyleSheet.create({
  page: { paddingTop: 24, paddingBottom: 32, paddingHorizontal: 23, fontFamily: "Helvetica", fontSize: 7.5, color: BLACK },
  row: { flexDirection: "row", borderLeftWidth: 0.5, borderColor: GRID },
  cell: { borderRightWidth: 0.5, borderBottomWidth: 0.5, borderColor: GRID, paddingHorizontal: 2.5, paddingVertical: 3.5, justifyContent: "center" },
  head: { flexDirection: "row", backgroundColor: BLACK, color: "#FFF", fontFamily: "Helvetica-Bold", fontSize: 7, alignItems: "center", minHeight: 22 },
  headCell: { paddingHorizontal: 2, textAlign: "center" },
  total: { flexDirection: "row", paddingVertical: 5, fontFamily: "Helvetica-Bold", fontSize: 8 },
  none: { padding: 14, textAlign: "center", color: "#666", borderWidth: 0.5, borderColor: GRID },
  foot: { position: "absolute", bottom: 14, left: 23, right: 23, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: "#666" },
});

/** Words wrap whole; only one too long for any column is broken, so it never runs into the next. */
const breakLong = (word: string) => (word.length > 12 ? (word.match(/.{1,8}/g) ?? [word]) : [word]);

function purchaseCells(record: CostingRecord): string[] {
  const row = purchaseValues(record);
  const amount = (cents: number | null) => (cents === null ? "" : formatAmount(cents));
  return [
    spreadsheetDay(row.date),
    row.poNumber,
    row.supplier,
    row.invoiceNo,
    row.description,
    String(row.qty),
    row.unit,
    amount(row.unitCostCents),
    amount(row.totalCents),
    row.vehicle,
    row.chargeTo,
    row.drNo,
  ];
}

function PurchasesDocument({ records, from, to, businessName, printedAt }: SheetPdfProps & { records: CostingRecord[] }) {
  const range = from === to ? spreadsheetDay(from) : `${spreadsheetDay(from)} to ${spreadsheetDay(to)}`;
  return (
    <Document title={`Costing sheet · ${range}`} author={businessName}>
      <Page size="A4" orientation="landscape" style={sheet.page}>
        <View style={sheet.head} fixed>
          {PURCHASE_COLUMNS.map((header, i) => (
            <Text key={header} style={[sheet.headCell, { width: PURCHASE_WIDTHS[i] }]} hyphenationCallback={whole}>
              {header}
            </Text>
          ))}
        </View>
        {records.map((record) => (
          <View key={record.key} style={sheet.row} wrap={false}>
            {purchaseCells(record).map((cell, i) => (
              <View key={i} style={[sheet.cell, { width: PURCHASE_WIDTHS[i] }]}>
                <Text style={{ textAlign: AMOUNT_COLUMNS.includes(i) ? "right" : "center" }} hyphenationCallback={breakLong}>
                  {cell}
                </Text>
              </View>
            ))}
          </View>
        ))}
        {records.length === 0 ? (
          <Text style={sheet.none}>Nothing bought in these days.</Text>
        ) : (
          <View style={sheet.total} wrap={false}>
            <Text style={{ width: PURCHASE_WIDTHS.slice(0, 8).reduce((sum, width) => sum + width, 0) - 6, textAlign: "right" }}>TOTAL</Text>
            <Text style={{ width: PURCHASE_WIDTHS[8] + 3.5, textAlign: "right" }}>
              {formatAmount(records.reduce((sum, record) => sum + (record.totalCents ?? 0), 0))}
            </Text>
          </View>
        )}
        <View style={sheet.foot} fixed>
          <Text>
            {businessName} · Costing sheet · {range} · printed {printedAt}
          </Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

export async function renderInventoryPdf(props: SheetPdfProps & { rows: StockSheetRow[] }): Promise<Buffer> {
  return renderToBuffer(<InventoryDocument {...props} />);
}

export async function renderPurchasesPdf(props: SheetPdfProps & { records: CostingRecord[] }): Promise<Buffer> {
  return renderToBuffer(<PurchasesDocument {...props} />);
}
