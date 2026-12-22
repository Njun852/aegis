import "server-only";

import { inflateRawSync } from "node:zlib";
import { MAX_FILE_BYTES, MAX_FILE_ROWS, type FileRow, type FileTable } from "@/lib/recipient-file";

/**
 * Opens a file of people to text: an Excel workbook (.xlsx), a Word document
 * (.docx), a .csv or a plain .txt. Read here on the server, by hand like
 * `xlsx.ts` writes one: nothing in the file is sent to any outside service,
 * formulas are not run (Excel's own last answer is used), and macros, links
 * and pictures are never touched.
 *
 * A PDF is not taken: nothing in AEGIS reads one without sending it to the AI.
 */

/** A file that cannot be used, with what to do about it. */
export class FileReadError extends Error {}

const DAMAGED = "That file is damaged and could not be opened. Save it again and retry.";

/** The most one part of a zip may unpack to, so a small file cannot fill the server's memory. */
const MAX_UNPACKED = 60 * 1024 * 1024;

export function readRecipientFile(fileName: string, bytes: Uint8Array): FileTable[] {
  if (bytes.length === 0) throw new FileReadError("That file is empty.");
  if (bytes.length > MAX_FILE_BYTES) throw new FileReadError("That file is over 5 MB. Keep only the sheet with the names and numbers.");
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Judged by what is inside, not the name: an .xls renamed to .xlsx still says so.
  if (data.length >= 4 && data.readUInt32BE(0) === 0xd0cf11e0) {
    throw new FileReadError("That is an older Excel or Word file, or one with a password. Open it, choose Save As, and save it as .xlsx or .docx without a password.");
  }
  if (data.toString("latin1", 0, 4) === "%PDF") {
    throw new FileReadError("PDFs cannot be read here. Use the Excel, Word, CSV or text version of the list.");
  }
  if (data.toString("latin1", 0, 2) === "PK") {
    const files = unzip(data);
    if (files.has("xl/workbook.xml")) return workbookTables(files);
    if (files.has("word/document.xml")) return documentTables(files.text("word/document.xml"));
    throw new FileReadError("That is not an Excel (.xlsx) or Word (.docx) file.");
  }

  // Neither a workbook nor a document inside, whatever it is called.
  if (/\.(xlsx?|docx?)$/i.test(fileName)) throw new FileReadError(DAMAGED);

  const text = decodeText(data);
  if (text.includes("\u0000") || !/\.(csv|tsv|txt)$/i.test(fileName)) throw new FileReadError("That kind of file cannot be read. Use .xlsx, .docx, .csv or .txt.");
  if (/\.(csv|tsv)$/i.test(fileName) || text.includes("\t")) return [{ name: fileName, rows: parseDelimited(text), hiddenRows: 0 }];
  return [{ name: fileName, rows: textRows(text.split(/\r\n?|\n/)), hiddenRows: 0 }];
}

// ---- Zip and XML ------------------------------------------------------------

interface ZipFiles {
  has(path: string): boolean;
  text(path: string): string;
}

function unzip(data: Buffer): ZipFiles {
  const broken = () => new FileReadError(DAMAGED);
  // The directory's own record sits in the last 64 KB, after an optional comment.
  const end = data.lastIndexOf(Buffer.from("PK\u0005\u0006", "latin1"));
  if (end === -1 || end + 22 > data.length) throw broken();

  const entries = new Map<string, { method: number; packed: Buffer }>();
  try {
    const count = data.readUInt16LE(end + 10);
    let at = data.readUInt32LE(end + 16);
    for (let i = 0; i < count; i += 1) {
      if (data.readUInt32LE(at) !== 0x02014b50) throw broken();
      const size = data.readUInt32LE(at + 20);
      const nameLength = data.readUInt16LE(at + 28);
      const local = data.readUInt32LE(at + 42);
      const path = data.toString("utf8", at + 46, at + 46 + nameLength);
      const start = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      entries.set(path, { method: data.readUInt16LE(at + 10), packed: data.subarray(start, start + size) });
      at += 46 + nameLength + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    }
  } catch {
    throw broken();
  }

  return {
    has: (path) => entries.has(path),
    text(path) {
      const entry = entries.get(path);
      if (!entry) return "";
      if (entry.method === 0) return entry.packed.toString("utf8");
      try {
        return inflateRawSync(entry.packed, { maxOutputLength: MAX_UNPACKED }).toString("utf8");
      } catch (error) {
        if ((error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE") {
          throw new FileReadError("That file holds too much to read. Keep only the sheet with the names and numbers.");
        }
        throw broken();
      }
    },
  };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function unescapeXml(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (whole, hex?: string, decimal?: string, name?: string) => {
    if (name) return ENTITIES[name] ?? whole;
    const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
}

type Attributes = (name: string) => string | undefined;

/**
 * Walks XML once, front to back, calling out each tag and the text between.
 * Prefixes ("w:", "x:") are dropped. A self-closed tag opens and closes.
 */
function walkXml(
  xml: string,
  on: { open?: (tag: string, attribute: Attributes) => void; close?: (tag: string) => void; text?: (text: string) => void },
): void {
  let at = 0;
  while (at < xml.length) {
    const start = xml.indexOf("<", at);
    if (start === -1) break;
    if (start > at) on.text?.(unescapeXml(xml.slice(at, start)));
    const end = xml.indexOf(">", start);
    if (end === -1) break;
    at = end + 1;
    const inside = xml.slice(start + 1, end);
    if (inside[0] === "?" || inside[0] === "!") continue;
    const closing = inside[0] === "/";
    const tag = (/^\/?([^\s/]+)/.exec(inside)?.[1] ?? "").replace(/^.*:/, "");
    if (closing) {
      on.close?.(tag);
      continue;
    }
    on.open?.(tag, (name) => {
      const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(inside);
      return match ? unescapeXml(match[1] ?? match[2] ?? "") : undefined;
    });
    if (inside.endsWith("/")) on.close?.(tag);
  }
}

// ---- Excel ------------------------------------------------------------------

function workbookTables(files: ZipFiles): FileTable[] {
  const targets = new Map<string, string>();
  walkXml(files.text("xl/_rels/workbook.xml.rels"), {
    open(tag, attribute) {
      const id = attribute("Id");
      const target = attribute("Target");
      if (tag === "Relationship" && id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`);
    },
  });

  const shared = sharedStrings(files.text("xl/sharedStrings.xml"));
  const tables: FileTable[] = [];
  walkXml(files.text("xl/workbook.xml"), {
    open(tag, attribute) {
      if (tag !== "sheet") return;
      // A hidden sheet is one its owner put away.
      if ((attribute("state") ?? "visible") !== "visible") return;
      const path = targets.get(attribute("r:id") ?? "");
      if (path && files.has(path)) tables.push(sheetTable(attribute("name") ?? "Sheet", files.text(path), shared));
    },
  });
  if (tables.length === 0) throw new FileReadError("There is no sheet to read in that workbook.");
  return tables;
}

function sharedStrings(xml: string): string[] {
  const strings: string[] = [];
  let current = "";
  let reading = false;
  let phonetic = 0;
  walkXml(xml, {
    open(tag) {
      if (tag === "si") current = "";
      else if (tag === "rPh") phonetic += 1;
      else if (tag === "t") reading = phonetic === 0;
    },
    close(tag) {
      if (tag === "si") strings.push(current);
      else if (tag === "rPh") phonetic -= 1;
      else if (tag === "t") reading = false;
    },
    text(text) {
      if (reading) current += text;
    },
  });
  return strings;
}

/** "AB12" → 27. */
function columnIndex(ref: string): number {
  let index = 0;
  for (const char of ref) {
    if (char < "A" || char > "Z") break;
    index = index * 26 + char.charCodeAt(0) - 64;
  }
  return index - 1;
}

/** Columns read; a list of people never needs more, and a stray cell far right must not widen every row. */
const MAX_COLUMNS = 60;

function sheetTable(name: string, xml: string, shared: string[]): FileTable {
  const rows: FileRow[] = [];
  let hiddenRows = 0;
  let row: FileRow | null = null;
  let hidden = false;
  let rowNumber = 0;
  let column = -1;
  let type = "n";
  let value = "";
  let reading = false;

  walkXml(xml, {
    open(tag, attribute) {
      if (tag === "row") {
        rowNumber = Number(attribute("r")) || rowNumber + 1;
        hidden = attribute("hidden") === "1" || attribute("hidden") === "true";
        row = { row: rowNumber, cells: [] };
        column = -1;
      } else if (tag === "c") {
        const ref = attribute("r");
        column = ref ? columnIndex(ref) : column + 1;
        type = attribute("t") ?? "n";
        value = "";
      } else if (tag === "v" || tag === "t") reading = true;
    },
    close(tag) {
      if (tag === "v" || tag === "t") reading = false;
      else if (tag === "c" && row && column >= 0 && column < MAX_COLUMNS) {
        const text = type === "s" ? (shared[Number(value)] ?? "") : type === "n" ? plainNumber(value) : type === "e" ? "" : value;
        if (text.trim()) {
          while (row.cells.length < column) row.cells.push("");
          row.cells[column] = text;
        }
      } else if (tag === "row" && row) {
        if (row.cells.length > 0) {
          if (hidden) hiddenRows += 1;
          else rows.push(row);
        }
        row = null;
      }
    },
    text(text) {
      if (reading) value += text;
    },
  });
  return { name, rows, hiddenRows };
}

/** Excel may store 9171234567 as 9.171234567E9; written out in full it is the number again. */
function plainNumber(value: string): string {
  const number = Number(value);
  return value.trim() && Number.isSafeInteger(number) ? String(number) : value;
}

// ---- Word -------------------------------------------------------------------

/** Each table in the document, then any lines outside a table that hold a number. */
function documentTables(xml: string): FileTable[] {
  const tables: FileTable[] = [];
  const lines: string[] = [];
  /** How deep in tables: one inside another is read as text of the cell it sits in. */
  let depth = 0;
  let rows: FileRow[] = [];
  let cells: string[] = [];
  let text = "";
  let reading = false;

  walkXml(xml, {
    open(tag) {
      if (tag === "tbl") {
        depth += 1;
        if (depth === 1) rows = [];
      } else if (tag === "tr" && depth === 1) cells = [];
      else if (tag === "tc" && depth === 1) text = "";
      else if (tag === "t") reading = true;
      else if (tag === "tab") text += "\t";
      else if (tag === "br" || tag === "cr") text += "\n";
    },
    close(tag) {
      if (tag === "t") reading = false;
      else if (tag === "tbl") {
        depth -= 1;
        if (depth === 0) tables.push({ name: `Table ${tables.length + 1}`, rows, hiddenRows: 0 });
      } else if (tag === "tc" && depth === 1) {
        cells.push(text.trim());
        text = "";
      } else if (tag === "tr" && depth === 1) {
        if (cells.some(Boolean)) rows.push({ row: rows.length + 1, cells });
      } else if (tag === "p") {
        if (depth === 0) {
          lines.push(...text.split("\n"));
          text = "";
        } else text += "\n";
      }
    },
    text(chunk) {
      if (reading) text += chunk;
    },
  });

  const loose = textRows(lines);
  if (loose.length > 0) tables.push({ name: "Text", rows: loose, hiddenRows: 0 });
  if (tables.length === 0) throw new FileReadError("No names or numbers were found in that document.");
  return tables;
}

// ---- CSV and plain text -----------------------------------------------------

function decodeText(data: Buffer): string {
  if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    // Excel's plain "CSV" is saved in Windows' own encoding, which is where ñ is lost otherwise.
    return new TextDecoder("windows-1252").decode(data);
  }
}

/** Comma, semicolon or tab, whichever the first lines use most; quoted cells may hold any of them. */
function parseDelimited(text: string): FileRow[] {
  const sample = text.slice(0, 4000);
  const count = (mark: string) => sample.split(mark).length;
  const mark = ["\t", ";", ","].reduce((best, next) => (count(next) > count(best) ? next : best), ",");

  const rows: FileRow[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  const endRow = () => {
    cells.push(cell);
    if (cells.some((value) => value.trim())) rows.push({ row: line, cells });
    cells = [];
    cell = "";
    line += 1;
  };
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char !== '"') cell += char;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (char === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (char === mark) {
      cells.push(cell);
      cell = "";
    } else if (char === "\n") endRow();
    else if (char !== "\r") cell += char;
  }
  if (cell || cells.length > 0) endRow();
  return rows;
}

/** A Philippine mobile written inside a line of text. */
const MOBILE_IN_TEXT = /(?<!\d)(?:\+?63[\s-]?|0)?9\d{2}[\s-]?\d{3}[\s-]?\d{4}(?!\d)/g;

/**
 * Lines such as "1. Juan Dela Cruz - 0917 123 4567" as a name and a number.
 * Lines with nothing like a number are the document's own words, not people.
 */
function textRows(lines: string[]): FileRow[] {
  const rows: FileRow[] = [];
  for (const [index, line] of lines.entries()) {
    if (rows.length >= MAX_FILE_ROWS * 2) break;
    const row = index + 1;
    const found = line.match(MOBILE_IN_TEXT);
    if (found) {
      const name = line.replace(MOBILE_IN_TEXT, " ").replace(/^\s*\d+[.)]\s*/, "").replace(/[\s:,;|()–—-]+$/, "");
      rows.push({ row, cells: [name.trim(), found.join(" / ")] });
    } else {
      // Seven digits or more in a row is a number typed wrong: kept, so the review can say so.
      const digits = /\+?\d[\d\s-]{5,}\d/.exec(line);
      if (digits) rows.push({ row, cells: [line.replace(digits[0], " ").trim(), digits[0].trim()] });
    }
  }
  return rows;
}
