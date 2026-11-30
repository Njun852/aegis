import { USE_FILTERS, filterRecords } from "@/lib/costing";
import { MOVE_FILTERS, SHEET_LAYOUTS, filterStockRows, rangeProblem, sheetFilename } from "@/lib/costing-sheets";
import { renderInventoryPdf, renderPurchasesPdf } from "@/lib/costing-sheets-pdf";
import { inventoryXlsx, purchasesXlsx } from "@/lib/costing-sheets-xlsx";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { loadCostingSheet } from "@/lib/dal/costing";
import { formatStamp } from "@/lib/format";

/**
 * One of Costing's two sheets over a range of days, as shown on the screen:
 * `?layout=inventory&from=2026-11-01&to=2026-11-30&format=pdf`, narrowed by
 * `move` or `use` and `q` as there. A PDF opens for viewing, or is saved with
 * `&download=1`; `format=xlsx` is always saved. For anyone who can see
 * Costing, and only within the signed-in business.
 */
export async function GET(request: Request) {
  const business = await getActiveBusiness();
  if (!business?.modules.includes("costing")) {
    return new Response("Costing is not open to you here.", { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const layout = SHEET_LAYOUTS.find((entry) => entry.id === params.get("layout"))?.id;
  if (!layout) return new Response("Choose a sheet to export.", { status: 400 });
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const problem = rangeProblem(from, to);
  if (problem) return new Response(problem, { status: 400 });
  const search = params.get("q") ?? "";
  const pdf = params.get("format") !== "xlsx";

  const sheet = await loadCostingSheet(layout, from, to);
  const print = { from, to, businessName: business.name, printedAt: formatStamp(new Date()) };
  let file: Uint8Array;
  if (layout === "inventory") {
    const move = MOVE_FILTERS.find((entry) => entry.id === params.get("move"))?.id ?? "all";
    const rows = filterStockRows(sheet.stock, { move, search });
    file = pdf ? await renderInventoryPdf({ ...print, rows }) : inventoryXlsx(rows, from, to);
  } else {
    const use = USE_FILTERS.find((entry) => entry === params.get("use")) ?? "all";
    const records = filterRecords(sheet.purchases, { use, search });
    file = pdf ? await renderPurchasesPdf({ ...print, records }) : purchasesXlsx(records);
  }

  const save = !pdf || params.get("download") === "1";
  const filename = sheetFilename(business.name, layout, from, to, pdf ? "pdf" : "xlsx");
  return new Response(new Blob([file as BlobPart]), {
    headers: {
      "Content-Type": pdf ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `${save ? "attachment" : "inline"}; filename="${filename}"`,
      // The business's own costs, and they change with every purchase.
      "Cache-Control": "private, no-store",
    },
  });
}
