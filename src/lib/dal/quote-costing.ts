import "server-only";

import { descriptionKey } from "@/lib/quotations";
import { compareParts, planningCost } from "@/lib/suppliers";
import { listInventory, listStockChoices } from "./inventory";
import { listSupplierItems } from "./suppliers";
import type { Business, QuoteCostSource, StockChoice } from "@/types";

/**
 * What every known part costs right now, for the quotation editor and photo
 * drafts. Built from the modules the business has:
 *
 *  - **Inventory**: a part with stock on hand costs what the batch chosen for
 *    the line cost, so every batch is offered (`costNow`).
 *  - **Suppliers**: otherwise, the supplier planning cost (the preferred
 *    supplier's, else the most recently confirmed), never simply the cheapest.
 *
 * Each source carries every wording the part is known by (the Inventory name
 * and each supplier's), so "Inj. washer" on one receipt and "Injector washer"
 * in Inventory find the same cost. Read once per editor load; nothing here
 * is sent to the browser beyond the costs themselves.
 */
export async function listCostSources(business: Business): Promise<QuoteCostSource[]> {
  const inventoryOn = business.modules.includes("inventory");
  const suppliersOn = business.modules.includes("suppliers");
  if (!inventoryOn && !suppliersOn) return [];

  const [stock, choices, supplierItems] = await Promise.all([
    inventoryOn ? listInventory() : Promise.resolve([]),
    inventoryOn ? listStockChoices() : Promise.resolve<Record<string, StockChoice[]>>({}),
    suppliersOn ? listSupplierItems() : Promise.resolve([]),
  ]);
  const groups = compareParts(supplierItems);
  const sources: QuoteCostSource[] = [];
  const stockSkus = new Set<string>();

  for (const item of stock) {
    const batches = choices[item.sku] ?? [];
    if (item.onHand <= 0 || batches.length === 0) continue;
    stockSkus.add(item.sku);
    const supplierWordings = groups
      .filter((group) => group.sku === item.sku)
      .flatMap((group) => group.entries.map((entry) => descriptionKey(entry.description)));
    sources.push({
      keys: unique([descriptionKey(item.name), ...supplierWordings]),
      label: item.name,
      sku: item.sku,
      unit: item.unit,
      costCents: batches[0].unitCostCents,
      kind: "stock",
      note: `Stock: ${batches[0].label}`,
      batches,
      supplierName: "",
    });
  }

  for (const group of groups) {
    if (group.sku && stockSkus.has(group.sku)) continue; // Stock on hand wins.
    const planning = planningCost(group);
    if (!planning) continue;
    sources.push({
      keys: unique([
        ...group.entries.map((entry) => descriptionKey(entry.description)),
        ...(planning.itemName ? [descriptionKey(planning.itemName)] : []),
      ]),
      label: group.label,
      sku: group.sku,
      unit: planning.unit,
      costCents: planning.costCents,
      kind: "supplier",
      note: `${planning.supplierName} · ${planning.costDay}`,
      batches: [],
      supplierName: planning.supplierName,
    });
  }
  return sources;
}

function unique(keys: string[]): string[] {
  return [...new Set(keys.filter(Boolean))];
}
