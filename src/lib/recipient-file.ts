/**
 * Reading people to text out of a file's rows: which column holds the numbers,
 * which the names, and what is wrong with each row. Pure, so the server, the
 * review on screen and `scripts/text-blast-check.ts` all judge a row the same.
 *
 * The shape it was built for is the shop's own list: a NAME column and a
 * CONTACT# column whose numbers Excel stores as numbers, so "0917 123 4567"
 * arrives as 9171234567 with its first zero gone.
 */

/** The largest file taken, in bytes. A list of thousands of names is well under 1 MB. */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** The most rows read from one sheet. */
export const MAX_FILE_ROWS = 5000;
/** What the file picker offers, and what `readRecipientFile` can read. */
export const FILE_ACCEPT = ".xlsx,.docx,.csv,.txt";

/** One row of a sheet, table or text file, with its row number as the file shows it. */
export interface FileRow {
  row: number;
  cells: string[];
}

export interface FileTable {
  name: string;
  rows: FileRow[];
  /** Rows hidden in Excel, by hand or by a filter. Not read. */
  hiddenRows: number;
}

/** One person as the file has them, before anything is judged. */
export interface FilePerson {
  row: number;
  name: string;
  /** The number exactly as the file has it. */
  raw: string;
}

/** What the server sends back for one file: the rows, and how they were read. */
export interface RecipientFile {
  fileName: string;
  /** The sheet or table read, and every one there is. */
  sheet: number;
  sheets: string[];
  /** Every column's heading, "Column C" where it has none. */
  columns: string[];
  numberColumn: number;
  nameColumn: number | null;
  hiddenRows: number;
  /** Rows past `MAX_FILE_ROWS`, which were not read. */
  notRead: number;
  people: FilePerson[];
  /** Numbers in E.164 of customers who asked not to be texted. */
  optedOut: string[];
}

export type MobileReading =
  /** `others` is how many more mobile numbers the same cell held. */
  | { ok: true; to: string; others: number }
  | { ok: false; missing: boolean; problem: string };

/** One number's digits as 09XXXXXXXXX, or null. A lost first zero and a doubled country code are put right. */
function mobileDigits(text: string): string | null {
  let digits = text.replace(/\D/g, "").replace(/^00/, "");
  if (digits.startsWith("63") && (digits.length === 12 || digits.length === 13)) digits = digits.slice(2);
  if (/^9\d{9}$/.test(digits)) digits = `0${digits}`;
  return /^09\d{9}$/.test(digits) ? digits : null;
}

/**
 * A cell read as a Philippine mobile, in E.164. It takes the forms people keep
 * lists in: 0917 123 4567, +63 917 123 4567, 639171234567 and 9171234567. With
 * two numbers in one cell, the first good one is used.
 */
export function readMobile(raw: string): MobileReading {
  const text = raw.trim();
  if (!text) return { ok: false, missing: true, problem: "No number" };
  // Excel saves a wide number to CSV as 9.17E+09: its last digits are gone for good.
  if (/^\d(\.\d+)?e\+?\d+$/i.test(text)) {
    return { ok: false, missing: false, problem: "Excel shortened this number when the file was saved" };
  }

  const whole = mobileDigits(text);
  if (whole) return { ok: true, to: `+63${whole.slice(1)}`, others: 0 };
  const parts = text
    .split(/[/,;|&\n]+|\s+(?:or|and)\s+|\s{2,}/i)
    .map(mobileDigits)
    .filter((part): part is string => part !== null);
  const found = [...new Set(parts)];
  if (found.length > 0) return { ok: true, to: `+63${found[0].slice(1)}`, others: found.length - 1 };

  const count = text.replace(/\D/g, "").length;
  if (count === 0) return { ok: false, missing: false, problem: "Not a number" };
  if (count === 11 || count === 10) return { ok: false, missing: false, problem: "Not a mobile: it should start with 09" };
  return { ok: false, missing: false, problem: `${count} ${count === 1 ? "digit" : "digits"}; a mobile has 11` };
}

/** "+639171234567" → "0917 123 4567", the way people here write one. */
export function showMobile(to: string): string {
  const match = /^\+63(\d{3})(\d{3})(\d{4})$/.exec(to);
  return match ? `0${match[1]} ${match[2]} ${match[3]}` : to;
}

/** "ñ" as it looks after a file was opened in the wrong encoding, which real lists contain. */
const BROKEN_ENYE: [RegExp, string][] = [
  [/帽|Ã±/g, "ñ"],
  [/脩|Ã‘/g, "Ñ"],
];
export const MAX_NAME_LENGTH = 80;

/** A name made fit to greet someone with: one line, no stray slashes at its ends, its ñ repaired. */
export function cleanName(raw: string): string {
  let name = raw;
  for (const [broken, letter] of BROKEN_ENYE) name = name.replace(broken, letter);
  return name
    .replace(/(\p{Lu})ñ|ñ(?=\p{Lu})/gu, (_, before?: string) => `${before ?? ""}Ñ`)
    .replace(/\s+/g, " ")
    .replace(/^[\s/\\,;:|*•-]+|[\s/\\,;:|*-]+$/g, "")
    // Braces would read as a placeholder.
    .replace(/[{}]/g, "")
    .slice(0, MAX_NAME_LENGTH)
    .trim();
}

const NUMBER_HEADING = /contact|mobile|phone|cell|\bcp\b|\btel|number|\bno\b|#|sms/i;
const NAME_HEADING = /name|customer|client|owner|person|\bto\b/i;
const letters = (text: string) => (text.match(/\p{L}/gu) ?? []).length;

export interface FileColumns {
  numberColumn: number;
  nameColumn: number | null;
  /** Index into the rows of the heading row, or -1 with none. */
  headingRow: number;
}

/**
 * Which columns to read. The numbers' column is the one that holds the most
 * mobile numbers, whatever it is called; its heading only settles a near tie.
 * Null when no column holds a mobile number.
 */
export function findColumns(rows: FileRow[], wanted: { numberColumn?: number; nameColumn?: number | null } = {}): FileColumns | null {
  const width = rows.reduce((max, row) => Math.max(max, row.cells.length), 0);
  const cell = (row: FileRow, column: number) => row.cells[column] ?? "";
  const headingOf = (column: number) => {
    const first = rows.findIndex((row) => readMobile(cell(row, column)).ok);
    const above = rows.slice(0, first === -1 ? 10 : Math.min(first, 10));
    return above.findLastIndex((row) => NUMBER_HEADING.test(cell(row, column)) && cell(row, column).replace(/\D/g, "").length < 7);
  };

  let numberColumn = wanted.numberColumn ?? -1;
  if (numberColumn < 0 || numberColumn >= width) {
    let best = 0;
    for (let column = 0; column < width; column += 1) {
      const mobiles = rows.filter((row) => readMobile(cell(row, column)).ok).length;
      const score = mobiles * (headingOf(column) === -1 ? 1 : 1.25);
      if (score > best) [best, numberColumn] = [score, column];
    }
    if (best === 0) return null;
  }

  const headingRow = headingOf(numberColumn);
  let nameColumn = wanted.nameColumn;
  if (nameColumn === undefined || (nameColumn !== null && (nameColumn >= width || nameColumn === numberColumn))) {
    const others = Array.from({ length: width }, (_, column) => column).filter((column) => column !== numberColumn);
    const headed = headingRow === -1 ? undefined : others.find((column) => NAME_HEADING.test(cell(rows[headingRow], column)));
    const wordy = others
      .map((column) => ({ column, count: rows.slice(headingRow + 1).filter((row) => letters(cell(row, column)) > 1).length }))
      .sort((a, b) => b.count - a.count || a.column - b.column)[0];
    nameColumn = headed ?? (wordy && wordy.count > 0 ? wordy.column : null);
  }
  return { numberColumn, nameColumn, headingRow };
}

/** "A", "B" … "AA": a column the way Excel names it. */
export function columnLetter(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

/** Everyone in a table, one per row that has a name or a number in the columns read. */
export function readPeople(table: FileTable, columns: FileColumns): FilePerson[] {
  return table.rows
    .slice(columns.headingRow + 1)
    .map((row) => ({
      row: row.row,
      name: columns.nameColumn === null ? "" : cleanName(row.cells[columns.nameColumn] ?? ""),
      raw: (row.cells[columns.numberColumn] ?? "").trim(),
    }))
    .filter((person) => person.name || person.raw);
}

export type RowState = "ok" | "duplicate" | "invalid" | "missing" | "opted-out";

export interface ReviewedPerson extends FilePerson {
  state: RowState;
  /** The number a text would go to, once it reads as one. */
  to: string | null;
  /** Why the row is left out, or what to know about it. Empty on a plain good row. */
  note: string;
}

/**
 * Every row judged, in the file's order. The first row with a number gets the
 * text; a later row with the same number is a duplicate, so nobody is texted
 * twice. `fixes` are numbers the person corrected on screen, by row.
 */
export function reviewPeople(
  people: FilePerson[],
  optedOut: readonly string[] = [],
  fixes: Readonly<Record<number, string>> = {},
): ReviewedPerson[] {
  const first = new Map<string, FilePerson>();
  const refused = new Set(optedOut);
  return people.map((person) => {
    const reading = readMobile(fixes[person.row] ?? person.raw);
    if (!reading.ok) return { ...person, state: reading.missing ? "missing" : "invalid", to: null, note: reading.problem };

    const { to } = reading;
    if (refused.has(to)) return { ...person, state: "opted-out", to, note: "Asked not to be texted" };
    const earlier = first.get(to);
    if (earlier) {
      const other = earlier.name && earlier.name.toLowerCase() !== person.name.toLowerCase() ? ` (${earlier.name})` : "";
      return { ...person, state: "duplicate", to, note: `Same number as row ${earlier.row}${other}` };
    }
    first.set(to, person);
    return { ...person, state: "ok", to, note: reading.others > 0 ? "More than one number here; the first is used" : "" };
  });
}
