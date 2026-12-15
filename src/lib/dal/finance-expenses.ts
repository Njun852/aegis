import "server-only";

import { costSheetRows, settleCosts } from "@/lib/cost-of-sales";
import { expenseRecords } from "@/lib/expenses";
import { incomeOver } from "@/lib/finance";
import { bills, moneyAccounts, payments } from "./finance";
import { readPurchasesFor } from "./finance-books";
import { monthDays } from "@/lib/finance-periods";
import type { BillSummary, CostingRecord, ExpenseRecord, MonthKey, UncountedOut } from "@/types";

/**
 * A month's expenses for the Expenses tab: the same costs the Income Report
 * and the cash flow statement count, as records to list. Anyone who can open
 * Finance may see it, as they may see the bills themselves on Payables.
 *
 * `costSheet` is the month of the costing sheet, what the cost of sales is
 * made of line by line.
 *
 * `uncounted` is the month's "Other money out": a deposit or an advance is
 * rightly left out, but a cost entered that way never reaches the net income,
 * so the tab points it out.
 */
export async function loadExpenses(
  month: MonthKey,
  summaries: BillSummary[],
): Promise<{ records: ExpenseRecord[]; costSheet: CostingRecord[]; uncounted: UncountedOut[]; firstMonth: MonthKey }> {
  const days = monthDays(month);
  const [billCollection, paymentCollection, accountCollection] = await Promise.all([bills(), payments(), moneyAccounts()]);
  const [docs, bought, fees, accounts, others] = await Promise.all([
    billCollection.find({ status: "open" }).toArray(),
    readPurchasesFor(billCollection.businessId),
    paymentCollection.find({ status: "recorded", "fee.cents": { $gt: 0 } }).toArray(),
    accountCollection.find().toArray(),
    paymentCollection
      .find({ status: "recorded", nature: "other-out", paidOn: { $gte: days.first, $lte: days.last } })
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
  const records = expenseRecords(incomeOver(month, [], costs.bills, fees, costs.purchases).costs.rows, summaries, names, costs.purchases);
  return {
    records,
    costSheet: costSheetRows(costs.purchases, records, month),
    uncounted: others.map((doc) => ({
      accountRef: doc.accountRef,
      cash: accounts.some((account) => account.ref === doc.accountRef && account.type === "cash"),
      amountCents: doc.amountCents,
    })),
    firstMonth: first ? first.slice(0, 7) : month,
  };
}
