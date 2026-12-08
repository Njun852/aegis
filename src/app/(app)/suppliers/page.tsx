import { redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { SuppliersWorkspace, type SuppliersTab } from "@/components/suppliers/suppliers-workspace";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { STALE_COST_DAYS, compareParts, comparisonId } from "@/lib/suppliers";
import { listPriceItemUses } from "@/lib/dal/job-orders";
import { listOrders, listReceipts, listRestockSuggestions } from "@/lib/dal/purchasing";
import { listPriceItems, readQuotationSettings } from "@/lib/dal/quotations";
import {
  listCostChanges,
  listImportCandidates,
  listInventoryOptions,
  listSupplierItems,
  listSupplierSummaries,
} from "@/lib/dal/suppliers";

const TABS: SuppliersTab[] = ["suppliers", "prices", "changes", "orders", "receipts"];

export default async function SuppliersPage(props: PageProps<"/suppliers">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // Guarded here as well as in the sidebar, so the route stays locked when it
  // is reached by URL.
  if (!business.modules.includes("suppliers")) {
    return <ModulePage moduleKey="suppliers" />;
  }

  const params = await props.searchParams;
  const tab = TABS.find((entry) => entry === params.tab) ?? "suppliers";
  const openRef = typeof params.supplier === "string" ? params.supplier : null;
  const inventoryEnabled = business.modules.includes("inventory");
  // The price list (selling prices and the jobs each line went on) is the
  // Quotations module's, so it shows only where the person can see Quotations.
  const quotesEnabled = business.modules.includes("quotes");
  const priceTab = tab === "prices" && quotesEnabled;
  const now = new Date();

  const [suppliers, items, changes, inventory, candidates, orders, receipts, restock, priceItems, priceUses, quoteSettings] =
    await Promise.all([
      listSupplierSummaries(),
      listSupplierItems(now),
      listCostChanges(120, now),
      inventoryEnabled ? listInventoryOptions() : Promise.resolve([]),
      inventoryEnabled ? listImportCandidates() : Promise.resolve([]),
      listOrders(),
      tab === "receipts" ? listReceipts() : Promise.resolve([]),
      // Only the orders tab offers restocking, and it reads all of Inventory.
      inventoryEnabled && tab === "orders" ? listRestockSuggestions() : Promise.resolve([]),
      // The price list reads every job order, so only when its tab is open.
      priceTab ? listPriceItems() : Promise.resolve([]),
      priceTab ? listPriceItemUses() : Promise.resolve({}),
      priceTab ? readQuotationSettings() : Promise.resolve(null),
    ]);

  // The tiles are counted here from every part and change; the lists
  // themselves go only to the tab or drawer that shows them. A supplier's
  // drawer needs its own parts and every other supplier's price for the same.
  const stats = {
    partsPriced: compareParts(items).length,
    costsUp30: changes.filter((change) => (change.changePercent ?? 0) > 0 && now.getTime() - Date.parse(change.at) < 30 * 86_400_000).length,
    staleCosts: items.filter((item) => item.costAgeDays > STALE_COST_DAYS).length,
  };
  const compared = new Set(items.filter((item) => item.supplierRef === openRef).map(comparisonId));
  const sentItems = tab === "prices" ? items : items.filter((item) => compared.has(comparisonId(item)));

  return (
    <SuppliersWorkspace
      suppliers={suppliers}
      stats={stats}
      items={sentItems}
      changes={tab === "changes" ? changes : []}
      inventory={inventory}
      candidates={candidates}
      orders={orders}
      receipts={receipts}
      restock={restock}
      inventoryEnabled={inventoryEnabled}
      priceItems={priceItems}
      priceUses={priceUses}
      markupPercent={quoteSettings?.markupPercent ?? 0}
      quotesEnabled={quotesEnabled}
      crmEnabled={business.modules.includes("crm")}
      tab={tab}
      openRef={openRef}
    />
  );
}
