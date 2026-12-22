import "server-only";

import { crc32, deflateRawSync } from "node:zlib";

/**
 * A one-sheet Excel workbook: a bold frozen heading row, then rows of text,
 * numbers and dates. Written by hand because it is all a costing export
 * needs, and text stays text: nothing a supplier wrote can run as a formula.
 */
export type XlsxCell = string | number | { date: string } | { money: number } | { qty: number; unit: string } | null;

export interface XlsxColumn {
  header: string;
  /** In characters. */
  width: number;
}

/** How a sheet looks, when it is one the shop already knows from paper or its own spreadsheet. */
export interface XlsxLook {
  /** "black": white on black, every cell centred. "form": a ruled form with centred headings. */
  kind: "black" | "form";
  /** Excel's date format, such as "m/d/yyyy". */
  dateFormat: string;
  landscape: boolean;
  /** Centred lines above the headings. */
  titles?: string[];
  /** Empty ruled rows after the last one, for writing in by hand once printed. */
  blankRows?: number;
  /** A total under the last row, outside the filter so sorting leaves it there. */
  foot?: XlsxCell[];
}

const xml = (text: string) =>
  text
    // Characters XML does not allow would make Excel refuse the whole file.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Excel counts days from 30 Dec 1899. */
function dateSerial(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return Date.UTC(year, month - 1, day) / 86_400_000 + 25_569;
}

/** Excel's built-in "1,650.00". */
const MONEY_FORMAT = 4;

interface CellStyle {
  /** 0 plain, 1 bold, 2 bold white, 3 large bold. */
  font?: number;
  /** A built-in number format, or one of its own. */
  format?: number | string;
  black?: boolean;
  ruled?: boolean;
  align?: "left" | "center" | "right";
}

/** The cell styles a sheet uses, numbered as they are first asked for. */
class Styles {
  private xfs: string[] = [];
  private formats: string[] = [];

  of(style: CellStyle): number {
    let format = typeof style.format === "number" ? style.format : 0;
    if (typeof style.format === "string") {
      if (!this.formats.includes(style.format)) this.formats.push(style.format);
      format = 164 + this.formats.indexOf(style.format);
    }
    const attributes = [
      format ? `numFmtId="${format}" applyNumberFormat="1"` : "",
      style.font ? `fontId="${style.font}" applyFont="1"` : "",
      style.black ? 'fillId="2" applyFill="1"' : "",
      style.ruled ? 'borderId="1" applyBorder="1"' : "",
      style.align ? 'applyAlignment="1"' : "",
    ].filter(Boolean);
    const open = ["<xf", ...attributes].join(" ");
    const entry = style.align ? `${open}><alignment horizontal="${style.align}" vertical="center" wrapText="1"/></xf>` : `${open}/>`;
    const index = this.xfs.indexOf(entry);
    return index === -1 ? this.xfs.push(entry) - 1 : index;
  }

  toXml(): string {
    const formats = this.formats.map((code, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(code)}"/>`).join("");
    const line = ["left", "right", "top", "bottom"].map((side) => `<${side} style="thin"><color rgb="FF000000"/></${side}>`).join("");
    const font = (bold: boolean, size = 11, white = false) =>
      `<font>${bold ? "<b/>" : ""}<sz val="${size}"/>${white ? '<color rgb="FFFFFFFF"/>' : ""}<name val="Calibri"/></font>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${formats ? `<numFmts count="${this.formats.length}">${formats}</numFmts>` : ""}<fonts count="4">${font(false)}${font(true)}${font(true, 11, true)}${font(true, 14)}</fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF000000"/></patternFill></fill></fills><borders count="2"><border/><border>${line}</border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="${this.xfs.length}">${this.xfs.join("")}</cellXfs></styleSheet>`;
  }
}

export function buildXlsx(sheetName: string, columns: XlsxColumn[], rows: XlsxCell[][], look?: XlsxLook): Uint8Array {
  const styles = new Styles();
  // Excel reads style 0 as every cell's own.
  styles.of({});
  const ruled = look?.kind === "form";
  const align = look ? ("center" as const) : undefined;
  const heading = styles.of(look?.kind === "black" ? { font: 2, black: true, align } : { font: 1, ruled, align });
  const date = styles.of({ format: look?.dateFormat ?? "mmm\\ d\\,\\ yyyy", ruled, align });
  const money = styles.of({ format: MONEY_FORMAT, ruled, align: look ? "right" : undefined });
  const body = look ? styles.of({ ruled, align }) : 0;

  const cellXml = (cell: XlsxCell, ref: string, style: number): string => {
    const styled = style ? ` s="${style}"` : "";
    // A ruled form keeps its lines around an empty cell.
    if (cell === null || cell === "") return ruled && styled ? `<c r="${ref}"${styled}/>` : "";
    if (typeof cell === "string") return `<c r="${ref}" t="inlineStr"${styled}><is><t xml:space="preserve">${xml(cell)}</t></is></c>`;
    if (typeof cell === "number") return `<c r="${ref}"${styled}><v>${cell}</v></c>`;
    if ("date" in cell) return `<c r="${ref}" s="${date}"><v>${dateSerial(cell.date)}</v></c>`;
    if ("money" in cell) return `<c r="${ref}" s="${money}"><v>${cell.money / 100}</v></c>`;
    // Still a number to add up: the unit is only how it is shown.
    const format = cell.unit ? `General" ${cell.unit.replace(/["\\]/g, "")}"` : undefined;
    return `<c r="${ref}" s="${styles.of({ format, ruled, align })}"><v>${cell.qty}</v></c>`;
  };
  const rowXml = (cells: XlsxCell[], row: number, style: number, height = "") =>
    `<row r="${row}"${height}>${cells.map((cell, c) => cellXml(cell, `${columnName(c)}${row}`, style)).join("")}</row>`;

  const lastColumn = columnName(columns.length - 1);
  const titles = look?.titles ?? [];
  const headRow = titles.length + 1;
  // As tall as the paper form's rows, unless a long text needs Excel to fit the row to it.
  const height = (cells: XlsxCell[]) =>
    ruled && !cells.some((cell, i) => typeof cell === "string" && cell.length > columns[i].width - 2) ? ' ht="24" customHeight="1"' : "";
  const all = [...rows, ...Array.from({ length: look?.blankRows ?? 0 }, () => columns.map(() => null))];
  const lastRow = headRow + all.length;
  const sheetRows = [
    ...titles.map((title, i) => rowXml([title], i + 1, styles.of({ font: 3, align: "center" }), ' ht="24" customHeight="1"')),
    rowXml(columns.map((column) => column.header), headRow, heading, ruled ? ' ht="48" customHeight="1"' : ""),
    ...all.map((cells, i) => rowXml(cells, headRow + 1 + i, body, height(cells))),
  ];
  if (look?.foot) sheetRows.push(rowXml(look.foot, lastRow + 1, styles.of({ font: 1, align: "center" })));
  const last = `${lastColumn}${lastRow + (look?.foot ? 1 : 0)}`;
  const cols = columns.map((column, i) => `<col min="${i + 1}" max="${i + 1}" width="${column.width}" customWidth="1"/>`);
  // Excel allows 31 characters and none of these in a sheet name.
  const name = xml(sheetName.replace(/[[\]:*?/\\]/g, " ").slice(0, 31));
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const merges = titles.length
    ? `<mergeCells count="${titles.length}">${titles.map((_, i) => `<mergeCell ref="A${i + 1}:${lastColumn}${i + 1}"/>`).join("")}</mergeCells>`
    : "";
  // Printed on A4 as wide as the page, its headings on every sheet. A number written as text, like a PO No., is meant to be.
  const printing = look
    ? `<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${look.landscape ? "landscape" : "portrait"}" fitToWidth="1" fitToHeight="0"/><ignoredErrors><ignoredError sqref="A1:${last}" numberStoredAsText="1"/></ignoredErrors>`
    : "";
  const definedNames = look
    ? `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'${name.replace(/'/g, "''")}'!$${headRow}:$${headRow}</definedName></definedNames>`
    : "";

  return zip({
    "[Content_Types].xml": `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${name}" sheetId="1" r:id="rId1"/></sheets>${definedNames}</workbook>`,
    "xl/_rels/workbook.xml.rels": `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": styles.toXml(),
    "xl/worksheets/sheet1.xml": `${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${look ? '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' : ""}<dimension ref="A1:${last}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="${headRow}" topLeftCell="A${headRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols.join("")}</cols><sheetData>${sheetRows.join("")}</sheetData>${ruled ? "" : `<autoFilter ref="A${headRow}:${lastColumn}${lastRow}"/>`}${merges}${printing}</worksheet>`,
  });
}

/** The files as one zip archive, which is what an .xlsx is. */
export function zip(files: Record<string, string>): Uint8Array {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path, "utf8");
    const data = Buffer.from(text, "utf8");
    const packed = deflateRawSync(data);
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0); // Version needed.
    fields.writeUInt16LE(8, 4); // Deflate.
    fields.writeUInt16LE(0x21, 8); // 1 Jan 1980, the earliest a zip can say.
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(name.length, 22);
    local.push(Buffer.from("PK\u0003\u0004", "latin1"), fields, name, packed);

    const entry = Buffer.alloc(46);
    entry.write("PK\u0001\u0002", 0, "latin1");
    entry.writeUInt16LE(20, 4);
    fields.copy(entry, 6, 0, 26);
    entry.writeUInt32LE(offset, 42);
    central.push(entry, name);
    offset += 4 + fields.length + name.length + packed.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.write("PK\u0005\u0006", 0, "latin1");
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...local, directory, end]));
}
