import type { DailySale, DailySalesDay, DateKey } from "@/types";

/**
 * The shop's daily sales sheet: each day's DRs with the customer and car, how
 * each was paid, what was paid that day beside what was charged on account,
 * and under them the day's totals and the month so far. Pure, so the check
 * script proves the totals.
 */

/** "DR#7825" as the sheet writes it, or the invoice number of a sale with no DR. */
export function saleLabel(drNos: string[], number: string): string {
  if (drNos.length) return drNos.map((no) => `DR#${no}`).join(", ");
  return number.trim().replace(/^DR\s+/i, "DR#");
}

/** "DENNIS MERCADO / ALMERA / NGP-7155" */
export function saleParticulars(sale: Pick<DailySale, "customer" | "makeModel" | "plate">): string {
  return [sale.customer, sale.makeModel, sale.plate]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" / ")
    .toUpperCase();
}

/**
 * Days from `from` to `to` with a sale, oldest first. `sales` must reach back
 * to the first of `from`'s month, which the running total starts from; it
 * starts again each month. Charged DRs come last in their day, as on the sheet.
 */
export function dailySales(sales: DailySale[], from: DateKey, to: DateKey): DailySalesDay[] {
  const byDay = new Map<DateKey, DailySale[]>();
  for (const sale of sales) byDay.set(sale.dateKey, [...(byDay.get(sale.dateKey) ?? []), sale]);

  const days: DailySalesDay[] = [];
  let month = "";
  let monthCents = 0;
  for (const dateKey of [...byDay.keys()].sort()) {
    if (dateKey > to) break;
    if (dateKey.slice(0, 7) !== month) {
      month = dateKey.slice(0, 7);
      monthCents = 0;
    }
    const rows = (byDay.get(dateKey) ?? []).sort(
      (a, b) => Number(a.paidCents === 0) - Number(b.paidCents === 0) || a.createdAt.localeCompare(b.createdAt),
    );
    const paidCents = rows.reduce((sum, row) => sum + row.paidCents, 0);
    const chargeCents = rows.reduce((sum, row) => sum + row.chargeCents, 0);
    monthCents += paidCents + chargeCents;
    if (dateKey >= from) days.push({ dateKey, rows, paidCents, chargeCents, totalCents: paidCents + chargeCents, monthCents });
  }
  return days;
}
