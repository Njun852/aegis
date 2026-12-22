import type { AccountHistoryLine, DateKey } from "@/types";

/**
 * An account's history totalled by day, week or month: what came in, what
 * went out, the net and the balance the period ended on. Pure, reading the
 * history lines the account drawer already has, so the totals always agree
 * with the lines under them. Weeks start on Monday, as on the job orders.
 */

export type HistoryPeriod = "day" | "week" | "month";

export interface HistoryPeriodRow {
  /** "2026-11-26", the Monday "2026-11-23", or "2026-11". */
  key: string;
  /** "Thu, Nov 26, 2026", "Nov 23 – 29, 2026", "November 2026". */
  label: string;
  /** Everything that came in: sales, collections, transfers in, upward adjustments. */
  inCents: number;
  /** Everything that went out, fees included, as a positive amount. */
  outCents: number;
  netCents: number;
  /** The balance after the last line of the period. */
  closingCents: number;
  /** The period's lines, newest first, as the history lists them. */
  lines: AccountHistoryLine[];
}

const DAY_MS = 86_400_000;

function utcDate(dateKey: DateKey): Date {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function keyOf(date: Date): DateKey {
  return date.toISOString().slice(0, 10);
}

/** The Monday of the week a day falls in. */
export function weekStart(dateKey: DateKey): DateKey {
  const date = utcDate(dateKey);
  return keyOf(new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY_MS));
}

/** Today, this week (from Monday), this month and last month, as Manila days: the quick ranges wherever days are picked. */
export function quickRanges(today: DateKey): { label: string; from: DateKey; to: DateKey }[] {
  const [year, month] = today.split("-").map(Number);
  const lastMonthEnd = keyOf(new Date(Date.UTC(year, month - 1, 0)));
  return [
    { label: "Today", from: today, to: today },
    { label: "This week", from: weekStart(today), to: today },
    { label: "This month", from: `${today.slice(0, 7)}-01`, to: today },
    { label: "Last month", from: `${lastMonthEnd.slice(0, 7)}-01`, to: lastMonthEnd },
  ];
}

export function periodKey(dateKey: DateKey, period: HistoryPeriod): string {
  if (period === "day") return dateKey;
  if (period === "week") return weekStart(dateKey);
  return dateKey.slice(0, 7);
}

const format = (date: Date, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(date);

export function periodLabel(key: string, period: HistoryPeriod): string {
  if (period === "month") return format(utcDate(`${key}-01`), { month: "long", year: "numeric" });
  const start = utcDate(key);
  if (period === "day") return format(start, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const end = new Date(start.getTime() + 6 * DAY_MS);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
  const from = format(start, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
  const to = sameMonth
    ? `${end.getUTCDate()}, ${end.getUTCFullYear()}`
    : format(end, { month: "short", day: "numeric", year: "numeric" });
  return `${from} – ${to}`;
}

/**
 * The history (newest first, as `loadAccountHistory` returns it) totalled by
 * period, newest period first. The opening balance is not a movement and is
 * left out.
 */
export function historyByPeriod(lines: AccountHistoryLine[], period: HistoryPeriod): HistoryPeriodRow[] {
  const rows = new Map<string, HistoryPeriodRow>();
  for (const line of lines) {
    if (line.kind === "opening") continue;
    const key = periodKey(line.dateKey, period);
    let row = rows.get(key);
    if (!row) {
      // Newest first, so the first line met is the period's last: its balance is where the period ended.
      row = { key, label: periodLabel(key, period), inCents: 0, outCents: 0, netCents: 0, closingCents: line.balanceCents, lines: [] };
      rows.set(key, row);
    }
    if (line.amountCents >= 0) row.inCents += line.amountCents;
    else row.outCents -= line.amountCents;
    row.netCents += line.amountCents;
    row.lines.push(line);
  }
  return [...rows.values()].sort((a, b) => (a.key < b.key ? 1 : a.key > b.key ? -1 : 0));
}

// ---- Loading the history a page at a time ------------------------------------------

/** History lines sent at a time: an account used daily has thousands. */
export const HISTORY_PAGE = 100;

/** A period's totals without its lines, which load when it is opened. */
export type HistoryPeriodTotal = Omit<HistoryPeriodRow, "lines"> & { count: number };

/**
 * What an account's drawer is sent: the newest lines, how many there are in
 * all, and the totals by day, week and month (each period's own lines load
 * when it is opened).
 */
export interface AccountHistoryView {
  /** The newest `HISTORY_PAGE` lines, newest first. */
  lines: AccountHistoryLine[];
  /** Every line, the opening balance included. */
  total: number;
  /** Lines that are movements, not the opening balance. */
  movements: number;
  documents: number;
  periods: Record<HistoryPeriod, HistoryPeriodTotal[]>;
}

const totalsOf = (lines: AccountHistoryLine[], period: HistoryPeriod): HistoryPeriodTotal[] =>
  historyByPeriod(lines, period).map(({ lines: own, ...row }) => ({ ...row, count: own.length }));

export function historyView(lines: AccountHistoryLine[]): AccountHistoryView {
  return {
    lines: lines.slice(0, HISTORY_PAGE),
    total: lines.length,
    movements: lines.filter((line) => line.kind !== "opening" && line.kind !== "unentered").length,
    documents: lines.reduce((sum, line) => sum + line.attachments.length, 0),
    periods: { day: totalsOf(lines, "day"), week: totalsOf(lines, "week"), month: totalsOf(lines, "month") },
  };
}

export const EMPTY_HISTORY: AccountHistoryView = { lines: [], total: 0, movements: 0, documents: 0, periods: { day: [], week: [], month: [] } };

// ---- The petty cash sheet ----------------------------------------------------------

export interface CashSheetRow {
  /** The PCV No. for money out of petty cash, otherwise the payment (PY-…). */
  voucher: string;
  particulars: string;
  /** How money in was paid; empty for money out, transfers and older payments. */
  paymentType: string;
  /** Money out, as a positive amount; 0 for money in. */
  outCents: number;
  /** Money in; 0 for money out. */
  inCents: number;
  /** The expense (BL-…) behind it, else the payment (PY-…), to open; null for a line that is neither. */
  entryRef: string | null;
}

export interface CashSheetDay {
  dateKey: DateKey;
  /** In the order they were recorded. */
  rows: CashSheetRow[];
  outCents: number;
  inCents: number;
  /** The balance after the day. */
  endCents: number;
}

export interface CashSheet {
  from: DateKey;
  to: DateKey;
  /** "BALANCE MONEY": what the account held before the first day. */
  startCents: number;
  days: CashSheetDay[];
  outCents: number;
  inCents: number;
  endCents: number;
}

/**
 * An account's history from `from` to `to` (both included) as the shop's
 * petty cash sheet: the balance going in, then each day's vouchers in the
 * order they were recorded with the day's total and the balance after it.
 * Reads the history newest first, as `loadAccountHistory` returns it.
 */
export function cashSheet(lines: AccountHistoryLine[], from: DateKey, to: DateKey): CashSheet {
  // The balance going in is that of the latest line before the range; the opening balance counts as before it.
  const before = lines.find((line) => line.kind === "opening" || line.dateKey < from);
  const startCents = before?.balanceCents ?? 0;
  const inRange = lines
    .filter((line) => line.kind !== "opening" && line.dateKey >= from && line.dateKey <= to)
    .reverse();

  const days: CashSheetDay[] = [];
  for (const line of inRange) {
    let day = days[days.length - 1];
    if (!day || day.dateKey !== line.dateKey) {
      day = { dateKey: line.dateKey, rows: [], outCents: 0, inCents: 0, endCents: line.balanceCents };
      days.push(day);
    }
    const outCents = line.amountCents < 0 ? -line.amountCents : 0;
    const inCents = line.amountCents > 0 ? line.amountCents : 0;
    day.rows.push({
      voucher: line.kind === "unentered" ? "" : (line.pcvNo ?? line.ref),
      particulars: line.particulars,
      paymentType: line.paymentType,
      outCents,
      inCents,
      entryRef: line.kind === "unentered" ? null : line.linkedRef?.startsWith("BL-") ? line.linkedRef : line.ref,
    });
    day.outCents += outCents;
    day.inCents += inCents;
    day.endCents = line.balanceCents;
  }
  const outCents = days.reduce((sum, day) => sum + day.outCents, 0);
  const inCents = days.reduce((sum, day) => sum + day.inCents, 0);
  return { from, to, startCents, days, outCents, inCents, endCents: startCents + inCents - outCents };
}

/** "11-26-26", the way the petty cash sheet dates its days. */
export function sheetDay(dateKey: DateKey): string {
  const [year, month, day] = dateKey.split("-");
  return `${month}-${day}-${year.slice(2)}`;
}
