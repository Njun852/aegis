import { normaliseCode } from "@/lib/booking-slots";
import { phoneKey } from "@/lib/crm";
import { plateKey, vehicleLabel } from "@/lib/fleet";
import { activeJobs, type BookingJob } from "@/lib/job-orders";
import { manilaDateKey, quoteLabel } from "@/lib/quotations";
import type { Booking, BookingQuoteLink, BookingStatus, Customer, QuoteBookingOption, QuoteBillTo, VehicleOption } from "@/types";

/**
 * A booking follows its work (20 Dec 2026): Confirmed once it has a quotation,
 * In progress once it has a job order, Completed once the job order is
 * finished. Pure, so the server, the new quotation form and
 * `scripts/quote-check.ts` agree.
 *
 * It only ever moves forward by itself. Staff can still move a booking by
 * hand, and a quotation deleted or a job order cancelled later leaves it
 * where it is, for them to decide.
 */

const ORDER: BookingStatus[] = ["Pending", "Confirmed", "In progress", "Completed"];

/**
 * The status the work on a booking has reached, or null when there is none.
 * With several job orders it is Completed only when every one still standing
 * is finished; cancelled ones do not count.
 */
export function statusFromWork(quoted: boolean, jobs: BookingJob[]): BookingStatus | null {
  const active = activeJobs(jobs);
  if (active.length > 0) return active.every((job) => job.status === "Completed") ? "Completed" : "In progress";
  return quoted ? "Confirmed" : null;
}

/** The status a booking should move to now, or null to leave it. Never backwards, and never out of Cancelled. */
export function nextBookingStatus(current: BookingStatus, reached: BookingStatus | null): BookingStatus | null {
  if (reached === null || current === "Cancelled") return null;
  return ORDER.indexOf(reached) > ORDER.indexOf(current) ? reached : null;
}

/** Why a quotation may not be started for this booking, or null when it may. */
export function bookingQuoteRefusal(booking: { ref: string; status: BookingStatus }): string | null {
  if (booking.status === "Cancelled") return `${booking.ref} was cancelled. Reopen it in Bookings first, or leave the quotation unlinked.`;
  if (booking.status === "Completed") return `${booking.ref} is already completed. Reopen it in Bookings first, or leave the quotation unlinked.`;
  return null;
}

/**
 * The quotation already standing for a booking, or null. One the customer
 * declined, or whose job order was cancelled, is over, so the booking can be
 * quoted again.
 */
export function standingQuote(quotes: BookingQuoteLink[], jobs: BookingJob[]): BookingQuoteLink | null {
  const cancelled = new Set(jobs.filter((job) => job.status === "Cancelled").map((job) => job.ref));
  return quotes.find((quote) => quote.status !== "Declined" && !(quote.jobOrderRef && cancelled.has(quote.jobOrderRef))) ?? null;
}

/** A booking as Quotations lists it, with its `standingQuote`. */
export function bookingOption(booking: Booking, quote: BookingQuoteLink | null): QuoteBookingOption {
  const car = booking.request?.vehicle;
  return {
    ref: booking.ref,
    code: booking.code,
    customer: booking.customer || booking.company || "No name",
    company: booking.company,
    service: booking.service,
    startsAt: booking.startsAt,
    day: booking.day,
    time: booking.time,
    status: booking.status,
    customerRef: booking.customerRef,
    vehicleRef: booking.vehicleRef,
    email: booking.email,
    phone: booking.phone || booking.request?.mobile || "",
    plate: car?.plate ?? "",
    makeModel: car ? vehicleLabel(car) : "",
    notes: booking.notes.slice(0, 300),
    quotedAs: quote ? quoteLabel(quote) : null,
    quotedRef: quote?.ref ?? null,
  };
}

/** Whether a search names this booking: the customer, service, car, number, code, day or mobile. */
export function bookingMatches(booking: QuoteBookingOption, search: string): boolean {
  const term = search.trim().toLowerCase();
  if (!term) return true;
  const digits = phoneKey(term);
  const code = normaliseCode(term);
  const plate = plateKey(term);
  return (
    [booking.customer, booking.company, booking.service, booking.makeModel, booking.ref, booking.day].some((text) =>
      text.toLowerCase().includes(term),
    ) ||
    (plate.length >= 2 && plateKey(booking.plate).includes(plate)) ||
    (code.length >= 4 && booking.code.startsWith(code)) ||
    (digits.length >= 4 && phoneKey(booking.phone).includes(digits))
  );
}

export interface BookingGroup {
  label: "Today" | "Coming up" | "Earlier";
  bookings: QuoteBookingOption[];
}

/** The bookings by day in Manila: today's, then the next ones soonest first, then the past ones latest first. Empty groups are left out. */
export function groupByDay(bookings: QuoteBookingOption[], now: Date): BookingGroup[] {
  const today = manilaDateKey(now);
  const soonest = [...bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const dayOf = (booking: QuoteBookingOption) => manilaDateKey(new Date(booking.startsAt));
  const groups: BookingGroup[] = [
    { label: "Today", bookings: soonest.filter((booking) => dayOf(booking) === today) },
    { label: "Coming up", bookings: soonest.filter((booking) => dayOf(booking) > today) },
    { label: "Earlier", bookings: soonest.filter((booking) => dayOf(booking) < today).reverse() },
  ];
  return groups.filter((group) => group.bookings.length > 0);
}

/** What a quotation started from a booking is filled in with. */
export interface QuoteStart {
  bookingRef: string;
  billTo: QuoteBillTo;
  vehicleRef: string | null;
  plate: string;
  makeModel: string;
}

/** The booking's details, taking the customer's and the car's own records where it is linked to them. */
export function quoteStartFrom(
  booking: QuoteBookingOption,
  customers: Pick<Customer, "ref" | "name" | "company" | "phone" | "email">[],
  vehicles: Pick<VehicleOption, "ref" | "plate" | "label">[],
): QuoteStart {
  const customer = customers.find((entry) => entry.ref === booking.customerRef);
  const car = vehicles.find((entry) => entry.ref === booking.vehicleRef);
  return {
    bookingRef: booking.ref,
    billTo: {
      customerRef: customer?.ref ?? null,
      name: customer?.name ?? booking.customer,
      company: customer?.company || booking.company,
      address: "",
      phone: customer?.phone || booking.phone,
      email: customer?.email || booking.email,
    },
    vehicleRef: car?.ref ?? null,
    plate: car?.plate ?? booking.plate,
    makeModel: car?.label ?? booking.makeModel,
  };
}

/** The parts of the form a booking fills in, besides its lines. */
export type StartFields = Pick<QuoteStart, "billTo" | "vehicleRef" | "plate" | "makeModel">;

/**
 * The form after a booking is picked, or taken off again (`start` null). It
 * fills only what is still blank or was filled by the booking picked before,
 * so nothing typed by hand is lost and no one else's details are left behind.
 */
export function fillFromBooking(current: StartFields, start: QuoteStart | null, last: QuoteStart | null): StartFields {
  // Named one by one, so a caller passing its whole form gets only these back.
  const { billTo, vehicleRef, plate, makeModel } = current;
  const next: StartFields = { billTo, vehicleRef, plate, makeModel };
  const sameCustomer = last !== null && (Object.keys(last.billTo) as (keyof QuoteBillTo)[]).every((key) => billTo[key] === last.billTo[key]);
  const noCustomer = !billTo.customerRef && !billTo.name.trim() && !billTo.company.trim();
  if (sameCustomer) next.billTo = start?.billTo ?? { customerRef: null, name: "", company: "", address: "", phone: "", email: "" };
  else if (start && noCustomer) {
    next.billTo = {
      ...start.billTo,
      address: billTo.address,
      phone: billTo.phone.trim() || start.billTo.phone,
      email: billTo.email.trim() || start.billTo.email,
    };
  }

  const sameCar =
    last !== null && vehicleRef === last.vehicleRef && plate === last.plate && makeModel === last.makeModel;
  const noCar = !vehicleRef && !plate.trim() && !makeModel.trim();
  if (sameCar || (start && noCar)) {
    next.vehicleRef = start?.vehicleRef ?? null;
    next.plate = start?.plate ?? "";
    next.makeModel = start?.makeModel ?? "";
  }
  return next;
}
