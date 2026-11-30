import { BOOKING_STATUS_STYLES } from "@/lib/data/bookings";
import { normaliseCode } from "./booking-slots";
import type {
  Booking,
  BookingRange,
  BookingStatus,
  BookingStatusFilter,
} from "@/types";

/**
 * Pure helpers over bookings the server already loaded and tenant-scoped.
 * Database access lives in `src/lib/dal/bookings.ts` — nothing here touches
 * Mongo, so these are safe in client components.
 */

export function getStatusStyle(status: BookingStatus) {
  return BOOKING_STATUS_STYLES[status];
}

/** Both formatters moved to `src/lib/format.ts` once Inventory needed them too. */
export { formatDay, formatMoney } from "./format";

/**
 * A booking staff have confirmed, and that still stands. Only these count as
 * Confirmed Bookings for Cost per Booking: a request nobody has confirmed, or a
 * booking later cancelled, is not a booking the ads paid for.
 */
export const CONFIRMED_STATUSES: BookingStatus[] = ["Confirmed", "In progress", "Completed"];

export function isConfirmed(status: BookingStatus): boolean {
  return CONFIRMED_STATUSES.includes(status);
}

export function formatDuration(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours} ${hours === 1 ? "hr" : "hrs"}`;
  }
  return `${minutes} min`;
}

export function formatTimeRange(start: Date, minutes: number) {
  const end = new Date(start.getTime() + minutes * 60_000);
  const at = (date: Date) =>
    date.toLocaleTimeString("en-US", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  return `${at(start)} – ${at(end)}`;
}

/** Midnight-to-midnight bounds, so a booking later today is still "today". */
function startOfDay(date: Date) {
  const copy = new Date(date);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function addDays(date: Date, days: number) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

/** `null` means unbounded — every booking qualifies. */
export function rangeBounds(
  range: BookingRange,
  today: Date,
): { from: Date; to: Date } | null {
  if (range === "All time") return null;

  const start = startOfDay(today);
  if (range === "Past 30 days") {
    return { from: addDays(start, -30), to: addDays(start, 1) };
  }
  if (range === "Next 30 days") {
    return { from: start, to: addDays(start, 31) };
  }
  return { from: start, to: addDays(start, 7) };
}

/** Below this, a term is as likely a name or a service as the start of a code. */
const CODE_TERM_LENGTH = 4;

/**
 * Whether what was typed names this booking by its code ("AB7K-3Q9P", with or
 * without the dash, or its first half) or its ref ("BK-8241" or "8241").
 */
export function matchesCode(booking: Pick<Booking, "code" | "ref">, search: string): boolean {
  const term = normaliseCode(search);
  if (term.length < CODE_TERM_LENGTH) return false;
  const ref = normaliseCode(booking.ref);
  return booking.code.startsWith(term) || ref === term || ref.replace(/\D/g, "") === term;
}

export interface BookingFilter {
  range: BookingRange;
  today: Date;
  status?: BookingStatusFilter;
  search?: string;
}

/**
 * Bookings in the window and status that match the search. One named by its
 * code or ref is always found, whatever its date or status: someone reading out
 * a code should not have to know which window the booking falls in.
 */
export function filterBookings(
  bookings: Booking[],
  { range, today, status = "All", search = "" }: BookingFilter,
) {
  const bounds = rangeBounds(range, today);
  const term = search.trim().toLowerCase();

  return bookings.filter((booking) => {
    if (matchesCode(booking, term)) return true;
    if (bounds) {
      const startsAt = new Date(booking.startsAt);
      if (startsAt < bounds.from || startsAt >= bounds.to) return false;
    }
    if (status !== "All" && booking.status !== status) return false;
    if (!term) return true;
    return (
      booking.customer.toLowerCase().includes(term) ||
      booking.service.toLowerCase().includes(term) ||
      booking.ref.toLowerCase().includes(term) ||
      booking.company.toLowerCase().includes(term) ||
      booking.staff.toLowerCase().includes(term)
    );
  });
}

export function countByStatus(bookings: Booking[], status: BookingStatusFilter) {
  if (status === "All") return bookings.length;
  return bookings.filter((booking) => booking.status === status).length;
}

export function countOnDay(bookings: Booking[], day: Date) {
  const target = startOfDay(day).getTime();
  return bookings.filter(
    (booking) => startOfDay(new Date(booking.startsAt)).getTime() === target,
  ).length;
}

/**
 * Revenue is recognised the moment the booking is created, not when it is paid.
 * Cancelled bookings are the one exception: the sale is voided, so it drops out
 * of the total. This rule lives here and in the equivalent Mongo aggregation in
 * `src/lib/dal/bookings.ts` — change both together.
 */
export function recognisedRevenueCents(bookings: Booking[]) {
  return bookings
    .filter((booking) => booking.status !== "Cancelled")
    .reduce((total, booking) => total + booking.valueCents, 0);
}

