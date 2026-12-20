import { redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { QuotationsWorkspace, type QuotationsTab } from "@/components/quotations/quotations-workspace";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { listJobOrderSummaries, listPriceItemUses } from "@/lib/dal/job-orders";
import { listVehicleOptions } from "@/lib/dal/fleet";
import { listPriceItems, listQuotationSummaries, listScans, readQuotationSettings } from "@/lib/dal/quotations";
import { listBookingOptions, withCars } from "./load-editor";

const TABS: QuotationsTab[] = ["quotations", "bookings", "jobs", "scans", "prices"];

export default async function QuotationsPage(props: PageProps<"/quotations">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // Guarded here as well as in the sidebar, so the route stays locked when it
  // is reached by URL.
  if (!business.modules.includes("quotes")) {
    return <ModulePage moduleKey="quotes" />;
  }

  const requested = (await props.searchParams).tab;
  // The price list lives on the Suppliers screen beside the supplier costs
  // (25 Nov 2026); Quotations keeps it only for a business without Suppliers.
  const priceListOnSuppliers = business.modules.includes("suppliers");
  if (requested === "prices" && priceListOnSuppliers) redirect("/suppliers?tab=prices");
  const bookingsEnabled = business.modules.includes("bookings");
  if (requested === "bookings" && !bookingsEnabled) redirect("/quotations");
  const tab = TABS.find((entry) => entry === requested) ?? "quotations";
  const [quotations, jobOrders, priceItems, settings, scans, priceUses, bookings, vehicles] = await Promise.all([
    listQuotationSummaries(),
    listJobOrderSummaries(),
    listPriceItems(),
    readQuotationSettings(),
    // The history reads every scan's trail, so only when it is looked at.
    tab === "scans" ? listScans() : Promise.resolve([]),
    // Where each price list line was used: only for the Price list tab.
    tab === "prices" ? listPriceItemUses() : Promise.resolve({}),
    // The bookings a quotation can be made from: only for the From booking tab.
    tab === "bookings" ? listBookingOptions({ bookingRef: null }) : Promise.resolve([]),
    tab === "bookings" && business.modules.includes("crm") ? listVehicleOptions() : Promise.resolve([]),
  ]);

  return (
    <QuotationsWorkspace
      quotations={quotations}
      jobOrders={jobOrders}
      priceItems={priceItems}
      scans={scans}
      bookings={withCars(bookings, vehicles)}
      showBookings={bookingsEnabled}
      priceUses={priceUses}
      settings={settings}
      tab={tab}
      businessName={business.name}
      showPriceList={!priceListOnSuppliers}
    />
  );
}
