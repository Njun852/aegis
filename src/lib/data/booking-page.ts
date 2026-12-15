/**
 * Indexes bookings and the public booking page rely on, kept in one place so
 * `scripts/seed.ts` (a fresh database), `scripts/booking-page-check.ts` and the
 * app itself (an existing one) create the same set.
 *
 * The unique ones are partial: only the documents that have the field are held
 * to it, so bookings without a code yet and businesses without a page are left
 * alone.
 */
export interface BookingPageIndex {
  collection: "bookings" | "bookingEvents" | "businesses" | "messengerConversations";
  keys: Record<string, 1 | -1>;
  options?: { unique?: boolean; partialFilterExpression?: Record<string, unknown> };
}

export const BOOKING_PAGE_INDEXES: BookingPageIndex[] = [
  // A code, with the customer's mobile, is how a request is retrieved; two
  // requests at one business must never share one.
  {
    collection: "bookings",
    keys: { businessId: 1, "request.code": 1 },
    options: { unique: true, partialFilterExpression: { "request.code": { $type: "string" } } },
  },
  // Every booking's own code, however it was made.
  {
    collection: "bookings",
    keys: { businessId: 1, code: 1 },
    options: { unique: true, partialFilterExpression: { code: { $type: "string" } } },
  },
  // One booking's history, newest first.
  { collection: "bookingEvents", keys: { businessId: 1, bookingRef: 1, at: -1 } },
  // The Messenger inbox and the one-request-per-chat guard look bookings up by chat.
  { collection: "bookings", keys: { businessId: 1, messengerPsid: 1 } },
  // Confirmed bookings per campaign over a reporting window, for Cost per Booking.
  { collection: "bookings", keys: { businessId: 1, "source.campaignId": 1, createdAt: 1 } },
  // A Messenger chat's own booking link resolves to exactly one chat.
  {
    collection: "messengerConversations",
    keys: { businessId: 1, bookingLinkToken: 1 },
    options: { unique: true, partialFilterExpression: { bookingLinkToken: { $type: "string" } } },
  },
  // One business per public link.
  {
    collection: "businesses",
    keys: { "onlineBooking.slug": 1 },
    options: { unique: true, partialFilterExpression: { "onlineBooking.slug": { $type: "string" } } },
  },
];

/** Link names that would read as part of the app rather than a business. */
export const RESERVED_SLUGS = ["admin", "api", "book", "login", "new", "status", "test", "aegis"];
