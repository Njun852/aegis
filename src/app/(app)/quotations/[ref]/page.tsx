import { notFound, redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { QuoteEditor } from "@/components/quotations/quote-editor";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { findJobOrder } from "@/lib/dal/job-orders";
import { saleRecorded } from "@/lib/job-orders";
import { findPhotoView, findQuotation, listQuoteEvents, listRevisionSummaries } from "@/lib/dal/quotations";
import { loadEditorData } from "../load-editor";

export default async function QuotationPage(props: PageProps<"/quotations/[ref]">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!business.modules.includes("quotes")) return <ModulePage moduleKey="quotes" />;

  const { ref } = await props.params;
  const quoteRef = decodeURIComponent(ref);
  const reading = findQuotation(quoteRef);
  const [quotation, data, revisions, events] = await Promise.all([
    reading,
    loadEditorData(business, reading.then((found) => ({ bookingRef: found?.bookingRef ?? null, quotationRef: quoteRef }))),
    listRevisionSummaries(quoteRef),
    listQuoteEvents(quoteRef),
  ]);
  if (!quotation) notFound();
  const [photo, job] = await Promise.all([
    quotation.photoRef ? findPhotoView(quotation.photoRef) : Promise.resolve(null),
    quotation.jobOrderRef ? findJobOrder(quotation.jobOrderRef) : Promise.resolve(null),
  ]);

  return (
    <QuoteEditor
      key={`${quotation.ref}-${quotation.revision}`}
      quotation={quotation}
      photo={photo}
      revisions={revisions}
      events={events}
      jobOrderCancelled={job?.status === "Cancelled"}
      jobOrderSale={job && saleRecorded(job) ? job.invoiceRef : null}
      {...data}
    />
  );
}
