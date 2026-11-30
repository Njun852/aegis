/**
 * CRM rehearsal.
 *
 *   npm run crm:check
 *
 * Part one proves the matching and the arithmetic: that one phone number typed
 * three ways is one key, that booked value lands in the right month with
 * cancellations left out, and which customer on file a new job order is for.
 *
 * Part two makes sure the CRM indexes exist on the configured database (a
 * no-op when they already do), then proves the duplicate lookup the New
 * customer form relies on finds a customer by either key and only within its
 * own business. It writes only under a throwaway business id and removes
 * everything it wrote.
 *
 * What this does not reach: the DAL functions need a signed-in session, so
 * linking bookings and the profile itself are checked in the browser.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import {
  emailKey,
  isPhoneComplete,
  isRealName,
  jobParty,
  matchJobCustomer,
  monthlyBookedValue,
  phoneKey,
  sameName,
  type JobParty,
  type MatchableCustomer,
} from "@/lib/crm";
import { CRM_INDEXES } from "@/lib/data/crm";

// ---- Part one: matching and arithmetic --------------------------------------

assert.equal(phoneKey("0917 123 4567"), "09171234567");
assert.equal(phoneKey("+63 917 123 4567"), "09171234567");
assert.equal(phoneKey("639171234567"), "09171234567");
assert.equal(phoneKey("0917-123-4567"), phoneKey("+63 (917) 123 4567"));
assert.equal(phoneKey("(082) 221 0000"), "0822210000", "a landline keeps its own digits");
assert.equal(phoneKey(""), "", "no phone is no key, so blanks never match each other");
assert.equal(emailKey("  Juan@Example.COM "), "juan@example.com");

const today = new Date(2026, 8, 28, 12); // Sep 28, 2026
const at = (year: number, month: number, date: number) =>
  new Date(year, month - 1, date, 12).toISOString();

const months = monthlyBookedValue(
  [
    { startsAt: at(2026, 9, 1), valueCents: 10_000, status: "Completed" },
    { startsAt: at(2026, 9, 30), valueCents: 5_000, status: "Pending" },
    { startsAt: at(2026, 9, 15), valueCents: 99_999, status: "Cancelled" },
    { startsAt: at(2025, 10, 1), valueCents: 2_000, status: "Completed" },
    { startsAt: at(2025, 9, 30), valueCents: 7_000, status: "Completed" },
    { startsAt: at(2026, 11, 2), valueCents: 3_000, status: "Confirmed" },
  ],
  today,
);

assert.equal(months.length, 12, "always twelve months, empty ones included");
assert.equal(months[0].key, "2025-10", "oldest first, starting eleven months back");
assert.equal(months[11].key, "2026-09", "ending with the current month");
assert.equal(months[11].valueCents, 15_000, "a month's bookings add up; cancelled ones do not");
assert.equal(months[0].valueCents, 2_000);
assert.equal(
  months.reduce((sum, month) => sum + month.valueCents, 0),
  17_000,
  "bookings outside the twelve months, before or after, are left out",
);

console.log("✓ phone and email keys, monthly booked value");

// ---- Who a job order is for -------------------------------------------------

assert.ok(sameName("juan  dela cruz ", "Juan Dela Cruz"));
for (const blank of ["", "  ", "-", "N/A", "n.a.", "Walk-in", "WALK IN CUSTOMER", "Customer", "Cash", "TBA", "123", "?", "J"]) {
  assert.equal(isRealName(blank), false, `"${blank}" is nobody's name`);
}
for (const real of ["Juan", "Ng", "Peña", "Cash Reyes", "3M Philippines", "Ana Cliente"]) {
  assert.equal(isRealName(real), true, `"${real}" is a name`);
}
assert.ok(isPhoneComplete("(082) 221 0000") && !isPhoneComplete("221"));

const party = (name: string, fields: Partial<Omit<JobParty, "name" | "companyOnly">> = {}): JobParty => {
  const found = jobParty({ name, company: "", phone: "", email: "", ...fields });
  assert.ok(found, `${name || fields.company} is a customer`);
  return found;
};
assert.equal(jobParty({ name: "Walk-in", company: "", phone: "0917 123 4567", email: "" }), null, "a phone with no name makes no record");
assert.equal(party("Walk-in", { company: "Acme Corp" }).name, "Acme Corp", "a company alone is the customer");
assert.equal(party("Juan", { phone: "TBA" }).phone, "", "a phone CRM would refuse is left out");
assert.equal(party("Juan", { email: "none" }).email, "", "and so is an email");

const onFile = (ref: string, name: string, fields: Partial<MatchableCustomer> = {}): MatchableCustomer => ({
  ref,
  name,
  phone: "",
  email: "",
  ...fields,
});
const matched = (who: JobParty, list: MatchableCustomer[], vouched: string[] = []) =>
  matchJobCustomer(who, list, new Set(vouched));

const juan = onFile("CU-1", "Juan Dela Cruz", { phone: "0917 123 4567", email: "juan@example.com" });
assert.equal(matched(party("juan dela  cruz", { phone: "+63 917 123 4567" }), [juan]).match?.ref, "CU-1", "name and phone");
assert.equal(matched(party("Juan Dela Cruz", { email: "JUAN@example.com", phone: "0999 999 9999" }), [juan]).match?.ref, "CU-1", "name and email, with a new number");
const wife = matched(party("Ana Dela Cruz", { phone: "09171234567" }), [juan]);
assert.equal(wife.match, null, "a shared phone under another name is not the same person");
assert.equal(wife.alike[0]?.reason, "same phone", "but a person is told of it");
const namesake = matched(party("Juan Dela Cruz"), [juan]);
assert.equal(namesake.match, null, "a name alone is too weak to link by");
assert.equal(namesake.alike[0]?.reason, "same name");
assert.equal(matched(party("Juan Dela Cruz"), [juan], ["CU-1"]).match?.ref, "CU-1", "the same name on the car or the booking is enough");
assert.equal(matched(party("Pedro Reyes"), [juan], ["CU-1"]).match, null, "a car's owner is not whoever else is billed for it");
assert.equal(matched(party("Juan Dela Cruz"), [juan, { ...juan, ref: "CU-2" }], ["CU-1", "CU-2"]).match, null, "two that fit equally are nobody's");
assert.equal(
  matched(party("Juan Dela Cruz", { phone: "09171234567" }), [juan, { ...juan, ref: "CU-2" }]).match?.ref,
  "CU-1",
  "the same name and number twice is one person, so the first does, never a third",
);

const acmeJuan = onFile("CU-3", "Juan Reyes", { company: "Acme Corp", phone: "0917 000 0001" });
assert.equal(matched(party("Juan Reyes", { company: "ACME CORP" }), [acmeJuan]).match?.ref, "CU-3", "name and company");
assert.equal(matched(party("Juan Reyes", { company: "Other Inc" }), [acmeJuan]).match, null, "the same name at another company");
assert.equal(
  matched(party("Juan Reyes", { company: "Acme Corp", phone: "0918 222 2222" }), [acmeJuan]).match,
  null,
  "a different phone makes a name and company too weak",
);
const acme = onFile("CU-4", "Acme Corp");
assert.equal(matched(party("", { company: "acme corp" }), [acmeJuan, acme]).match?.ref, "CU-4", "a company job is the company's record");
assert.equal(matched(party("", { company: "Acme Corp" }), [acmeJuan]).match, null, "not whichever of its people is on file");
assert.equal(matched(party("", { company: "Acme Corp", phone: "09170000001" }), [acmeJuan]).match?.ref, "CU-3", "unless the phone is theirs");
assert.equal(
  matched(party("", { company: "Acme Corp", phone: "09170000001" }), [acmeJuan, { ...acmeJuan, ref: "CU-5", name: "Ana Reyes" }]).match,
  null,
  "or two of them share it",
);
assert.equal(matched(party("Juan Reyes"), [onFile("CU-6", "Pedro", { phone: "", email: "" })]).match, null, "blanks never match blanks");

console.log("✓ a job order's customer: name with phone, email, company, car or booking; never a name or a phone alone");

// ---- Part two: the database -------------------------------------------------

const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
const db = mongo.db(process.env.MONGODB_DB_NAME!);
const businessId = `CRM-CHECK-${randomUUID().slice(0, 8)}`;
const otherBusinessId = `${businessId}-B`;

try {
  for (const index of CRM_INDEXES) {
    await db.collection(index.collection).createIndex(index.keys);
  }
  console.log(`✓ ${CRM_INDEXES.length} crm indexes present on ${process.env.MONGODB_DB_NAME}`);

  const customers = db.collection("customers");
  const base = { notes: "", company: "", createdAt: new Date() };
  await customers.insertMany([
    { ...base, businessId, ref: "CU-1", name: "Juan", phone: "0917 123 4567", phoneKey: phoneKey("0917 123 4567"), email: "", emailKey: "" },
    { ...base, businessId, ref: "CU-2", name: "Ana", phone: "", phoneKey: "", email: "Ana@Example.com", emailKey: emailKey("Ana@Example.com") },
    { ...base, businessId: otherBusinessId, ref: "CU-1", name: "Elsewhere", phone: "0917 123 4567", phoneKey: "09171234567", email: "", emailKey: "" },
  ]);

  // The same query `findDuplicates` runs, scoped the way `tenantScope` scopes it.
  const lookup = (phone: string, email: string) => {
    const either = [
      ...(phoneKey(phone) ? [{ phoneKey: phoneKey(phone) }] : []),
      ...(emailKey(email) ? [{ emailKey: emailKey(email) }] : []),
    ];
    return customers.find({ $or: either, businessId }).toArray();
  };

  assert.deepEqual((await lookup("+63 917 123 4567", "")).map((doc) => doc.ref), ["CU-1"]);
  assert.deepEqual((await lookup("", "ana@example.com")).map((doc) => doc.ref), ["CU-2"]);
  assert.equal((await lookup("0999 000 0000", "nobody@example.com")).length, 0);
  console.log("✓ duplicates found by either key, and only within the business");

  // The same upsert `oneAtATime` runs: free is taken, held is refused, lapsed is taken over.
  const locks = db.collection<{ _id: string; businessId: string; token: string; until: Date }>("crmLocks");
  const take = (token: string, now: Date) =>
    locks.updateOne(
      { _id: `${businessId}:job-customer`, until: { $lt: now }, businessId },
      { $set: { token, until: new Date(now.getTime() + 10_000) } },
      { upsert: true },
    );
  const start = new Date();
  await take("first", start);
  await assert.rejects(take("second", start), (error: { code?: number }) => error.code === 11000, "held");
  await take("third", new Date(start.getTime() + 10_001));
  const held = await locks.find({ businessId }).toArray();
  assert.deepEqual(held.map((lock) => lock.token), ["third"], "a lapsed lock is taken over, and there is only one");
  console.log("✓ one job order at a time looks for its customer");
} finally {
  for (const name of ["customers", "crmLocks"]) {
    await db.collection(name).deleteMany({ businessId: { $in: [businessId, otherBusinessId] } });
  }
  await mongo.close();
}

console.log("✓ test records removed");
