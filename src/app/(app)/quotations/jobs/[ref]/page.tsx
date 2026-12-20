import { notFound, redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { JobOrderView } from "@/components/quotations/job-order-view";
import { isModuleEnabled, keepsCosting } from "@/lib/businesses";
import { getBooking } from "@/lib/dal/bookings";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { costingOfJob } from "@/lib/dal/costing";
import { listAccountSummaries } from "@/lib/dal/finance-accounts";
import { listJobBills } from "@/lib/dal/finance-bills";
import { listFeeRules } from "@/lib/dal/finance-fees";
import { listStockChoices } from "@/lib/dal/inventory";
import { findJobOrder, listJobChoices, listJobOrderEvents } from "@/lib/dal/job-orders";
import { findPhotoView, findQuotation } from "@/lib/dal/quotations";
import { listSupplierSummaries } from "@/lib/dal/suppliers";
import { manilaDateKey } from "@/lib/quotations";

export default async function JobOrderPage(props: PageProps<"/quotations/jobs/[ref]">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!business.modules.includes("quotes")) return <ModulePage moduleKey="quotes" />;

  const { ref } = await props.params;
  const jobOrder = await findJobOrder(decodeURIComponent(ref));
  if (!jobOrder) notFound();

  // The booking follows this job order, so its status is shown beside it.
  const linked =
    jobOrder.bookingRef && business.modules.includes("bookings") ? await getBooking(jobOrder.bookingRef) : null;

  // The scan it was read from; job orders made before they kept it find it on their quotation.
  const photoRef = jobOrder.photoRef ?? (await findQuotation(jobOrder.quotationRef))?.photoRef ?? null;
  // Suppliers to suggest where each part was bought, when the business keeps them.
  const costingEnabled = keepsCosting(business);
  // Finishing records its sale in Finance, so it is offered to those who may enter one.
  const financeEnabled = isModuleEnabled(business, "finance");
  const finishable = financeEnabled && jobOrder.status !== "Cancelled" && !jobOrder.invoiceRef;
  // What its waiting parts can be taken from.
  const waitingSkus =
    business.modules.includes("inventory") && jobOrder.status !== "Cancelled"
      ? jobOrder.lines.flatMap((line) => (line.stockState === "waiting" && line.sku ? [line.sku] : []))
      : [];
  const [stockChoices, photo, events, suppliers, costing, jobChoices, accounts, feeRules, bills] = await Promise.all([
    listStockChoices(waitingSkus),
    photoRef ? findPhotoView(photoRef) : Promise.resolve(null),
    listJobOrderEvents(jobOrder.ref),
    business.modules.includes("suppliers") || costingEnabled ? listSupplierSummaries() : Promise.resolve([]),
    costingEnabled ? costingOfJob(jobOrder.ref) : Promise.resolve(null),
    costingEnabled ? listJobChoices() : Promise.resolve([]),
    finishable ? listAccountSummaries() : Promise.resolve([]),
    finishable ? listFeeRules() : Promise.resolve([]),
    // A finished or cancelled job's parts are still owed for.
    financeEnabled ? listJobBills(jobOrder.ref) : Promise.resolve([]),
  ]);

  return (
    <JobOrderView
      jobOrder={jobOrder}
      booking={linked ? { ref: linked.ref, status: linked.status } : null}
      inventoryEnabled={business.modules.includes("inventory")}
      stockChoices={stockChoices}
      photo={photo}
      events={events}
      costing={costing}
      costingLink={business.modules.includes("costing")}
      jobChoices={jobChoices}
      bills={bills}
      finishing={
        finishable
          ? {
              accounts: accounts
                .filter((account) => account.active)
                .map(({ ref, type, name, institution }) => ({ ref, type, name, institution })),
              feeRules,
            }
          : null
      }
      todayKey={manilaDateKey(new Date())}
      suppliers={suppliers
        .filter((supplier) => supplier.active)
        .map((supplier) => ({
          ref: supplier.ref,
          name: supplier.name,
          detail: [supplier.contactPerson, supplier.phone, supplier.terms].filter(Boolean).join(" · "),
        }))}
    />
  );
}
