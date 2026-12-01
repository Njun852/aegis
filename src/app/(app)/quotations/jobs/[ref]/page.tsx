import { notFound, redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { JobOrderView } from "@/components/quotations/job-order-view";
import { isModuleEnabled } from "@/lib/businesses";
import { getBooking } from "@/lib/dal/bookings";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { costingOfJob } from "@/lib/dal/costing";
import { listAccountSummaries } from "@/lib/dal/finance-accounts";
import { listFeeRules } from "@/lib/dal/finance-fees";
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
  const costingEnabled = business.modules.includes("costing");
  // Finishing records its sale in Finance, so it is offered to those who may enter one.
  const finishable = isModuleEnabled(business, "finance") && jobOrder.status !== "Cancelled" && !jobOrder.invoiceRef;
  const [photo, events, suppliers, costing, jobChoices, accounts, feeRules] = await Promise.all([
    photoRef ? findPhotoView(photoRef) : Promise.resolve(null),
    listJobOrderEvents(jobOrder.ref),
    business.modules.includes("suppliers") || costingEnabled ? listSupplierSummaries() : Promise.resolve([]),
    costingEnabled ? costingOfJob(jobOrder.ref) : Promise.resolve(null),
    costingEnabled ? listJobChoices() : Promise.resolve([]),
    finishable ? listAccountSummaries() : Promise.resolve([]),
    finishable ? listFeeRules() : Promise.resolve([]),
  ]);

  return (
    <JobOrderView
      jobOrder={jobOrder}
      booking={linked ? { ref: linked.ref, status: linked.status } : null}
      inventoryEnabled={business.modules.includes("inventory")}
      photo={photo}
      events={events}
      costing={costing}
      jobChoices={jobChoices}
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
