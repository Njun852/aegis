import { redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { isAiConfigured } from "@/lib/ai/client";
import { bookingQuoteRefusal, quoteStartFrom } from "@/lib/booking-flow";
import { QuoteEditor } from "@/components/quotations/quote-editor";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { loadEditorData } from "../load-editor";

/** `/quotations/new?booking=BK-8241` starts the quotation for that booking, its customer and its car. */
export default async function NewQuotationPage(props: PageProps<"/quotations/new">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!business.modules.includes("quotes")) return <ModulePage moduleKey="quotes" />;

  const requested = (await props.searchParams).booking;
  const bookingRef = typeof requested === "string" ? requested.slice(0, 20) : null;
  const data = await loadEditorData(business, { bookingRef });
  const booking = data.bookings.find((entry) => entry.ref === bookingRef && !bookingQuoteRefusal(entry));
  const prefill = booking ? quoteStartFrom(booking, data.customers, data.vehicles) : null;

  return (
    <QuoteEditor
      quotation={null}
      photo={null}
      aiConfigured={isAiConfigured()}
      revisions={[]}
      events={[]}
      {...data}
      // Picked on the From booking tab; the form needs only that one.
      bookings={booking ? [booking] : []}
      defaults={{ ...data.defaults, prefill }}
    />
  );
}
