import type { BookingStatus, CustomerSummary, MonthValue } from "@/types";

/**
 * Pure helpers for CRM. Database access lives in `src/lib/dal/customers.ts`;
 * nothing here touches Mongo, so these are safe in client components and in
 * `scripts/crm-check.ts`, which asserts them.
 */

/**
 * One key per phone number however it was typed. Philippine numbers arrive as
 * "0917 123 4567", "+63 917 123 4567" or "639171234567"; all become
 * "09171234567". Empty when there are no digits, so a blank phone never
 * matches another blank phone.
 */
export function phoneKey(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.startsWith("63") && digits.length === 12) return `0${digits.slice(2)}`;
  return digits;
}

export function emailKey(email: string): string {
  return email.trim().toLowerCase();
}

/** A loose check: enough to catch a name typed into the email box, not RFC 5322. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isEmailComplete(email: string): boolean {
  return EMAIL.test(email);
}

/** Seven digits is the shortest number CRM keeps: a landline without its area code. */
export function isPhoneComplete(phone: string): boolean {
  return phone.replace(/\D/g, "").length >= 7;
}

// ---- Who a job order is for ----------------------------------------------------

function nameKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, " ");
}

/** "juan  dela cruz" and "Juan Dela Cruz" are the same person for matching. */
export function sameName(left: string, right: string): boolean {
  return nameKey(left) === nameKey(right);
}

/**
 * What people write where a name goes when there is none. Compared with
 * everything but letters and digits removed, so "N/A" and "Walk-in" are caught.
 */
const PLACEHOLDER_NAMES = new Set([
  "na",
  "none",
  "noname",
  "nil",
  "null",
  "unknown",
  "tba",
  "tbd",
  "customer",
  "newcustomer",
  "walkin",
  "walkincustomer",
  "walkinclient",
  "client",
  "guest",
  "cash",
  "cashcustomer",
  "cashsales",
  "sir",
  "maam",
  "madam",
  "mr",
  "mrs",
  "ms",
  "xxx",
]);

/** A name with at least two letters that is not a stand-in for one. */
export function isRealName(name: string): boolean {
  const key = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  return (key.match(/\p{L}/gu) ?? []).length >= 2 && !PLACEHOLDER_NAMES.has(key);
}

/** Who a job order is for, as it would read in CRM. */
export interface JobParty {
  name: string;
  company: string;
  phone: string;
  email: string;
  /** Only the company was given, so the company is the customer. */
  companyOnly: boolean;
}

/**
 * The customer a Bill To names, or null when it names nobody real. A phone or
 * email CRM would refuse is left out: the record could not be saved again
 * there, and matching on "TBA" would join strangers.
 */
export function jobParty(billTo: { name: string; company: string; phone: string; email: string }): JobParty | null {
  const company = isRealName(billTo.company) ? billTo.company.trim() : "";
  const person = isRealName(billTo.name) ? billTo.name.trim() : "";
  const name = person || company;
  if (!name) return null;
  const phone = billTo.phone.trim();
  const email = billTo.email.trim();
  return {
    name,
    company,
    phone: isPhoneComplete(phone) ? phone : "",
    email: isEmailComplete(email) ? email : "",
    companyOnly: !person,
  };
}

/** The fields of a stored customer that matching reads. */
export interface MatchableCustomer {
  ref: string;
  name: string;
  phone: string;
  email: string;
  company?: string;
}

export interface JobCustomerMatch<T> {
  match: T | null;
  /** What tied them together, in words: "same name and phone". */
  reason: string | null;
  /** Not matched, but sharing a phone, email or name: for a person to look at. */
  alike: { customer: T; reason: string }[];
}

/**
 * The customer on file a job order is for, under the rule a staff booking
 * already links by: a shared phone or email is only a question (families and
 * small firms share both), and becomes a match when the name is the same too.
 * A name alone never matches, since two customers can share one; it needs a
 * record tying that customer to this job (`vouched`: the car's owner, the
 * booking's customer, whoever an earlier job on this plate was for), or the
 * same company with no different phone or email.
 */
export function matchJobCustomer<T extends MatchableCustomer>(
  party: JobParty,
  customers: T[],
  vouched: ReadonlySet<string> = new Set(),
): JobCustomerMatch<T> {
  const phone = phoneKey(party.phone);
  const email = emailKey(party.email);

  const rows = customers.map((customer) => {
    const theirPhone = isPhoneComplete(customer.phone) ? phoneKey(customer.phone) : "";
    const theirEmail = emailKey(customer.email);
    const theirCompany = customer.company?.trim() ?? "";
    const sameCompany = theirCompany !== "" && party.company !== "" && sameName(theirCompany, party.company);
    return {
      customer,
      named: sameName(customer.name, party.name),
      sameCompany,
      noCompany: theirCompany === "",
      phone: phone !== "" && theirPhone === phone,
      email: email !== "" && theirEmail === email,
      conflict:
        (phone !== "" && theirPhone !== "" && theirPhone !== phone) ||
        (email !== "" && theirEmail !== "" && theirEmail !== email),
    };
  });
  type Row = (typeof rows)[number];
  const contact = (row: Row) => row.phone || row.email;
  const shared = (row: Row) => (row.phone && row.email ? "phone and email" : row.phone ? "phone" : "email");
  const known = (row: Row) => vouched.has(row.customer.ref);
  const found = (row: Row, reason: string): JobCustomerMatch<T> => ({ match: row.customer, reason, alike: [] });
  /** Two that fit equally well are nobody's: picking one would be a guess. */
  const only = (list: Row[]) => (list.length === 1 ? list[0] : null);

  // The same name and number twice is one person on file twice, so the first does.
  const byContact = rows.filter((row) => row.named && contact(row));
  const best = byContact.find((row) => row.phone && row.email) ?? byContact.find(known) ?? byContact[0];
  if (best) return found(best, `same name and ${shared(best)}`);

  const tied = only(rows.filter((row) => row.named && known(row)));
  if (tied) return found(tied, "same name on this car or booking");

  const firm = only(
    rows.filter((row) => row.named && !row.conflict && (row.sameCompany || (party.companyOnly && row.noCompany))),
  );
  if (firm) return found(firm, party.companyOnly ? "same company" : "same name and company");

  // A job for a company alone can be for the one contact CRM keeps under it.
  if (party.companyOnly) {
    const person = only(rows.filter((row) => row.sameCompany && (contact(row) || known(row))));
    if (person) {
      return found(person, contact(person) ? `same company and ${shared(person)}` : "same company on this car or booking");
    }
  }

  const alike = rows
    .filter((row) => contact(row) || row.named)
    .map((row) => ({ customer: row.customer, reason: contact(row) ? `same ${shared(row)}` : "same name" }));
  return { match: null, reason: null, alike };
}

// ---- The list ------------------------------------------------------------------

/** Seen in the window when any linked booking, other than a cancelled one, falls inside it. */
export const ACTIVE_WINDOW_DAYS = 90;

/**
 * Booked value per calendar month for the twelve months ending with `today`'s,
 * oldest first. Cancelled bookings are left out, as the ledger voids them.
 * Months with nothing booked are kept at zero so the chart has no gaps.
 */
export function monthlyBookedValue(
  bookings: { startsAt: string; valueCents: number; status: BookingStatus }[],
  today: Date,
): MonthValue[] {
  const months: MonthValue[] = [];
  for (let back = 11; back >= 0; back -= 1) {
    const month = new Date(today.getFullYear(), today.getMonth() - back, 1);
    months.push({
      key: monthKey(month),
      label: month.toLocaleDateString("en-US", { month: "short" }),
      valueCents: 0,
    });
  }

  const byKey = new Map(months.map((month) => [month.key, month]));
  for (const booking of bookings) {
    if (booking.status === "Cancelled") continue;
    const bucket = byKey.get(monthKey(new Date(booking.startsAt)));
    if (bucket) bucket.valueCents += booking.valueCents;
  }
  return months;
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function filterCustomers(customers: CustomerSummary[], search: string): CustomerSummary[] {
  const term = search.trim().toLowerCase();
  if (!term) return customers;
  const digits = phoneKey(search);
  return customers.filter(
    (customer) =>
      customer.name.toLowerCase().includes(term) ||
      customer.company.toLowerCase().includes(term) ||
      customer.email.toLowerCase().includes(term) ||
      customer.ref.toLowerCase().includes(term) ||
      (digits.length >= 3 && phoneKey(customer.phone).includes(digits)),
  );
}

/**
 * Most recently active first; customers with no bookings yet follow, newest
 * record first, so someone just added is easy to find.
 */
export function sortByActivity(customers: CustomerSummary[]): CustomerSummary[] {
  return [...customers].sort((a, b) => {
    if (a.lastActivityAt && b.lastActivityAt) return b.lastActivityAt.localeCompare(a.lastActivityAt);
    if (a.lastActivityAt) return -1;
    if (b.lastActivityAt) return 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

/** Seen within the active window: a linked booking in the last 90 days or booked ahead. */
export function isRecentlyActive(customer: CustomerSummary, today: Date): boolean {
  if (!customer.lastActivityAt) return false;
  const since = today.getTime() - ACTIVE_WINDOW_DAYS * 86_400_000;
  return new Date(customer.lastActivityAt).getTime() >= since;
}

export function isNewThisMonth(customer: CustomerSummary, today: Date): boolean {
  const created = new Date(customer.createdAt);
  return created.getFullYear() === today.getFullYear() && created.getMonth() === today.getMonth();
}
