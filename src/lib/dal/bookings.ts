import "server-only";

import { CONFIRMED_STATUSES, formatDay, formatDuration, formatMoney, formatTimeRange } from "@/lib/bookings";
import { dateKeyOf } from "@/lib/booking-calendar";
import { assignMissingCodes, ensureBookingIndexes, newBookingCode } from "./booking-codes";
import { logBookingEvent } from "./booking-history";
import { findCustomer } from "./customers";
import { findVehicleOption, syncBookingService } from "./fleet";
import { postEntry, setEntryStatus } from "./ledger";
import { tenantScope } from "./tenant";
import { verifySession } from "./session";
import type {
  Booking,
  BookingDocument,
  BookingInput,
  BookingSource,
  BookingStatus,
  CampaignBooking,
} from "@/types";
import { InputError } from "./refs";

const COLLECTION = "bookings";

/**
 * Bookings are tenant-owned, so every call here goes through `tenantScope` —
 * the wrapper merges the active business into the filter and stamps it onto
 * inserts, which is what keeps one business out of another's book.
 */
async function bookings() {
  return tenantScope<BookingDocument>(COLLECTION);
}

/**
 * Display strings are derived once, here on the server. Deriving them in the
 * client instead would format against the visitor's timezone and mismatch the
 * server-rendered HTML.
 */
function toBooking(doc: BookingDocument): Booking {
  return {
    ref: doc.ref,
    code: doc.code ?? doc.request?.code ?? "",
    businessId: doc.businessId,
    customer: doc.customer,
    company: doc.company,
    email: doc.email,
    phone: doc.phone ?? "",
    service: doc.service,
    startsAt: doc.startsAt.toISOString(),
    durationMinutes: doc.durationMinutes,
    dateKey: dateKeyOf(doc.startsAt),
    day: formatDay(doc.startsAt),
    time: formatTimeRange(doc.startsAt, doc.durationMinutes),
    duration: formatDuration(doc.durationMinutes),
    staff: doc.staff,
    valueCents: doc.valueCents,
    status: doc.status,
    channel: doc.channel,
    notes: doc.notes,
    vehicleRef: doc.vehicleRef ?? null,
    customerRef: doc.customerRef ?? null,
    // The stored lookup key and timestamp stay on the server.
    request: doc.request
      ? {
          code: doc.request.code,
          mobile: doc.request.mobile,
          heardFrom: doc.request.heardFrom,
          vehicle: doc.request.vehicle,
        }
      : null,
    source: doc.source ?? null,
    heardFrom: doc.heardFrom ?? doc.request?.heardFrom ?? "",
    messengerPsid: doc.messengerPsid ?? null,
    createdAt: (doc.createdAt ?? doc.startsAt).toISOString(),
    createdKey: dateKeyOf(doc.createdAt ?? doc.startsAt),
  };
}

/**
 * The whole book for the active business. Filtering by range, status and search
 * happens in the client so typing in the search box does not round-trip; the
 * tenant boundary is enforced here, which is the part that must not be client
 * side. Bookings made before codes are given theirs here, so every one listed
 * has a code to be found by.
 */
export async function listBookings(): Promise<Booking[]> {
  const collection = await bookings();
  const docs = await assignMissingCodes(await collection.find().sort({ startsAt: 1 }).toArray());
  return docs.map(toBooking);
}

/** Raw documents, for the ledger reconciler. Still tenant-scoped. */
export async function listBookingDocuments(): Promise<BookingDocument[]> {
  const collection = await bookings();
  return collection.find().sort({ startsAt: 1 }).toArray();
}

/**
 * Mirrors one booking into the ledger. Revenue is recognised at creation, so a
 * booking posts as soon as it exists; only a cancellation voids it.
 */
async function syncLedger(booking: Booking): Promise<void> {
  await postEntry({
    source: "bookings",
    sourceRef: booking.ref,
    occurredAt: new Date(booking.startsAt),
    amountCents: booking.valueCents,
    description: `${booking.service} · ${booking.customer}`,
    status: booking.status === "Cancelled" ? "void" : "recognised",
  });
}

export async function getBooking(ref: string): Promise<Booking | null> {
  const collection = await bookings();
  const doc = await collection.findOne({ ref });
  return doc ? toBooking(doc) : null;
}

/**
 * Refs are per-business and sequential. Two simultaneous creates could race for
 * the same number; the unique index on `{ businessId, ref }` turns that into a
 * write error rather than a duplicate, and this retries.
 */
async function nextRef(): Promise<string> {
  const collection = await bookings();
  const [latest] = await collection
    .find()
    .sort({ ref: -1 })
    .limit(1)
    .toArray();

  const current = latest ? Number(latest.ref.replace(/\D/g, "")) : 8240;
  return `BK-${current + 1}`;
}

export async function createBooking(input: BookingInput): Promise<Booking> {
  const collection = await bookings();
  await ensureBookingIndexes();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ref = await nextRef();
    try {
      await collection.insertOne({
        ref,
        code: newBookingCode(),
        customer: input.customer,
        company: input.company,
        email: input.email,
        ...(input.phone ? { phone: input.phone } : {}),
        service: input.service,
        startsAt: new Date(input.startsAt),
        durationMinutes: input.durationMinutes,
        staff: input.staff,
        valueCents: input.valueCents,
        // New bookings start unconfirmed; staff confirm from the drawer.
        status: "Pending",
        channel: input.channel,
        notes: input.notes,
        ...(input.vehicleRef ? { vehicleRef: input.vehicleRef } : {}),
        ...(input.customerRef ? { customerRef: input.customerRef } : {}),
        ...(input.source ? { source: input.source } : {}),
        ...(input.heardFrom ? { heardFrom: input.heardFrom } : {}),
        ...(input.messengerPsid ? { messengerPsid: input.messengerPsid } : {}),
        createdAt: new Date(),
      });

      const created = await getBooking(ref);
      // The insert succeeded, so a missing read is a fault to surface, not a
      // reason to loop — retrying here would insert the booking a second time
      // under the next ref.
      if (!created) {
        throw new Error(`Booking ${ref} was written but could not be read back.`);
      }

      await syncLedger(created);
      await logBookingEvent(ref, "created", `Booking made via ${created.channel} for ${slotLabel(created)}.`);
      return created;
    } catch (error) {
      const duplicate =
        typeof error === "object" &&
        error !== null &&
        (error as { code?: number }).code === 11000;
      if (!duplicate) throw error;
      // Someone else took this ref (or, very rarely, this code) — take the next one.
    }
  }

  throw new Error("Could not allocate a booking reference; please retry.");
}

/**
 * A booking still open for this car within a day or so of `when`: the job a
 * past service typed into Fleet would otherwise record a second time.
 */
export async function findOpenBookingNear(vehicleRef: string, when: Date): Promise<Booking | null> {
  const collection = await bookings();
  const window = 36 * 3_600_000;
  const doc = await collection.findOne({
    vehicleRef,
    status: { $in: ["Pending", "Confirmed", "In progress"] },
    startsAt: { $gte: new Date(when.getTime() - window), $lt: new Date(when.getTime() + window) },
  });
  return doc ? toBooking(doc) : null;
}

/** One customer's bookings, newest first, for the CRM profile. */
export async function listBookingsForCustomer(customerRef: string): Promise<Booking[]> {
  const collection = await bookings();
  const docs = await collection.find({ customerRef }).sort({ startsAt: -1 }).toArray();
  return docs.map(toBooking);
}

export interface CustomerBookingTotals {
  bookingCount: number;
  bookedValueCents: number;
  lastActivityAt: Date | null;
  lastVisitAt: Date | null;
}

/**
 * What each customer's linked bookings add up to, for the CRM list. A cancelled
 * booking still counts as a booking but adds no value and is not activity: it
 * did not happen.
 */
export async function totalBookingsByCustomer(): Promise<Map<string, CustomerBookingTotals>> {
  const collection = await bookings();
  const rows = await collection
    .aggregate([
      { $match: { customerRef: { $type: "string" } } },
      {
        $group: {
          _id: "$customerRef",
          bookingCount: { $sum: 1 },
          bookedValueCents: {
            $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 0, "$valueCents"] },
          },
          lastActivityAt: {
            $max: { $cond: [{ $eq: ["$status", "Cancelled"] }, null, "$startsAt"] },
          },
          lastVisitAt: {
            $max: { $cond: [{ $eq: ["$status", "Completed"] }, "$startsAt", null] },
          },
        },
      },
    ])
    .toArray();

  return new Map(
    rows.map((row) => [
      String(row._id),
      {
        bookingCount: Number(row.bookingCount),
        bookedValueCents: Number(row.bookedValueCents),
        lastActivityAt: row.lastActivityAt ?? null,
        lastVisitAt: row.lastVisitAt ?? null,
      },
    ]),
  );
}

/** "Aug 24, 2026 · 09:00 – 09:45", how a history line names an appointment. */
function slotLabel(booking: Booking): string {
  return `${booking.day}, ${new Date(booking.startsAt).getFullYear()} · ${booking.time}`;
}

/**
 * What the work is worth and how long it takes. Online requests arrive at
 * zero, so staff set these when they review one; the
 * ledger entry follows the new value. `why` is added to the history line when
 * the change came from another record, such as an approved quotation.
 */
export async function updateBookingDetails(
  ref: string,
  details: { valueCents: number; durationMinutes: number },
  why?: string,
): Promise<void> {
  const collection = await bookings();
  const before = await getBooking(ref);
  const result = await collection.updateOne({ ref }, { $set: details });
  if (result.matchedCount === 0) throw new Error(`Booking ${ref} is no longer on file.`);
  const updated = await getBooking(ref);
  if (!updated) return;
  await syncLedger(updated);

  const changes = before
    ? [
        before.valueCents !== updated.valueCents &&
          `Value changed from ${formatMoney(before.valueCents)} to ${formatMoney(updated.valueCents)}`,
        before.durationMinutes !== updated.durationMinutes &&
          `Duration changed from ${before.duration} to ${updated.duration}`,
      ].filter(Boolean)
    : [];
  if (changes.length > 0) {
    await logBookingEvent(ref, "details", `${changes.join("; ")}${why ? ` (${why})` : ""}.`);
  }
}

/**
 * Attaches a vehicle to a booking after the fact, for an online request whose
 * car staff have just added to Fleet. A completed booking gets its history
 * line at once.
 */
export async function linkBookingVehicle(ref: string, vehicleRef: string): Promise<void> {
  const collection = await bookings();
  const result = await collection.updateOne({ ref }, { $set: { vehicleRef } });
  if (result.matchedCount === 0) throw new Error(`Booking ${ref} is no longer on file.`);
  const linked = await getBooking(ref);
  if (linked) await syncBookingService(linked);
  const vehicle = await findVehicleOption(vehicleRef);
  await logBookingEvent(
    ref,
    "vehicle",
    `Vehicle attached: ${vehicle ? `${vehicle.plate} · ${vehicle.label}` : vehicleRef}.`,
  );
}

/** Sets or clears which customer a booking belongs to. */
export async function linkBookingCustomer(
  ref: string,
  customerRef: string | null,
): Promise<void> {
  const collection = await bookings();
  const before = await getBooking(ref);
  const result = await collection.updateOne(
    { ref },
    customerRef ? { $set: { customerRef } } : { $unset: { customerRef: "" } },
  );
  if (result.matchedCount === 0) throw new Error(`Booking ${ref} is no longer on file.`);
  if (before?.customerRef === customerRef) return;

  const named = customerRef ?? before?.customerRef;
  const customer = named ? await findCustomer(named) : null;
  const label = customer ? `${customer.name} (${customer.ref})` : named;
  await logBookingEvent(
    ref,
    "customer",
    customerRef ? `Linked to customer ${label}.` : `Unlinked from customer ${label}.`,
  );
}

/**
 * Moves a booking to a status. `auto` is a move its quotation or job order
 * makes: it goes ahead only from the status it was worked out from, so it
 * never overwrites a change (a cancellation, say) made a moment before, and
 * `why` is added to the history line. False when it did not go ahead.
 */
export async function setBookingStatus(
  ref: string,
  status: BookingStatus,
  auto?: { from: BookingStatus; why: string },
): Promise<boolean> {
  const collection = await bookings();
  const before = await getBooking(ref);
  const result = await collection.updateOne({ ref, ...(auto ? { status: auto.from } : {}) }, { $set: { status } });
  if (auto && result.matchedCount === 0) return false;

  // Cancelling voids the sale; every other status still counts as recognised.
  await setEntryStatus(
    "bookings",
    ref,
    status === "Cancelled" ? "void" : "recognised",
  );

  // Completing a booking for a vehicle writes its service history line;
  // moving it off Completed takes the line away again.
  const changed = await getBooking(ref);
  if (changed) await syncBookingService(changed);
  if (before && before.status !== status) {
    await logBookingEvent(ref, "status", `Status changed from ${before.status} to ${status}${auto ? ` (${auto.why})` : ""}.`);
  }
  return true;
}

export async function rescheduleBooking(
  ref: string,
  startsAt: string,
  durationMinutes: number,
): Promise<void> {
  const collection = await bookings();
  const before = await getBooking(ref);
  await collection.updateOne(
    { ref },
    { $set: { startsAt: new Date(startsAt), durationMinutes } },
  );

  // Moving the appointment moves which period the revenue belongs to.
  const moved = await getBooking(ref);
  if (moved) {
    await syncLedger(moved);
    // A completed booking's history line is dated by the booking, so it moves too.
    await syncBookingService(moved);
    if (before && slotLabel(before) !== slotLabel(moved)) {
      await logBookingEvent(ref, "rescheduled", `Moved from ${slotLabel(before)} to ${slotLabel(moved)}.`);
    }
  }
}

/** Which business the current request is scoped to — handy for page headers. */
// ---- Ad attribution -------------------------------------------------------------

function madeBetween(from: Date | null, to: Date | null) {
  const createdAt: Record<string, Date> = {};
  if (from) createdAt.$gte = from;
  if (to) createdAt.$lt = to;
  return from || to ? { createdAt } : {};
}

/**
 * Confirmed bookings per campaign, made within the window. The window is the
 * one Meta's spend covers (`windowForRange`), so Cost per Booking divides
 * like by like. A booking is counted on the day it was made, not the day of
 * the appointment, so it lands in the same period as the spend that won it.
 */
export async function countConfirmedByCampaign(
  from: Date | null,
  to: Date | null,
): Promise<Record<string, number>> {
  const collection = await bookings();
  const rows = await collection
    .aggregate([
      {
        $match: {
          "source.campaignId": { $exists: true, $ne: "" },
          status: { $in: CONFIRMED_STATUSES },
          ...madeBetween(from, to),
        },
      },
      { $group: { _id: "$source.campaignId", count: { $sum: 1 } } },
    ])
    .toArray();
  return Object.fromEntries(rows.map((row) => [String(row._id), Number(row.count)]));
}

/** Confirmed bookings made in the window that no campaign is credited with. */
export async function countUncreditedConfirmed(from: Date | null, to: Date | null): Promise<number> {
  const collection = await bookings();
  return collection.countDocuments({
    $or: [{ source: { $exists: false } }, { source: null }],
    status: { $in: CONFIRMED_STATUSES },
    ...madeBetween(from, to),
  });
}

/**
 * Every booking credited to a campaign and made in the window, counted or not,
 * so the owner can audit each campaign's number: the drill-down shows which
 * ones count and why the others do not.
 */
export async function listCampaignBookings(from: Date | null, to: Date | null): Promise<CampaignBooking[]> {
  const collection = await bookings();
  const docs = await collection
    .find({ "source.campaignId": { $exists: true, $ne: "" }, ...madeBetween(from, to) })
    .sort({ createdAt: -1 })
    .limit(1000)
    .toArray();
  return docs.map((doc) => ({
    ref: doc.ref,
    campaignId: doc.source!.campaignId,
    customer: doc.customer,
    service: doc.service,
    status: doc.status,
    counted: CONFIRMED_STATUSES.includes(doc.status),
    origin: doc.source!.origin,
    madeDay: formatDay(doc.createdAt ?? doc.startsAt),
  }));
}

/** Bookings made from these Messenger chats, for the inbox and the duplicate guard. */
export async function listBookingsForChats(psids: string[]): Promise<Booking[]> {
  if (psids.length === 0) return [];
  const collection = await bookings();
  const docs = await collection.find({ messengerPsid: { $in: psids } }).sort({ createdAt: -1 }).toArray();
  return docs.map(toBooking);
}

/**
 * Corrects a manual campaign credit. A credit that came from a Messenger chat
 * is the record of which ad brought the customer in, and is refused here: the
 * checklist requires it to stay as it was.
 */
export async function setManualSource(ref: string, source: BookingSource | null): Promise<void> {
  const collection = await bookings();
  const doc = await collection.findOne({ ref });
  if (!doc) throw new InputError(`${ref} is no longer on file.`);
  if (doc.source?.origin === "messenger") {
    throw new InputError("This booking's campaign came from the Messenger chat and stays as it is.");
  }
  await collection.updateOne({ ref }, source ? { $set: { source } } : { $unset: { source: "" } });
  if ((doc.source?.campaignId ?? null) !== (source?.campaignId ?? null)) {
    await logBookingEvent(
      ref,
      "source",
      source ? `Credited to the ad campaign ${source.campaignName}.` : "No longer credited to an ad campaign.",
    );
  }
}

export async function activeBusinessId(): Promise<string> {
  const { activeBusinessId: id } = await verifySession();
  return id;
}
