import { MOVE_FILTERS, filterStockRows, rangeProblem, sheetFilename } from "@/lib/costing-sheets";
import { renderInventoryPdf } from "@/lib/costing-sheets-pdf";
import { inventoryXlsx } from "@/lib/costing-sheets-xlsx";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { loadInventorySheet } from "@/lib/dal/costing";
import { formatStamp } from "@/lib/format";

/**
 * The Inventory form over a range of days, as shown on the screen:
 * `?from=2026-11-01&to=2026-11-30&format=pdf`, narrowed by `move` and `q` as
 * there. A PDF opens for viewing, or is saved with `&download=1`;
 * `format=xlsx` is always saved. For anyone who can see Costing, and only
 * within the signed-in business. The costing sheet is `/api/finance/costing`.
 */
export async function GET(request: Request) {
  const business = await getActiveBusiness();
  if (!business?.modules.includes("costing")) {
    return new Response("Costing is not open to you here.", { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const problem = rangeProblem(from, to);
  if (problem) return new Response(problem, { status: 400 });
  const pdf = params.get("format") !== "xlsx";

  const sheet = await loadInventorySheet(from, to);
  const move = MOVE_FILTERS.find((entry) => entry.id === params.get("move"))?.id ?? "all";
  const rows = filterStockRows(sheet.stock, { move, search: params.get("q") ?? "" });
  const file: Uint8Array = pdf
    ? await renderInventoryPdf({ from, to, businessName: business.name, printedAt: formatStamp(new Date()), rows })
    : inventoryXlsx(rows, from, to);

  const save = !pdf || params.get("download") === "1";
  const filename = sheetFilename(business.name, "inventory", from, to, pdf ? "pdf" : "xlsx");
  return new Response(new Blob([file as BlobPart]), {
    headers: {
      "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `${save ? "attachment" : "inline"}; filename="${filename}"`,
      // The business's own costs, and they change with every purchase.
      "Cache-Control": "private, no-store",
    },
  });
}
