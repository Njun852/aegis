import "server-only";

import { revalidatePath } from "next/cache";
import { nextBookingStatus, statusFromWork } from "@/lib/booking-flow";
import { activeJobs } from "@/lib/job-orders";
import { logBookingEvent } from "./booking-history";
import { getBooking, setBookingStatus } from "./bookings";
import { syncBookingService } from "./fleet";
import { listJobsForBooking } from "./job-orders";
import { hasQuotationForBooking } from "./quotations";

/**
 * Moves a booking on as its quotation and job order are made and finished.
 * Nobody is emailed or texted: no status change sends the customer anything.
 *
 * Kept apart from `./bookings.ts` so that file does not import quotations and
 * job orders, as `./job-service.ts` is from `./job-orders.ts`.
 */

/** The screens a booking's status shows on: the book, the ads' Confirmed Bookings, the car's history, the dashboard. */
function refreshBooking() {
  for (const path of ["/bookings", "/ads", "/crm", "/dashboard"]) revalidatePath(path);
}

/**
 * Brings a booking up to what its work has reached, and says so for the
 * toast; null when it stays as it is. `why` goes into its history. Never
 * throws: the quotation or job order is already saved, and must not read as
 * failed because the booking could not follow.
 */
export async function advanceBooking(bookingRef: string, why: string): Promise<string | null> {
  try {
    const [booking, quoted, jobs] = await Promise.all([
      getBooking(bookingRef),
      hasQuotationForBooking(bookingRef),
      listJobsForBooking(bookingRef),
    ]);
    if (!booking) return null;
    const next = nextBookingStatus(booking.status, statusFromWork(quoted, jobs));
    if (next && (await setBookingStatus(bookingRef, next, { from: booking.status, why }))) {
      refreshBooking();
      return `Booking ${bookingRef} is now ${next}.`;
    }
    // Completed by hand before its job order was finished: the car's history keeps the job order's line only.
    if (booking.status === "Completed") await syncBookingService(booking);
    return null;
  } catch (error) {
    console.error(`[booking-flow] ${bookingRef} could not follow its work`, error);
    return `Booking ${bookingRef} could not be updated. Set its status in Bookings.`;
  }
}

/**
 * One of its job orders was cancelled. Its others may now all be finished,
 * which completes it; with none left it stays where it is.
 */
export async function bookingAfterCancel(bookingRef: string, jobOrderRef: string): Promise<string | null> {
  const others = activeJobs(await listJobsForBooking(bookingRef));
  const moved = others.length ? await advanceBooking(bookingRef, `job order ${jobOrderRef} cancelled`) : null;
  return moved ?? leaveBooking(bookingRef, `Job order ${jobOrderRef} was cancelled`);
}

/**
 * Its quotation was deleted or its job order cancelled: the booking stays
 * where it is, and its history says why it may need moving by hand.
 */
export async function leaveBooking(bookingRef: string, what: string): Promise<string | null> {
  try {
    const booking = await getBooking(bookingRef);
    if (!booking || booking.status === "Cancelled") return null;
    await logBookingEvent(bookingRef, "details", `${what}. The booking stays ${booking.status}.`);
    refreshBooking();
    return `Booking ${bookingRef} stays ${booking.status}.`;
  } catch (error) {
    console.error(`[booking-flow] ${bookingRef} could not be noted`, error);
    return null;
  }
}
