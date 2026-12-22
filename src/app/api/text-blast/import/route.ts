import { isModuleEnabled } from "@/lib/businesses";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { listOptedOutNumbers } from "@/lib/dal/text-blast";
import {
  MAX_FILE_BYTES,
  MAX_FILE_ROWS,
  columnLetter,
  findColumns,
  readPeople,
  type RecipientFile,
} from "@/lib/recipient-file";
import { FileReadError, readRecipientFile } from "@/lib/recipient-file-read";

/**
 * Reads the names and numbers out of an uploaded list, for New message's
 * review. Nothing is stored and nothing is sent: the file is read in memory,
 * its rows go back to the screen, and the file is gone.
 *
 * `sheet`, `numberColumn` and `nameColumn` (-1 for no names) read the same
 * file again another way, when the guess was wrong. A route rather than a
 * server action because those take at most 1 MB.
 */
export async function POST(request: Request) {
  const business = await getActiveBusiness();
  if (!business || !isModuleEnabled(business, "sms")) return refuse("Text Blast is not available for this account.", 403);
  // The form around the file adds a little.
  if (Number(request.headers.get("content-length")) > MAX_FILE_BYTES + 10_000) {
    return refuse("That file is over 5 MB. Keep only the sheet with the names and numbers.", 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return refuse("The file did not arrive whole. Please try again.");
  }
  const file = form.get("file");
  if (!(file instanceof File)) return refuse("Choose a file first.");
  const chosen = (name: string) => {
    const value = form.get(name);
    return typeof value === "string" && /^-?\d{1,3}$/.test(value) ? Number(value) : undefined;
  };

  try {
    const tables = readRecipientFile(file.name, new Uint8Array(await file.arrayBuffer()));
    const read = tables.map((table) => {
      const kept = { ...table, rows: table.rows.slice(0, MAX_FILE_ROWS) };
      return { table: kept, notRead: table.rows.length - kept.rows.length, columns: findColumns(kept.rows) };
    });
    const people = read.map((entry) => (entry.columns ? readPeople(entry.table, entry.columns) : []));

    // The sheet asked for, or the one with the most people on it.
    const asked = chosen("sheet");
    const sheet = asked !== undefined && read[asked] ? asked : people.reduce((best, list, index) => (list.length > people[best].length ? index : best), 0);
    const { table, notRead } = read[sheet];
    const nameColumn = chosen("nameColumn");
    const columns = findColumns(table.rows, {
      numberColumn: chosen("numberColumn"),
      nameColumn: nameColumn === -1 ? null : nameColumn,
    });
    if (!columns) {
      return refuse(
        tables.length > 1 && asked !== undefined
          ? `No mobile numbers were found on "${table.name}".`
          : "No mobile numbers were found in that file. It needs a column of numbers such as 0917 123 4567.",
      );
    }

    const width = table.rows.reduce((max, row) => Math.max(max, row.cells.length), 0);
    const heading = columns.headingRow === -1 ? [] : table.rows[columns.headingRow].cells;
    const result: RecipientFile = {
      fileName: file.name.slice(0, 120),
      sheet,
      sheets: tables.map((entry) => entry.name),
      columns: Array.from({ length: width }, (_, index) => heading[index]?.trim().slice(0, 40) || `Column ${columnLetter(index)}`),
      numberColumn: columns.numberColumn,
      nameColumn: columns.nameColumn,
      hiddenRows: table.hiddenRows,
      notRead,
      people: readPeople(table, columns),
      optedOut: await listOptedOutNumbers(business.id),
    };
    return Response.json(result, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof FileReadError) return refuse(error.message);
    // The message only: the file holds customers' names and numbers.
    console.error("[text-blast] could not read a file:", error instanceof Error ? error.name : "unknown error");
    return refuse("That file could not be read. Try saving it again as .xlsx or .csv.");
  }
}

function refuse(error: string, status = 400) {
  return Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}
