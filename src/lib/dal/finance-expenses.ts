import "server-only";

import { costSheetRows, settleCosts } from "@/lib/cost-of-sales";
import { expenseRecords } from "@/lib/expenses";
import { costRowsIn } from "@/lib/finance";
import { bills, moneyAccounts, payments } from "./finance";
import { readPurchasesFor } from "./finance-books";
import { monthOfDay, type DayRange } from "@/lib/finance-periods";
import type { BillSummary, CostingRecord, ExpenseRecord, MonthKey, UncountedOut } from "@/types";

/**
 * The expenses of some days for the Expenses tab: the same costs the Income Report
 * and the cash flow statement count, as records to list. Anyone who can open
 * Finance may see it, as they may see the bills themselves on Payables.
 *
 * `costSheet` is those days of the costing sheet, what the cost of sales is
 * made of line by line.
 *
 * `uncounted` is the days' "Other money out": a deposit or an advance is
 * rightly left out, but a cost entered that way never reaches the net income,
 * so the tab points it out.
 */
export async function loadExpenses(
  days: DayRange,
  summaries: BillSummary[],
): Promise<{ records: ExpenseRecord[]; costSheet: CostingRecord[]; uncounted: UncountedOut[]; firstMonth: MonthKey }> {
  const [billCollection, paymentCollection, accountCollection] = await Promise.all([bills(), payments(), moneyAccounts()]);
  const [docs, bought, fees, accounts, others] = await Promise.all([
    billCollection.find({ status: "open" }).toArray(),
    readPurchasesFor(billCollection.businessId),
    paymentCollection.find({ status: "recorded", "fee.cents": { $gt: 0 } }).toArray(),
    accountCollection.find().toArray(),
    paymentCollection
      .find({ status: "recorded", nature: "other-out", paidOn: { $gte: days.from, $lte: days.to } })
      .sort({ paidOn: 1 })
      .toArray(),
  ]);
  const names = Object.fromEntries(accounts.map((account) => [account.ref, account.name]));
  const first = [
    ...docs.filter((doc) => !doc.opening).map((doc) => doc.billDate),
    ...fees.map((doc) => doc.paidOn),
    ...bought.records.map((record) => record.date),
  ].sort()[0];
  const costs = settleCosts(bought.records, bought.notes, docs);
  const records = expenseRecords(costRowsIn(days, costs.bills, fees, costs.purchases), summaries, names, costs.purchases);
  return {
    records,
    costSheet: costSheetRows(costs.purchases, records, days),
    uncounted: others.map((doc) => ({
      accountRef: doc.accountRef,
      cash: accounts.some((account) => account.ref === doc.accountRef && account.type === "cash"),
      amountCents: doc.amountCents,
    })),
    firstMonth: first ? monthOfDay(first) : monthOfDay(days.from),
  };
}
