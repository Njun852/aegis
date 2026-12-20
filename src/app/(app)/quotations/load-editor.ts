import "server-only";

import { bookingOption, bookingQuoteRefusal, standingQuote } from "@/lib/booking-flow";
import { listBookings } from "@/lib/dal/bookings";
import { listCustomers } from "@/lib/dal/customers";
import { listVehicleOptions } from "@/lib/dal/fleet";
import { listCostSources } from "@/lib/dal/quote-costing";
import { listJobsByBooking } from "@/lib/dal/job-orders";
import { isMailboxConfigured } from "@/lib/dal/mailbox";
import { listPriceItems, listQuotationsByBooking, readQuotationSettings } from "@/lib/dal/quotations";
import { addDays, manilaDateKey } from "@/lib/quotations";
import { keepsCosting } from "@/lib/businesses";
import type { Business, QuoteBookingOption, VehicleOption } from "@/types";

/** How far back the booking picker reaches. Older work is rarely quoted. */
const BOOKING_PICKER_DAYS = 120;

/** What the page is about: the booking to list whatever its age or status, and the quotation being edited. */
export interface EditorSubject {
  bookingRef: string | null;
  quotationRef?: string;
}

/**
 * Bookings worth quoting: still open, recent or ahead, nearest to today
 * first, with the ones already quoted last. The subject's own is always
 * there. For the From booking tab and the Booking field of a quotation.
 */
export async function listBookingOptions(subject: EditorSubject): Promise<QuoteBookingOption[]> {
  const now = Date.now();
  const since = now - BOOKING_PICKER_DAYS * 86_400_000;
  const [bookings, quotes, jobs] = await Promise.all([listBookings(), listQuotationsByBooking(), listJobsByBooking()]);
  const away = (startsAt: string) => Math.abs(new Date(startsAt).getTime() - now);
  return bookings
    .filter(
      (booking) =>
        booking.ref === subject.bookingRef || (!bookingQuoteRefusal(booking) && new Date(booking.startsAt).getTime() >= since),
    )
    .sort((a, b) => away(a.startsAt) - away(b.startsAt))
    .map((booking) => {
      // The quotation being edited does not count against its own booking.
      const others = (quotes[booking.ref] ?? []).filter((quote) => quote.ref !== subject.quotationRef);
      return bookingOption(booking, standingQuote(others, jobs[booking.ref] ?? []));
    })
    .sort((a, b) => Number(a.quotedAs !== null) - Number(b.quotedAs !== null));
}

/** With the linked car's own plate and model, where a booking has one. */
export function withCars(bookings: QuoteBookingOption[], vehicles: VehicleOption[]): QuoteBookingOption[] {
  return bookings.map((booking) => {
    const car = booking.vehicleRef ? vehicles.find((entry) => entry.ref === booking.vehicleRef) : undefined;
    return car ? { ...booking, plate: car.plate, makeModel: car.label } : booking;
  });
}

/** What the editor needs besides the quotation itself, shared by the new and edit routes. */
export async function loadEditorData(business: Business, subject: EditorSubject | Promise<EditorSubject>) {
  const crmEnabled = business.modules.includes("crm");
  const carsEnabled = business.modules.includes("crm");
  const bookingsEnabled = business.modules.includes("bookings");
  const [settings, priceItems, customers, vehicles, bookings, mailConnected, costSources] = await Promise.all([
    readQuotationSettings(),
    listPriceItems(),
    crmEnabled ? listCustomers() : Promise.resolve([]),
    carsEnabled ? listVehicleOptions() : Promise.resolve([]),
    bookingsEnabled ? listBookingOptions(await subject) : Promise.resolve([]),
    isMailboxConfigured(),
    listCostSources(business),
  ]);
  const quoteDate = manilaDateKey(new Date());
  return {
    settings,
    priceItems,
    costSources,
    customers,
    vehicles,
    bookings: withCars(bookings, vehicles),
    bookingsEnabled,
    costsNeeded: keepsCosting(business),
    crmEnabled,
    carsEnabled,
    mailConnected,
    businessName: business.name,
    defaults: { quoteDate, validUntil: addDays(quoteDate, settings.validDays), notes: settings.notes },
  };
}
