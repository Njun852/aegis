import { redirect } from "next/navigation";
import { BookingsWorkspace } from "@/components/bookings/bookings-workspace";
import { ModulePage } from "@/components/modules/module-page";
import { readActiveMetaAdsStatus } from "@/lib/dal/ad-account";
import { listMetaCampaignOptions } from "@/lib/dal/ads";
import { listBookingHistories } from "@/lib/dal/booking-history";
import { listBookings } from "@/lib/dal/bookings";
import { listConversations } from "@/lib/dal/messenger";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { findDuplicates, listCustomers } from "@/lib/dal/customers";
import { findVehicleByPlate, listVehicleOptions } from "@/lib/dal/fleet";
import { listJobsByBooking } from "@/lib/dal/job-orders";
import { listQuotationsByBooking } from "@/lib/dal/quotations";
import { dateKeyOf } from "@/lib/booking-calendar";
import type { Booking, RequestMatches } from "@/types";

/**
 * For each online request still waiting to be linked, the customer and car
 * already on file that its mobile and plate match. Staff decide; nothing is
 * linked here.
 */
async function matchRequests(
  bookings: Booking[],
  { crm, fleet }: { crm: boolean; fleet: boolean },
): Promise<Record<string, RequestMatches>> {
  const open = bookings.filter(
    (booking) => booking.request && (!booking.customerRef || !booking.vehicleRef),
  );
  const entries = await Promise.all(
    open.map(async (booking) => {
      const request = booking.request!;
      const [customers, vehicle] = await Promise.all([
        crm && !booking.customerRef
          ? findDuplicates({ phone: request.mobile, email: "" })
          : Promise.resolve([]),
        fleet && !booking.vehicleRef && request.vehicle.plate
          ? findVehicleByPlate(request.vehicle.plate)
          : Promise.resolve(null),
      ]);
      return [booking.ref, { customers, vehicle }] as const;
    }),
  );
  return Object.fromEntries(entries);
}

export default async function BookingsPage(props: PageProps<"/bookings">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // A business without the module gets the locked explainer, so the route is
  // guarded even when it is reached by URL rather than the sidebar.
  if (!business.modules.includes("bookings")) {
    return <ModulePage moduleKey="bookings" />;
  }

  const [bookings, vehicles, customers, campaigns, meta, quoteLinks, jobLinks] = await Promise.all([
    listBookings(),
    // Empty without Fleet, which hides the Vehicle field.
    business.modules.includes("crm") ? listVehicleOptions() : Promise.resolve([]),
    // Null without CRM, which hides the customer picker and the link control.
    business.modules.includes("crm") ? listCustomers() : Promise.resolve(null),
    // Empty without a connected ad account: only real campaigns may be credited.
    listMetaCampaignOptions(),
    readActiveMetaAdsStatus(),
    // Null without Quotations, which hides the drawer's quotation row.
    business.modules.includes("quotes") ? listQuotationsByBooking() : Promise.resolve(null),
    // Read even with Quotations off: job orders already made still own their bookings' work.
    listJobsByBooking(),
  ]);
  // The inbox exists once a Page is connected; the count is chats nobody has
  // made a booking from yet.
  const chatsWaiting = meta.pageId
    ? (await listConversations()).filter((chat) => chat.bookings.length === 0).length
    : null;

  const opened = (await props.searchParams).booking;
  const today = new Date();
  const [requestMatches, histories] = await Promise.all([
    matchRequests(bookings, {
      crm: business.modules.includes("crm"),
      fleet: business.modules.includes("crm"),
    }),
    listBookingHistories(bookings),
  ]);

  return (
    <BookingsWorkspace
      bookings={bookings}
      vehicles={vehicles}
      customers={customers}
      carsEnabled={business.modules.includes("crm")}
      requestMatches={requestMatches}
      todayIso={today.toISOString()}
      todayKey={dateKeyOf(today)}
      campaigns={campaigns}
      chatsWaiting={chatsWaiting}
      initialOpenRef={typeof opened === "string" ? opened : null}
      quoteLinks={quoteLinks}
      jobLinks={jobLinks}
      histories={histories}
    />
  );
}
