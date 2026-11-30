import "server-only";

import { formatDay } from "@/lib/format";
import { getDb } from "./db";
import { verifySession } from "./session";
import { tenantScope } from "./tenant";
import { findUserById } from "./users";
import type { Booking, BookingEventDocument, BookingEventKind, BookingHistory } from "@/types";

/**
 * What happened to each booking, who did it and when. Append-only, and each
 * line is written after the change it describes.
 */

const COLLECTION = "bookingEvents";

const bookingEvents = () => tenantScope<BookingEventDocument>(COLLECTION);

/** Adds a line to a booking's history, by the signed-in person. */
export async function logBookingEvent(
  bookingRef: string,
  kind: BookingEventKind,
  detail: string,
): Promise<void> {
  const { userId } = await verifySession();
  const user = await findUserById(userId);
  const collection = await bookingEvents();
  await collection.insertOne({
    bookingRef,
    kind,
    detail,
    by: { userId, name: user?.name || user?.username || "Unknown user" },
    at: new Date(),
  });
}

/**
 * The one line written with nobody signed in: a request from the public
 * booking page. The business id comes from the page's link, as it does for the
 * booking itself.
 */
export async function logCustomerRequest(businessId: string, bookingRef: string, at: Date): Promise<void> {
  const db = await getDb();
  await db.collection<BookingEventDocument>(COLLECTION).insertOne({
    businessId,
    bookingRef,
    kind: "created",
    detail: "Booking requested on the online booking page.",
    by: { userId: "", name: "Customer" },
    at,
  });
}

/** "Aug 28, 2026 · 16:40" */
function stampOf(date: Date): string {
  const at = date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: false });
  return `${formatDay(date)}, ${date.getFullYear()} · ${at}`;
}

/**
 * Every booking's history by ref, newest first. A booking made before history
 * was kept has only the date it was made, and is marked incomplete so the
 * screen can say so rather than look as if nothing ever happened to it.
 */
export async function listBookingHistories(
  bookings: Booking[],
): Promise<Record<string, BookingHistory>> {
  const collection = await bookingEvents();
  const docs = await collection.find().sort({ at: -1 }).toArray();

  const histories: Record<string, BookingHistory> = Object.fromEntries(
    bookings.map((booking) => [booking.ref, { events: [], complete: false }]),
  );
  for (const doc of docs) {
    const history = histories[doc.bookingRef];
    if (!history) continue;
    history.events.push({ kind: doc.kind, detail: doc.detail, by: doc.by.name, at: stampOf(doc.at) });
    if (doc.kind === "created") history.complete = true;
  }
  for (const booking of bookings) {
    const history = histories[booking.ref];
    if (history.complete) continue;
    history.events.push({
      kind: "created",
      detail: booking.request
        ? "Booking requested on the online booking page."
        : `Booking made via ${booking.channel}.`,
      by: "",
      at: stampOf(new Date(booking.createdAt)),
    });
  }
  return histories;
}
