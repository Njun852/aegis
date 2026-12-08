/**
 * Payables and Receivables are kept per client: the Finance tab lists every
 * supplier or customer, and each one has its own page at
 * /finance/receivables/<key> or /finance/payables/<key>. A plain module, so
 * the pages (server components) and the screens share these.
 */

export type ClientSide = "receivables" | "payables";

/**
 * A client is its supplier or customer record when it has one, and the typed
 * name when it does not, so a free-text payee is still one client however
 * its letters were cased.
 */
export function clientKey(ref: string | null | undefined, name: string) {
  return ref || `name:${name.trim().toLowerCase()}`;
}

/** Whether two typed company names are the same company. */
export function sameName(a: string, b: string) {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** A client's own page, with one of its records open when given. */
export function clientPath(side: ClientSide, key: string, open?: { param: "invoice" | "bill"; ref: string } | null) {
  const path = `/finance/${side}/${encodeURIComponent(key)}`;
  return open ? `${path}?${open.param}=${encodeURIComponent(open.ref)}` : path;
}

/** The client key from the page's address, decoded once whether or not the router already did. */
export function readClientKey(param: string): string {
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}

/**
 * Whether a record holds the search text in any of its fields, ignoring
 * case. An empty search matches everything.
 */
export function recordMatches(values: (string | number | null | undefined)[], query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return values.some((value) => value !== null && value !== undefined && String(value).toLowerCase().includes(needle));
}

// ---- The one document a client goes by -------------------------------------------

/**
 * Each client is billed on one kind of document: a delivery receipt (DR), a
 * charge sales invoice (CSI) or a sales invoice (SI), never a mix. It is set
 * once per client and labels the number on every invoice or bill after.
 */
export type ClientDocType = "dr" | "csi" | "si";

export const DOC_TYPES: ClientDocType[] = ["dr", "csi", "si"];

export const DOC_TYPE_LABEL: Record<ClientDocType, string> = { dr: "DR", csi: "CSI", si: "SI" };

export const DOC_TYPE_NAME: Record<ClientDocType, string> = {
  dr: "Delivery receipt",
  csi: "Charge sales invoice",
  si: "Sales invoice",
};

export function isDocType(value: unknown): value is ClientDocType {
  return value === "dr" || value === "csi" || value === "si";
}

const PREFIX = /^\s*(DR|CSI|SI)\b[\s#.:-]*/i;

/** The kind a number is written as: "DR 3293" is a DR. Null for a bare number. */
export function docTypeOf(number: string): ClientDocType | null {
  const match = number.match(PREFIX);
  return match ? (match[1].toLowerCase() as ClientDocType) : null;
}

/** The number without its kind: "DR 3293" → "3293". */
export function bareDocNumber(number: string): string {
  return number.replace(PREFIX, "").trim();
}

/**
 * An invoice number as stored for a kind of document. A sales invoice keeps
 * its bare number, as invoices always have; a DR or CSI is written with its
 * kind, so its booklet's numbers never collide with the sales invoices'.
 */
export function storedDocNumber(type: ClientDocType, number: string): string {
  const bare = bareDocNumber(number);
  return type === "si" || !bare ? bare : `${DOC_TYPE_LABEL[type]} ${bare}`;
}

/** The kind a client's records are written as, read from their numbers, newest first. Null when none says. */
export function guessDocType(numbers: string[]): ClientDocType | null {
  for (const number of numbers) {
    const type = docTypeOf(number);
    if (type) return type;
  }
  return null;
}

/**
 * The next number in a kind's booklet, after the highest issued, keeping its
 * width: after DR 0099 comes 0100. Bare, without the kind. "" when that
 * booklet has none yet.
 */
export function nextDocNumber(numbers: string[], type: ClientDocType): string {
  let best: { digits: string; prefix: string; value: number } | null = null;
  for (const number of numbers) {
    if ((docTypeOf(number) ?? "si") !== type) continue;
    const match = bareDocNumber(number).match(/^(.*?)(\d+)$/);
    if (!match) continue;
    const value = Number(match[2]);
    if (!best || value > best.value) best = { prefix: match[1], digits: match[2], value };
  }
  if (!best) return type === "si" ? "0001" : "";
  return `${best.prefix}${String(best.value + 1).padStart(best.digits.length, "0")}`;
}

/**
 * Each client's document: the one set on their page, else what their newest
 * numbers are written as, else `fallback`. Receivables fall back to SI, since a
 * bare invoice number is a sales invoice; a supplier never set stays null
 * until someone picks.
 */
export function resolveDocTypes(
  stored: Record<string, ClientDocType>,
  records: { key: string; number: string; date: string }[],
  fallback: ClientDocType | null,
): Record<string, ClientDocType | null> {
  const numbers = new Map<string, { number: string; date: string }[]>();
  for (const record of records) numbers.set(record.key, [...(numbers.get(record.key) ?? []), record]);
  const resolved: Record<string, ClientDocType | null> = { ...stored };
  for (const [key, list] of numbers) {
    if (stored[key]) continue;
    const newest = [...list].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => entry.number);
    resolved[key] = guessDocType(newest) ?? fallback;
  }
  return resolved;
}

/** Invoices' keys, numbers and dates, for `resolveDocTypes`. */
export function invoiceDocRecords(invoices: { customerRef: string | null; customerName: string; number: string; invoiceDate: string; state: string }[]) {
  return invoices
    .filter((invoice) => invoice.state !== "Void")
    .map((invoice) => ({ key: clientKey(invoice.customerRef, invoice.customerName), number: invoice.number, date: invoice.invoiceDate }));
}

/** Bills' keys, numbers and dates, for `resolveDocTypes`. */
export function billDocRecords(bills: { supplierRef: string | null; payee: string; reference: string; billDate: string; state: string }[]) {
  return bills
    .filter((bill) => bill.state !== "Void")
    .map((bill) => ({ key: clientKey(bill.supplierRef, bill.payee), number: bill.reference, date: bill.billDate }));
}
