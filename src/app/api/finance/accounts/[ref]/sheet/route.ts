import { cashSheet } from "@/lib/account-periods";
import { cashSheetFilename, renderCashSheetPdf } from "@/lib/cash-sheet-pdf";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { financeActor } from "@/lib/dal/finance";
import { listAccountSummaries, loadAccountHistory } from "@/lib/dal/finance-accounts";
import { formatStamp } from "@/lib/format";
import { isDateKey, manilaDateKey } from "@/lib/quotations";

/** A year of days at most, so one request cannot ask for a sheet of every day ever. */
const MAX_DAYS = 366;

/**
 * One account's money in and out as the petty cash sheet, as a PDF:
 * `?from=2026-11-01&to=2026-11-30`, inline for viewing, `&download=1` to save.
 * For anyone who can see Finance, as the account history is, and only within
 * the signed-in business: the account is looked up among its accounts alone.
 */
export async function GET(request: Request, ctx: { params: Promise<{ ref: string }> }) {
  const business = await getActiveBusiness();
  // Finance is every business's; it is closed only to a role that does not include it.
  if (!business || business.roleHidden.includes("finance")) {
    return new Response("Your role does not include Finance.", { status: 403 });
  }

  const { ref } = await ctx.params;
  const params = new URL(request.url).searchParams;
  const today = manilaDateKey(new Date());
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  if (!isDateKey(from) || !isDateKey(to) || from > to) {
    return new Response("Choose a start date on or before the end date.", { status: 400 });
  }
  if ((Date.parse(to) - Date.parse(from)) / 86_400_000 >= MAX_DAYS) {
    return new Response(`Export up to ${MAX_DAYS} days at a time.`, { status: 400 });
  }

  const account = (await listAccountSummaries(today)).find((entry) => entry.ref === ref);
  if (!account) return new Response("That account is not on file.", { status: 404 });

  const [history, actor] = await Promise.all([loadAccountHistory(ref, to > today ? today : to), financeActor()]);
  const sheet = cashSheet(history, from, to);
  const pdf = await renderCashSheetPdf({
    sheet,
    businessName: business.name,
    accountName: account.name,
    preparedBy: actor.name,
    printedAt: formatStamp(new Date()),
  });
  const filename = cashSheetFilename(business.name, account.name, from, to);

  return new Response(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${params.get("download") === "1" ? "attachment" : "inline"}; filename="${filename}"`,
      // The business's own money, and it changes with every entry.
      "Cache-Control": "private, no-store",
    },
  });
}
