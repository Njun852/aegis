"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireModule } from "@/lib/dal/businesses";
import {
  assertPlateFree,
  createVehicle,
  findVehicleByPlate,
  findVehicleOption,
} from "@/lib/dal/fleet";
import { createCustomer, findCustomer, findDuplicates } from "@/lib/dal/customers";
import {
  createBooking,
  getBooking,
  listBookingsForChats,
  setManualSource,
  linkBookingCustomer,
  linkBookingVehicle,
  rescheduleBooking,
  setBookingStatus,
  updateBookingDetails,
} from "@/lib/dal/bookings";
import { InputError } from "@/lib/dal/refs";
import { listJobsForBooking } from "@/lib/dal/job-orders";
import { notifyOwner } from "@/lib/dal/owner-alerts";
import { bookingText } from "@/lib/owner-alerts";
import { bookingMoveRefusal } from "@/lib/job-orders";
import { findMetaCampaign } from "@/lib/dal/ads";
import { ensureBookingLinkTokenFor, findConversation, openBookingPageSlug } from "@/lib/dal/messenger";
import { isLocalAddress, publicBase, sendStaffMessage } from "@/lib/dal/messenger-send";
import { phoneKey, sameName } from "@/lib/crm";
import { DEFAULT_INTERVAL_KM, DEFAULT_INTERVAL_MONTHS } from "@/lib/fleet";
import { BOOKING_CHANNELS, DEFAULT_STAFF_CHANNEL } from "@/lib/data/bookings";
import { HEARD_FROM, SLOT_MINUTES } from "@/lib/booking-slots";
import { parseCents } from "@/lib/format";
import type { BookingSource, BookingStatus } from "@/types";

export interface BookingFormState {
  error: string | null;
  createdRef?: string;
  /** What else the save wrote, for the confirmation: "Juan Dela Cruz added to CRM". */
  createdNote?: string;
  /** The chat already has this request; staff must say they mean another booking. */
  duplicateOf?: string;
}

/**
 * A booking typed in by staff. It asks for what the public booking page asks
 * for, and turns it into records straight away, because here staff have already
 * read what they are typing: the customer is linked or added to CRM, and the car
 * is linked or added to their cars in CRM.
 */
export async function createBookingAction(
  _previous: BookingFormState,
  formData: FormData,
): Promise<BookingFormState> {
  const business = await requireModule("bookings");
  const crm = business.modules.includes("crm");
  // Customers' cars live in CRM (Fleet was folded into it), so the car fields come with it.
  const fleet = crm;

  const text = (key: string) => String(formData.get(key) ?? "").trim();

  const customer = text("customer");
  const mobile = text("mobile");
  const service = text("service");
  const startsAt = text("startsAt");
  const heardFrom = text("heardFrom");

  if (!customer || !mobile || !service || !startsAt) {
    return { error: "Customer, mobile number, service and date are all required." };
  }
  if (phoneKey(mobile).length < 7) {
    return { error: "Enter the number the customer can be reached on." };
  }
  // Optional; when given, it must be one of the booking page's answers.
  if (heardFrom && !HEARD_FROM.includes(heardFrom)) {
    return { error: "Choose how the customer heard about us." };
  }

  const when = new Date(startsAt);
  if (Number.isNaN(when.getTime())) {
    return { error: "That date and time could not be read." };
  }

  // Which campaign the booking is credited to. From a Messenger chat it is
  // read from the stored chat here on the server, never from what the browser
  // sent, and locked. A booking typed in by hand is credited to none; staff
  // can still credit one later from the booking.
  const messengerPsid = text("messengerPsid");
  let source: BookingSource | null = null;
  if (messengerPsid) {
    const chat = await findConversation(messengerPsid);
    if (!chat) return { error: "That Messenger chat is no longer on file. Reload the inbox." };
    // One request per chat: repeated messages, or a second click, must not
    // make another unless staff say this is a separate booking.
    const already = await listBookingsForChats([messengerPsid]);
    if (already.length > 0 && text("anotherFromChat") !== "1") {
      return {
        error: `This chat already has ${already[0].ref} (${already[0].status}). Create another only if it is a separate booking.`,
        duplicateOf: already[0].ref,
      };
    }
    if (chat.campaignId) {
      source = {
        campaignId: chat.campaignId,
        campaignName: chat.campaignName ?? "",
        adId: chat.adId,
        origin: "messenger",
      };
    }
  }

  // The car, as typed. A plate already on file is that car; a new plate needs
  // a make and model to be kept.
  const plate = fleet ? text("plate").toUpperCase() : "";
  const make = fleet ? text("make") : "";
  const model = fleet ? text("model") : "";
  const yearText = fleet ? text("year") : "";
  let year: number | null = null;
  if (yearText) {
    year = Number(yearText);
    const latest = new Date().getFullYear() + 1;
    if (!Number.isInteger(year) || year < 1950 || year > latest) {
      return { error: `Year should be between 1950 and ${latest}, or left blank.` };
    }
  }
  const onFile = plate ? await findVehicleByPlate(plate) : null;
  const newCar = plate !== "" && !onFile;
  if (newCar && (!make || !model)) {
    return { error: `${plate} is not on file yet. Enter its make and model to add it.` };
  }

  // Who the booking belongs to: the customer picked from the matches, else the
  // car's owner, else someone on file with this name and number.
  const pickedRef = text("customerRef");
  let linked: Awaited<ReturnType<typeof findCustomer>> = null;
  if (pickedRef) {
    linked = await findCustomer(pickedRef);
    if (!linked) return { error: "That customer is no longer on file. Choose again." };
  }
  if (onFile) {
    // A booking for a car is its owner's.
    if (linked && linked.ref !== onFile.customerRef) {
      return {
        error: `${onFile.plate} is on file under ${onFile.ownerName || onFile.customerRef}. Pick that customer, or check the plate.`,
      };
    }
    linked ??= await findCustomer(onFile.customerRef);
  }
  if (!linked && crm) {
    const matches = await findDuplicates({ phone: mobile, email: "" });
    const same = matches.find((match) => sameName(match.name, customer));
    if (same) linked = await findCustomer(same.ref);
  }

  // The form no longer asks for a company; a booking carries the one on the
  // linked customer's record, which is edited in CRM.
  const company = linked?.company ?? "";
  const notes = [
    text("notes"),
    // A car with no plate cannot be kept in Fleet, so what was typed stays here.
    !plate && (make || model) ? `Car: ${[make, model, year ?? ""].filter(Boolean).join(" ")} (no plate given)` : "",
  ]
    .filter(Boolean)
    .join("\n");

  // Written last, once everything else has passed, so a refused booking never
  // leaves a customer or a car behind. A new car needs an owner even without
  // CRM, as it does in Fleet.
  const written: string[] = [];
  let vehicleRef = onFile?.ref ?? null;
  try {
    if (newCar) await assertPlateFree(plate);
    if (!linked && (crm || newCar)) {
      linked = await createCustomer({ name: customer, phone: mobile, company });
      written.push(`${linked.name} added to CRM`);
    }
    if (newCar && linked) {
      vehicleRef = await createVehicle({
        customerRef: linked.ref,
        plate,
        make,
        model,
        year,
        colour: "",
        odometerKm: null,
        intervalMonths: DEFAULT_INTERVAL_MONTHS,
        intervalKm: DEFAULT_INTERVAL_KM,
        notes: "",
      });
      written.push(`${plate} added to the customer's cars`);
    }
  } catch (error) {
    if (error instanceof InputError) return { error: error.message };
    throw error;
  }

  const channel = text("channel");
  const booking = await createBooking({
    customer,
    company,
    email: linked?.email ?? "",
    phone: mobile,
    service,
    startsAt: when.toISOString(),
    // Like an online request: who does it, what it is worth and how long it
    // takes are set from the booking once staff know.
    durationMinutes: SLOT_MINUTES,
    staff: "Unassigned",
    valueCents: 0,
    heardFrom,
    channel: messengerPsid ? "Messenger" : BOOKING_CHANNELS.includes(channel) ? channel : DEFAULT_STAFF_CHANNEL,
    notes,
    vehicleRef,
    customerRef: linked?.ref ?? null,
    source,
    messengerPsid: messengerPsid || null,
  });

  if (messengerPsid) {
    revalidatePath("/bookings/messenger");
    // A request from a Messenger chat is a new customer coming in from the
    // page; bookings staff type in for calls and walk-ins are not alerted.
    await notifyOwner(
      "bookings",
      `booking:${booking.ref}`,
      bookingText(business.name, booking.ref, booking.customer, `${booking.day} ${booking.time.split(" ")[0]}`, "Messenger"),
    );
  }
  if (source) revalidatePath("/ads");

  revalidatePath("/bookings");
  if (vehicleRef) revalidatePath("/crm");
  if (linked) revalidatePath("/crm");
  return { error: null, createdRef: booking.ref, createdNote: written.join(" · ") || undefined };
}

/**
 * Sets or clears a booking's manual campaign credit, for a call, walk-in or
 * untracked message. A credit that came from a Messenger chat is refused.
 */
export async function setBookingSourceAction(
  ref: string,
  campaignId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireModule("bookings");
  try {
    let source: BookingSource | null = null;
    if (campaignId) {
      const campaign = await findMetaCampaign(campaignId);
      if (!campaign) return { ok: false, error: "That campaign is no longer in the synced ad account." };
      source = { campaignId: campaign.id, campaignName: campaign.name, adId: null, origin: "manual" };
    }
    await setManualSource(ref, source);
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
  revalidatePath("/bookings");
  revalidatePath("/ads");
  return { ok: true };
}

export type ChatBookingLinkResult =
  | {
      ok: true;
      /** "/book/shop?m=Ab3dE…": the chat's own booking link. */
      path: string;
      /** The app's public address when known; otherwise the browser uses its own. */
      base: string | null;
      /** True when the link points at this computer, so a customer could not open it. */
      local: boolean;
    }
  | { ok: false; error: string };

/**
 * A booking-page link made for one Messenger chat, for staff to send in their
 * reply. A request the customer sends through it is tied to this chat on the
 * server, so it carries the ad the chat started from, as a request staff make
 * from the chat does.
 */
export async function chatBookingLinkAction(psid: string): Promise<ChatBookingLinkResult> {
  const business = await requireModule("bookings");
  const slug = await openBookingPageSlug(business.id);
  if (!slug) {
    return { ok: false, error: "The online booking page is switched off. An admin can open it in Admin → Businesses." };
  }
  const token = await ensureBookingLinkTokenFor(business.id, psid);
  if (!token) return { ok: false, error: "That Messenger chat is no longer on file. Reload the inbox." };

  const list = await headers();
  const host = list.get("x-forwarded-host") ?? list.get("host");
  const seen = host ? `${list.get("x-forwarded-proto") ?? "http"}://${host}` : null;
  const base = publicBase(seen);
  return {
    ok: true,
    path: `/book/${slug}?m=${token}`,
    base,
    local: !base || isLocalAddress(base),
  };
}

/**
 * Staff replying to a Messenger chat from the inbox, sent from the business's
 * Page. Meta decides whether the person can be messaged; its refusal comes
 * back as a sentence for the screen.
 */
export async function sendChatMessageAction(
  psid: string,
  text: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireModule("bookings");
  const result = await sendStaffMessage(psid, text);
  if (result.ok) revalidatePath("/bookings/messenger");
  return result;
}

const BOOKING_STATUSES: BookingStatus[] = ["Pending", "Confirmed", "In progress", "Completed", "Cancelled"];

/**
 * Moves a booking through its statuses. Once it has a job order, the work
 * half (In progress, Completed) is moved on the job order instead, and a
 * booking with open work cannot be cancelled from here: the refusal says
 * where to go.
 */
export async function setBookingStatusAction(
  ref: string,
  status: BookingStatus,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireModule("bookings");
  if (!BOOKING_STATUSES.includes(status)) return { ok: false, error: "Unknown booking status." };
  const refusal = bookingMoveRefusal(status, await listJobsForBooking(ref));
  if (refusal) return { ok: false, error: refusal };
  await setBookingStatus(ref, status);
  revalidatePath("/bookings");
  // Confirming or cancelling changes a campaign's Confirmed Bookings.
  revalidatePath("/ads");
  // A completed booking for a vehicle is a line in its service history.
  revalidatePath("/crm");
  return { ok: true };
}

export async function rescheduleBookingAction(
  ref: string,
  startsAt: string,
  durationMinutes: number,
): Promise<void> {
  await requireModule("bookings");

  const when = new Date(startsAt);
  if (Number.isNaN(when.getTime())) {
    throw new Error("That date and time could not be read.");
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    throw new Error("Duration must be a positive number of minutes.");
  }

  await rescheduleBooking(ref, when.toISOString(), durationMinutes);
  revalidatePath("/bookings");
  revalidatePath("/crm");
}

/**
 * Links a booking to a customer, or unlinks it with null. Returns refusals
 * rather than throwing them, so the drawer can show the reason.
 */
export async function linkBookingCustomerAction(
  ref: string,
  customerRef: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  await requireModule("bookings");
  await requireModule("crm");

  const booking = await getBooking(ref);
  if (!booking) return { ok: false, error: `${ref} is no longer on file.` };

  // A booking for a car is its owner's; relinking it would split the car's
  // history from the customer's.
  if (booking.vehicleRef) {
    return {
      ok: false,
      error: `${ref} is for vehicle ${booking.vehicleRef}, so it stays with that car's owner.`,
    };
  }

  if (customerRef) {
    const customer = await findCustomer(customerRef);
    if (!customer) return { ok: false, error: "That customer is no longer on file." };
  }

  await linkBookingCustomer(ref, customerRef);
  revalidatePath("/bookings");
  revalidatePath("/crm");
  return { ok: true };
}

type Result = { ok: true } | { ok: false; error: string };

/**
 * Who does the job, what it is worth and how long it takes. Every booking can
 * be corrected here; online requests need it, because they arrive unassigned
 * and at zero.
 */
export async function updateBookingDetailsAction(
  ref: string,
  input: { staff: string; value: string; durationMinutes: number },
): Promise<Result> {
  await requireModule("bookings");

  const staff = input.staff.trim();
  if (!staff) return { ok: false, error: "Say who the booking is assigned to." };
  const valueCents = parseCents(input.value.trim());
  if (valueCents === null) return { ok: false, error: "Value must be an amount like 240 or 240.00." };
  if (!Number.isFinite(input.durationMinutes) || input.durationMinutes <= 0 || input.durationMinutes > 24 * 60) {
    return { ok: false, error: "Duration must be a positive number of minutes." };
  }

  await updateBookingDetails(ref, { staff, valueCents, durationMinutes: Math.round(input.durationMinutes) });
  revalidatePath("/bookings");
  revalidatePath("/crm");
  return { ok: true };
}

/**
 * Makes a CRM customer from an online request's name and mobile, and links the
 * booking to it. Staff call this after reading the request; a request never
 * creates a customer by itself.
 */
export async function customerFromRequestAction(ref: string): Promise<Result> {
  await requireModule("bookings");
  await requireModule("crm");

  const booking = await getBooking(ref);
  if (!booking?.request) return { ok: false, error: `${ref} is not an online request.` };
  if (booking.customerRef) return { ok: false, error: `${ref} is already linked to ${booking.customerRef}.` };

  const customer = await createCustomer({ name: booking.customer, phone: booking.request.mobile });
  await linkBookingCustomer(ref, customer.ref);
  revalidatePath("/bookings");
  revalidatePath("/crm");
  return { ok: true };
}

/**
 * Adds the request's car to Fleet under the booking's customer, and attaches it
 * to the booking, so completing the job writes the car's service history. The
 * plate comes from staff, prefilled with what the customer typed, because a
 * vehicle cannot be kept without one.
 */
export async function vehicleFromRequestAction(ref: string, plateInput: string): Promise<Result> {
  await requireModule("bookings");
  await requireModule("crm");

  const booking = await getBooking(ref);
  if (!booking?.request) return { ok: false, error: `${ref} is not an online request.` };
  if (booking.vehicleRef) return { ok: false, error: `${ref} already has vehicle ${booking.vehicleRef}.` };
  if (!booking.customerRef) return { ok: false, error: "Link the booking to a customer first; the car will be theirs." };

  const plate = plateInput.trim().toUpperCase();
  if (!plate) return { ok: false, error: "Enter the plate number; a vehicle is kept by its plate." };

  const { make, model, year } = booking.request.vehicle;
  try {
    await assertPlateFree(plate);
    const vehicleRef = await createVehicle({
      customerRef: booking.customerRef,
      plate,
      make,
      model,
      year,
      colour: "",
      odometerKm: null,
      intervalMonths: DEFAULT_INTERVAL_MONTHS,
      intervalKm: DEFAULT_INTERVAL_KM,
      notes: "",
    });
    await linkBookingVehicle(ref, vehicleRef);
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }

  revalidatePath("/bookings");
  revalidatePath("/crm");
  return { ok: true };
}

/**
 * Attaches a car already on file. It must belong to the booking's customer:
 * a booking for a car is its owner's.
 */
export async function linkBookingVehicleAction(ref: string, vehicleRef: string): Promise<Result> {
  await requireModule("bookings");
  await requireModule("crm");

  const booking = await getBooking(ref);
  if (!booking) return { ok: false, error: `${ref} is no longer on file.` };
  if (booking.vehicleRef) return { ok: false, error: `${ref} already has vehicle ${booking.vehicleRef}.` };

  const vehicle = await findVehicleOption(vehicleRef);
  if (!vehicle) return { ok: false, error: "That vehicle is no longer on file." };
  if (booking.customerRef && booking.customerRef !== vehicle.customerRef) {
    return {
      ok: false,
      error: `${vehicle.plate} belongs to ${vehicle.ownerName || vehicle.customerRef}, not this booking's customer.`,
    };
  }

  if (!booking.customerRef) await linkBookingCustomer(ref, vehicle.customerRef);
  await linkBookingVehicle(ref, vehicle.ref);
  revalidatePath("/bookings");
  revalidatePath("/crm");
  return { ok: true };
}

