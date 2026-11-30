import { SOURCE_LABEL, USE_LABEL, filterRecords, isMonthKey, monthLabel, vehicleLabel, type UseFilter } from "@/lib/costing";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { listCostingRecords } from "@/lib/dal/costing";
import { buildXlsx } from "@/lib/xlsx";

const USES: UseFilter[] = ["all", "job", "stock", "shop", "no-dr"];

/**
 * One month of Costing's Records as an Excel file, in the columns of the old
 * costing sheet: `?month=2026-11`, narrowed by `use` and `q` as on the screen.
 * For anyone who can see Costing, and only within the signed-in business.
 */
export async function GET(request: Request) {
  const business = await getActiveBusiness();
  if (!business?.modules.includes("costing")) {
    return new Response("Costing is not open to you here.", { status: 403 });
  }
  const params = new URL(request.url).searchParams;
  const month = params.get("month") ?? "";
  if (!isMonthKey(month)) return new Response("Choose a month to export.", { status: 400 });
  const use = USES.find((entry) => entry === params.get("use")) ?? "all";

  const records = filterRecords(await listCostingRecords(month), { use, search: params.get("q") ?? "" });
  const file = buildXlsx(
    monthLabel(month),
    [
      { header: "DATE", width: 13 },
      { header: "PO NO.", width: 11 },
      { header: "SUPPLIER'S NAME", width: 24 },
      { header: "INV. NO.", width: 12 },
      { header: "PRODUCT DESCRIPTION", width: 34 },
      { header: "QTY.", width: 7 },
      { header: "UNIT", width: 7 },
      { header: "PRICE/COST", width: 13 },
      { header: "TOTAL", width: 13 },
      { header: "VEHICLE", width: 24 },
      { header: "CHARGE TO", width: 24 },
      { header: "DR #", width: 14 },
      { header: "FOR", width: 10 },
      { header: "COST FROM", width: 12 },
      { header: "JOB ORDER", width: 12 },
      { header: "LIST PRICE", width: 13 },
      { header: "LESS PER UNIT", width: 14 },
    ],
    records.map((record) => [
      { date: record.date },
      record.poNumber,
      record.supplierName,
      record.receiptNo,
      record.description,
      record.qty,
      record.unit,
      record.unitCostCents === null ? null : { money: record.unitCostCents },
      record.totalCents === null ? null : { money: record.totalCents },
      vehicleLabel(record),
      record.chargeTo,
      record.drNos.join(", "),
      USE_LABEL[record.use],
      SOURCE_LABEL[record.source],
      record.jobOrderRef ?? "",
      record.discount ? { money: record.discount.listCents } : null,
      record.discount ? { money: record.discount.amountCents } : null,
    ]),
  );

  const filename = `${business.name.replace(/[^A-Za-z0-9 ]+/g, "").trim() || "AEGIS"} costing ${month}.xlsx`;
  return new Response(new Blob([file as BlobPart]), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${filename}"`,
      // The business's own costs, and they change with every purchase.
      "Cache-Control": "private, no-store",
    },
  });
}
