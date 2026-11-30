import "server-only";

import { randomUUID } from "node:crypto";
import { jobParty, matchJobCustomer, sameName } from "@/lib/crm";
import { plateKey } from "@/lib/fleet";
import { getBooking } from "./bookings";
import { createCustomer, findCustomer, listCustomerDocuments } from "./customers";
import { findVehicleByPlate, findVehicleOption } from "./fleet";
import { logJobEvent } from "./job-orders";
import { noteOnQuotation } from "./quotations";
import { isDuplicateKey } from "./refs";
import { tenantScope } from "./tenant";
import type { CustomerDocument, JobOrderDocument, QuotationDocument } from "@/types";

/**
 * The CRM customer a new job order is for (30 Nov 2026): whoever is on file
 * already, else a record made from the job order's own details. Kept apart
 * from `./job-orders.ts` so that file does not import CRM, Fleet and bookings.
 *
 * Only job orders made since carry `customerCheck`, so older ones are never
 * filled in behind anyone's back.
 */
const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");
const quotations = () => tenantScope<QuotationDocument>("quotations");

interface LockDocument {
  _id: string;
  businessId: string;
  token: string;
  until: Date;
}
const locks = () => tenantScope<LockDocument>("crmLocks");

/** A lock older than this is from a request that died; another may take over. */
const LOCK_MS = 10_000;
const LOCK_TRIES = 100;
const LOCK_WAIT_MS = 120;

/**
 * One job order at a time per business looks for its customer and makes one.
 * Two made at once for the same new customer would otherwise both find nobody
 * on file. The lock is a document with a fixed `_id`, which Mongo keeps unique
 * without an index of ours to create first.
 */
async function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const collection = await locks();
  const _id = `${collection.businessId}:job-customer`;
  const token = randomUUID();
  for (let attempt = 0; ; attempt += 1) {
    const now = new Date();
    try {
      // Free: inserted. Lapsed: taken over. Held: the insert meets the holder's `_id`.
      await collection.updateOne(
        { _id, until: { $lt: now } },
        { $set: { token, until: new Date(now.getTime() + LOCK_MS) } },
        { upsert: true },
      );
      break;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      if (attempt >= LOCK_TRIES) throw new Error("Another job order's customer is still being looked up.");
      await new Promise((resolve) => setTimeout(resolve, LOCK_WAIT_MS));
    }
  }
  try {
    return await work();
  } finally {
    // Only our own: a lapsed lock may be someone else's by now. Left behind, it lapses.
    await collection.deleteOne({ _id, token }).catch((error) => {
      console.error("[job-customers] releasing the lock failed", error);
    });
  }
}

/**
 * Customers other records tie to this job: the car's owner, the booking's
 * customer, and whoever earlier jobs on the same plate were for.
 */
async function vouchedRefs(job: JobOrderDocument, candidates: CustomerDocument[]): Promise<Set<string>> {
  if (candidates.length === 0) return new Set();
  const key = plateKey(job.vehicle.plate);
  const collection = await jobOrders();
  const [onFile, byPlate, booking, earlier] = await Promise.all([
    job.vehicle.vehicleRef ? findVehicleOption(job.vehicle.vehicleRef) : null,
    key ? findVehicleByPlate(job.vehicle.plate) : null,
    job.bookingRef ? getBooking(job.bookingRef) : null,
    key
      ? collection
          .find({ ref: { $ne: job.ref }, "billTo.customerRef": { $in: candidates.map((entry) => entry.ref) } })
          .toArray()
      : [],
  ]);
  const refs = [
    onFile?.customerRef,
    byPlate?.customerRef,
    booking?.customerRef,
    ...earlier.filter((entry) => plateKey(entry.vehicle.plate) === key).map((entry) => entry.billTo.customerRef),
  ];
  return new Set(refs.filter((ref): ref is string => Boolean(ref)));
}

/** "Ana Cruz (CU-1002) has the same phone; check they are not the same person." */
function alikeNote(alike: { customer: { ref: string; name: string }; reason: string }[]): string {
  const first = alike[0];
  if (!first) return "";
  const who = `${first.customer.name} (${first.customer.ref})`;
  return alike.length > 1
    ? ` ${who} and ${alike.length - 1} more share a phone, email or name; check none is the same customer.`
    : ` ${who} has the ${first.reason}; check they are not the same customer.`;
}

/** What to say, and whether CRM changed. */
export interface JobCustomerResult {
  note: string | null;
  changed: boolean;
}

const NOTHING: JobCustomerResult = { note: null, changed: false };

/**
 * Links a new job order, and the quotation it came from, to its CRM customer.
 * The caller has checked that the business keeps CRM. Safe to repeat: once
 * settled it does nothing, and a run that stopped halfway finds the customer
 * it made. Never throws: the job order is already made, and it must not be
 * lost or reported as failed because CRM could not be written.
 */
export async function linkJobCustomer(jobOrderRef: string): Promise<JobCustomerResult> {
  try {
    const job = await (await jobOrders()).findOne({ ref: jobOrderRef });
    if (job?.customerCheck !== "pending" || job.status === "Cancelled") return NOTHING;
    return await oneAtATime(() => settle(jobOrderRef));
  } catch (error) {
    console.error(`[job-customers] the customer of ${jobOrderRef} could not be linked`, error);
    const note = "The customer could not be added to CRM. Save the quotation again to retry.";
    // The history says so too, if it can be written at all.
    await logJobEvent(jobOrderRef, "customer", note).catch(() => undefined);
    return { note, changed: false };
  }
}

async function settle(jobOrderRef: string): Promise<JobCustomerResult> {
  const collection = await jobOrders();
  // Read again inside the lock: a second click may have settled it meanwhile.
  const job = await collection.findOne({ ref: jobOrderRef });
  if (!job || job.customerCheck !== "pending") return NOTHING;
  const settled = () =>
    collection.updateOne({ ref: jobOrderRef }, { $set: { customerCheck: "done" } });

  const held = job.billTo.customerRef;
  if (held && (await findCustomer(held))) {
    await settled();
    return NOTHING;
  }

  const party = jobParty(job.billTo);
  if (!party) {
    await settled();
    const written = job.billTo.name.trim() || job.billTo.company.trim();
    const note = written
      ? `Not added to CRM: “${written}” is not a customer's name.`
      : "Not added to CRM: no customer name is given.";
    await logJobEvent(jobOrderRef, "customer", note);
    return { note, changed: false };
  }

  const customers = await listCustomerDocuments();
  // Made by an earlier try that stopped before linking it, unless the job is for someone else since.
  const made = customers.find((entry) => entry.jobOrderRef === jobOrderRef && sameName(entry.name, party.name)) ?? null;
  const candidates = customers.filter(
    (entry) => sameName(entry.name, party.name) || (party.companyOnly && sameName(entry.company ?? "", party.company)),
  );
  const found = made
    ? { match: null, reason: null, alike: [] }
    : matchJobCustomer(party, customers, await vouchedRefs(job, candidates));

  const added =
    !made && !found.match
      ? await createCustomer({
          name: party.name,
          phone: party.phone,
          email: party.email,
          company: party.company,
          // CRM has no address field of its own, and the job order's would be lost.
          notes: job.billTo.address.trim() ? `Address: ${job.billTo.address.trim()}` : "",
          jobOrderRef,
        })
      : null;
  const customer = added ?? made ?? found.match!;

  // Only while the Bill To is the one that was matched: an edit saved in between is the newer answer.
  const linked = await collection.updateOne(
    { ref: jobOrderRef, "billTo.customerRef": held, "billTo.name": job.billTo.name, "billTo.company": job.billTo.company },
    { $set: { "billTo.customerRef": customer.ref, customerCheck: "done", updatedAt: new Date() } },
  );
  if (linked.matchedCount === 0) return NOTHING;

  // The quotation is what the job order is copied from on its next save, so a
  // link kept on the job order alone would be lost then.
  const quotes = await quotations();
  await quotes.updateOne(
    { ref: job.quotationRef, "billTo.customerRef": held, "billTo.name": job.billTo.name, "billTo.company": job.billTo.company },
    { $set: { "billTo.customerRef": customer.ref } },
  );

  const note =
    added || made
      ? `${customer.name} added to CRM as ${customer.ref}.${alikeNote(found.alike)}`
      : `Linked to ${customer.name} (${customer.ref}) in CRM: ${found.reason}.`;
  await logJobEvent(jobOrderRef, "customer", note);
  const quote = await quotes.findOne({ ref: job.quotationRef });
  if (quote) await noteOnQuotation(job.quotationRef, quote.revision ?? 1, `${jobOrderRef}: ${note}`);
  return { note, changed: true };
}
