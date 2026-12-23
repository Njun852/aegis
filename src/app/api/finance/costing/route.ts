import { filterRecords } from "@/lib/costing";
import { rangeProblem, sheetFilename } from "@/lib/costing-sheets";
import { renderPurchasesPdf } from "@/lib/costing-sheets-pdf";
import { purchasesXlsx } from "@/lib/costing-sheets-xlsx";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { listBills } from "@/lib/dal/finance-bills";
import { loadExpenses } from "@/lib/dal/finance-expenses";
import { isMonthKey, monthDays, type DayRange } from "@/lib/finance-periods";
import { formatStamp } from "@/lib/format";
import { manilaDateKey } from "@/lib/quotations";

/**
 * The costing sheet, as shown under Expenses, for a month (`?month=2026-12`)
 * or some days (`?from=2026-12-21&to=2026-12-23`), narrowed by `q` as there. A PDF to view, or `&format=xlsx` to save. For
 * anyone who can see Finance, and only within the signed-in business.
 */
export async function GET(request: Request) {
  const business = await getActiveBusiness();
  // Finance is every business's; it is closed only to a role that does not include it.
  if (!business || business.roleHidden.includes("finance")) {
    return new Response("Your role does not include Finance.", { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const month = params.get("month") ?? "";
  let days: DayRange = { from: params.get("from") ?? "", to: params.get("to") ?? "" };
  if (isMonthKey(month)) {
    const { first, last } = monthDays(month);
    days = { from: first, to: last };
  }
  const { from, to } = days;
  const problem = rangeProblem(from, to);
  if (problem) return new Response(problem, { status: 400 });
  const pdf = params.get("format") !== "xlsx";

  const { costSheet } = await loadExpenses(days, await listBills(manilaDateKey(new Date())));
  const records = filterRecords(costSheet, { use: "all", search: params.get("q") ?? "" });
  const file: Uint8Array = pdf
    ? await renderPurchasesPdf({ from, to, businessName: business.name, printedAt: formatStamp(new Date()), records })
    : purchasesXlsx(records);

  return new Response(new Blob([file as BlobPart]), {
    headers: {
      "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `${pdf ? "inline" : "attachment"}; filename="${sheetFilename(business.name, "costing", from, to, pdf ? "pdf" : "xlsx")}"`,
      // The business's own costs, and they change with every purchase.
      "Cache-Control": "private, no-store",
    },
  });
}
