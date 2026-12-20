import { jobUseRow, jobUsesShown, rangeProblem, sheetFilename } from "@/lib/costing-sheets";
import { renderInventoryPdf } from "@/lib/costing-sheets-pdf";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { listPartsUsedOnJobs } from "@/lib/dal/job-orders";
import { formatStamp } from "@/lib/format";

/**
 * The parts used on jobs over a range of days on the shop's paper Inventory
 * form, as Inventory shows them: `?from=2026-12-01&to=2026-12-20`, narrowed by
 * `q` as there. A PDF to view and print, or saved with `&download=1`. For
 * anyone who can see both, and only within the signed-in business.
 */
export async function GET(request: Request) {
  const business = await getActiveBusiness();
  if (!business?.modules.includes("inventory") || !business.modules.includes("quotes")) {
    return new Response("Inventory is not open to you here.", { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const problem = rangeProblem(from, to);
  if (problem) return new Response(problem, { status: 400 });

  const { shown } = jobUsesShown(await listPartsUsedOnJobs(), { from, to, search: params.get("q") ?? "" });
  const file = await renderInventoryPdf({ from, to, businessName: business.name, printedAt: formatStamp(new Date()), rows: shown.map(jobUseRow) });
  const save = params.get("download") === "1";
  return new Response(new Blob([file as BlobPart]), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${save ? "attachment" : "inline"}; filename="${sheetFilename(business.name, "inventory", from, to, "pdf")}"`,
      "Cache-Control": "private, no-store",
    },
  });
}
