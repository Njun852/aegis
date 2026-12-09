import "server-only";

import { manilaDateKey } from "@/lib/booking-slots";
import { normalizeModules } from "@/lib/data/businesses";
import { MAX_INTERVAL, describeSchedule } from "@/lib/fleet";
import type { IntervalUnit } from "@/lib/fleet";
import { formatStamp } from "@/lib/format";
import { vehicleLabel } from "@/lib/fleet";
import type { SmsProvider, SmsSendResult } from "@/lib/sms/provider";
import {
  CUSTOM_PLACEHOLDERS,
  MAX_CUSTOM_RECIPIENTS,
  MAX_LEAD_DAYS,
  MAX_TEMPLATE_LENGTH,
  QUEUE_EXPIRY_DAYS,
  countSegments,
  effectiveTemplate,
  formatKey,
  isSendingHour,
  parseNumbers,
  reminderDecision,
  renderTemplate,
  toE164,
  unknownPlaceholders,
} from "@/lib/text-blast";
import { businessesCollection, getDb } from "./db";
import { InputError, isDuplicateKey } from "./refs";
import { smsProviderFor } from "./sms-sender";
import type {
  BusinessDocument,
  CustomerDocument,
  ReminderRow,
  ServiceRecordDocument,
  SmsKind,
  SmsMessage,
  SmsMessageDocument,
  SmsSend,
  SmsSendDocument,
  SmsSendRecipient,
  SmsSender,
  SmsStatus,
  SweepResult,
  TextBlastRecipient,
  TextBlastSettings,
  VehicleDocument,
} from "@/types";

/**
 * Text Blast's database access.
 *
 * Everything here takes an explicit `businessId` rather than going through
 * `tenantScope`, like `messenger.ts` and `public-booking.ts`: the sweep runs on
 * a timer, with no one signed in and so no session to scope by. The id comes
 * from the business list the timer walks, or, for the screen's actions, from
 * `requireModule("sms")`; never from anything a browser sent.
 */

const NO_PROVIDER = "No SMS provider connected";

async function messages() {
  const db = await getDb();
  return db.collection<SmsMessageDocument>("smsMessages");
}

async function sends() {
  const db = await getDb();
  return db.collection<SmsSendDocument>("smsSends");
}

async function findBusiness(businessId: string): Promise<BusinessDocument | null> {
  const businesses = await businessesCollection();
  return businesses.findOne({ businessId });
}

/**
 * The public booking page's address, for the `{link}` placeholder. Empty when
 * the page is closed or the app has not been told its public address: a job on
 * a timer has no request to read a host name from, so it comes from
 * `APP_PUBLIC_URL`.
 */
function bookingLink(business: BusinessDocument): string {
  const base = process.env.APP_PUBLIC_URL?.trim().replace(/\/$/, "");
  const page = business.onlineBooking;
  if (!base || !page?.enabled || !business.modules.includes("bookings")) return "";
  return `${base}/book/${page.slug}`;
}

function toMessage(doc: SmsMessageDocument): SmsMessage {
  return {
    ref: doc.ref,
    kind: doc.kind,
    vehicleRef: doc.vehicleRef,
    customerRef: doc.customerRef,
    to: doc.to,
    body: doc.body,
    segments: doc.segments,
    dueKey: doc.dueKey,
    status: doc.status,
    statusNote: doc.statusNote,
    created: formatStamp(doc.createdAt),
    sent: doc.sentAt ? formatStamp(doc.sentAt) : null,
  };
}

// ---- Settings ---------------------------------------------------------------

export async function readTextBlastSettings(
  businessId: string,
): Promise<TextBlastSettings & { hasLink: boolean; hasCars: boolean }> {
  const business = await findBusiness(businessId);
  const config = business?.textBlast;
  const hasLink = business ? bookingLink(business) !== "" : false;
  return {
    enabled: config?.enabled ?? false,
    template: effectiveTemplate(config?.template, hasLink),
    leadDays: config?.leadDays ?? 0,
    lastRunAt: config?.lastRunAt ? config.lastRunAt.toISOString() : null,
    lastRunNote: config?.lastRunNote ?? null,
    hasLink,
    hasCars: business ? normalizeModules(business.modules).includes("crm") : false,
  };
}

export async function saveTextBlastSettings(
  businessId: string,
  input: { enabled: boolean; template: string; leadDays: number },
): Promise<void> {
  const template = input.template.trim();
  if (!template) throw new InputError("The message cannot be empty.");
  if (template.length > MAX_TEMPLATE_LENGTH) {
    throw new InputError(`Keep the message under ${MAX_TEMPLATE_LENGTH} characters.`);
  }
  const unknown = unknownPlaceholders(template);
  if (unknown.length > 0) {
    throw new InputError(`Text Blast does not know {${unknown.join("}, {")}}. Check the spelling.`);
  }
  if (!Number.isInteger(input.leadDays) || input.leadDays < 0 || input.leadDays > MAX_LEAD_DAYS) {
    throw new InputError(`Days before due must be a whole number from 0 to ${MAX_LEAD_DAYS}.`);
  }

  const business = await findBusiness(businessId);
  if (!business) throw new InputError("That business is no longer on file.");
  if (input.enabled && !normalizeModules(business.modules).includes("crm")) {
    throw new InputError("Reminders are worked out from the customers' cars in CRM. Grant CRM first.");
  }

  const businesses = await businessesCollection();
  await businesses.updateOne(
    { businessId },
    {
      $set: {
        "textBlast.enabled": input.enabled,
        "textBlast.template": template,
        "textBlast.leadDays": input.leadDays,
        "textBlast.updatedAt": new Date(),
      },
    },
  );
}

// ---- Who is due -------------------------------------------------------------

/**
 * Every car with what Text Blast will do, or has done, about its next due
 * date. The same list drives the screen and the sweep, so what the screen
 * promises is what the sweep does.
 */
export async function listReminderRows(businessId: string, now = new Date()): Promise<ReminderRow[]> {
  const business = await findBusiness(businessId);
  if (!business) return [];

  const db = await getDb();
  const [vehicles, customers, latest, existing] = await Promise.all([
    db.collection<VehicleDocument>("vehicles").find({ businessId }).toArray(),
    db.collection<CustomerDocument>("customers").find({ businessId }).toArray(),
    db
      .collection<ServiceRecordDocument>("serviceRecords")
      .aggregate<{ _id: string; performedAt: Date }>([
        { $match: { businessId } },
        { $sort: { performedAt: -1, createdAt: -1 } },
        { $group: { _id: "$vehicleRef", performedAt: { $first: "$performedAt" } } },
      ])
      .toArray(),
    (await messages())
      .find({ businessId }, { projection: { _id: 0, vehicleRef: 1, dueKey: 1, status: 1 } })
      .toArray(),
  ]);

  const owners = new Map(customers.map((customer) => [customer.ref, customer]));
  const lastService = new Map(latest.map((row) => [row._id, row.performedAt]));
  const texted = new Map(existing.map((message) => [`${message.vehicleRef}|${message.dueKey}`, message.status]));

  const link = bookingLink(business);
  const template = effectiveTemplate(business.textBlast?.template, link !== "");
  const leadDays = business.textBlast?.leadDays ?? 0;

  return vehicles.map((vehicle) => {
    const owner = owners.get(vehicle.customerRef);
    let outcome = reminderDecision(
      {
        lastServiceAt: lastService.get(vehicle.ref) ?? null,
        intervalMonths: vehicle.intervalMonths,
        intervalDays: vehicle.intervalDays ?? null,
        ownerPhone: owner?.phone ?? "",
        ownerOptedOut: owner?.smsOptOut ?? false,
        leadDays,
      },
      now,
    );

    // A text already written for this due date settles it, whatever the rules
    // would say now.
    const status = outcome.dueKey ? texted.get(`${vehicle.ref}|${outcome.dueKey}`) : undefined;
    if (status && outcome.dueKey) outcome = { kind: "done", dueKey: outcome.dueKey, status };

    const label = vehicleLabel(vehicle);
    return {
      vehicleRef: vehicle.ref,
      plate: vehicle.plate,
      vehicle: label,
      customerRef: vehicle.customerRef,
      ownerName: owner?.name ?? "",
      ownerPhone: owner?.phone ?? "",
      optedOut: owner?.smsOptOut ?? false,
      dueDay: outcome.dueKey ? formatKey(outcome.dueKey) : null,
      lastServiceDay: lastService.has(vehicle.ref) ? formatKey(manilaDateKey(lastService.get(vehicle.ref)!)) : null,
      intervalMonths: vehicle.intervalMonths,
      intervalDays: vehicle.intervalDays ?? null,
      outcome,
      preview: renderTemplate(template, {
        name: owner?.name ?? "",
        vehicle: label,
        plate: vehicle.plate,
        due: outcome.dueKey ? formatKey(outcome.dueKey) : "",
        business: business.name,
        link,
      }),
    };
  });
}

// ---- One car ----------------------------------------------------------------

/**
 * How often one car is serviced, which is what its due date and so its
 * reminder count from. Months stay in `intervalMonths`, as Fleet has always
 * kept them; days and weeks go in `intervalDays`, which then wins.
 */
export async function setVehicleSchedule(
  businessId: string,
  vehicleRef: string,
  input: { count: number; unit: IntervalUnit },
): Promise<string> {
  const { count, unit } = input;
  if (!(unit in MAX_INTERVAL)) throw new InputError("Choose days, weeks or months.");
  const max = MAX_INTERVAL[unit];
  if (!Number.isInteger(count) || count < 1 || count > max) {
    throw new InputError(`Enter a whole number of ${unit}s from 1 to ${max}.`);
  }

  const db = await getDb();
  const vehicles = db.collection<VehicleDocument>("vehicles");
  const update =
    unit === "month"
      ? { $set: { intervalMonths: count, intervalDays: null } }
      : { $set: { intervalDays: unit === "week" ? count * 7 : count } };
  const result = await vehicles.updateOne({ businessId, ref: vehicleRef }, update);
  if (result.matchedCount === 0) throw new InputError(`${vehicleRef} is no longer on file.`);

  // A text written for the old due date and not sent yet would now be for the wrong day.
  await retireRemindersForServicedCar(businessId, vehicleRef, "Schedule changed before it was sent");

  const vehicle = await vehicles.findOne({ businessId, ref: vehicleRef });
  const schedule = vehicle ? describeSchedule({ intervalMonths: vehicle.intervalMonths, intervalDays: vehicle.intervalDays }) : "";
  const next = await describeNextReminder(businessId, vehicleRef);
  return [`Serviced ${schedule}.`, next].filter(Boolean).join(" ");
}

/**
 * Retires the texts still waiting for a car whose due date has just moved: it
 * was serviced, or its schedule changed. Only texts for a due date other than
 * the car's current one go; sent ones are history and stay.
 */
export async function retireRemindersForServicedCar(
  businessId: string,
  vehicleRef: string,
  why: string,
  now = new Date(),
): Promise<number> {
  const row = (await listReminderRows(businessId, now)).find((entry) => entry.vehicleRef === vehicleRef);
  const current = row?.outcome.dueKey ?? null;
  const collection = await messages();
  const result = await collection.updateMany(
    {
      businessId,
      vehicleRef,
      status: "queued",
      kind: { $in: ["service-due", "manual"] },
      ...(current ? { dueKey: { $ne: current } } : {}),
    },
    { $set: { status: "expired", statusNote: why } },
  );
  return result.modifiedCount;
}

/** One sentence on when this car is next reminded, or null when it is not on file. */
export async function describeNextReminder(businessId: string, vehicleRef: string, now = new Date()): Promise<string | null> {
  const row = (await listReminderRows(businessId, now)).find((entry) => entry.vehicleRef === vehicleRef);
  if (!row) return null;
  const business = await findBusiness(businessId);
  const automatic = business?.textBlast?.enabled ?? false;
  const { outcome } = row;

  if (outcome.kind === "skip") {
    if (outcome.reason === "opted-out") return "No reminder: the customer has reminders switched off.";
    if (outcome.reason === "no-mobile") return "No reminder: the owner has no mobile number on file.";
    if (outcome.reason === "no-history") return null;
  }
  const due = outcome.dueKey ? formatKey(outcome.dueKey) : null;
  if (!due) return null;
  if (!automatic) return `Next service due ${due}. Automatic reminders are off, so no text goes out by itself.`;
  if (outcome.kind === "wait") return `Next service due ${due}; the reminder text goes out ${formatKey(outcome.sendOn)}.`;
  if (outcome.kind === "send") return `Next service due ${due}; the reminder goes out within 15 minutes.`;
  return `Next service due ${due}.`;
}

// ---- Messages ---------------------------------------------------------------

export async function listSmsMessages(businessId: string, limit = 200): Promise<SmsMessage[]> {
  const collection = await messages();
  const docs = await collection.find({ businessId }).sort({ createdAt: -1 }).limit(limit).toArray();
  return docs.map(toMessage);
}

export async function countSentSince(businessId: string, since: Date): Promise<number> {
  const collection = await messages();
  return collection.countDocuments({ businessId, status: "sent", sentAt: { $gte: since } });
}

async function highestRef(businessId: string): Promise<number> {
  const collection = await messages();
  const refs = await collection.find({ businessId }, { projection: { _id: 0, ref: 1 } }).toArray();
  return refs.reduce((max, doc) => {
    const parsed = Number.parseInt(doc.ref.replace("SM-", ""), 10);
    return Number.isFinite(parsed) && parsed > max ? parsed : max;
  }, 1000);
}

/**
 * Hands one queued text to the provider and records exactly what it reported.
 * A text is "sent" only when the provider said it accepted it. Only a text
 * still queued is touched, so two callers cannot send the same one twice.
 * True when accepted, false when refused, null when it was no longer queued.
 */
async function deliver(businessId: string, ref: string, provider: SmsProvider): Promise<boolean | null> {
  const collection = await messages();
  const message = await collection.findOne({ businessId, ref, status: "queued" });
  if (!message) return null;

  let result: SmsSendResult;
  try {
    result = await provider.send(message.to, message.body);
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? error.message : "The provider failed." };
  }
  await collection.updateOne(
    { businessId, ref, status: "queued" },
    result.ok
      ? { $set: { status: "sent", statusNote: `Accepted by ${provider.name}`, provider: provider.name, providerMessageId: result.id, sentAt: new Date() } }
      : { $set: { status: "failed", statusNote: result.error, provider: provider.name } },
  );
  return result.ok;
}

/** What became of a text a person sent, in words for the toast. */
async function deliverNow(businessId: string, ref: string): Promise<string> {
  const provider = await smsProviderFor(businessId);
  if (!provider) return `Written, not sent: ${NO_PROVIDER.toLowerCase()}.`;
  if ((await deliver(businessId, ref, provider)) !== false) return `Sent through ${provider.name}.`;
  const collection = await messages();
  const failed = await collection.findOne({ businessId, ref });
  return `Not sent: ${failed?.statusNote ?? "the provider refused it"}.`;
}

/**
 * Writes one text as queued and returns its ref. Returns null when one already
 * exists for this car and due date: the unique index refuses the second, which
 * is what makes the sweep safe to run as often as it likes.
 */
async function writeMessage(
  businessId: string,
  row: ReminderRow,
  dueKey: string,
  kind: SmsKind,
  now: Date,
  sendRef: string,
): Promise<string | null> {
  const to = toE164(row.ownerPhone);
  if (!to) return null;
  const collection = await messages();

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const ref = `SM-${(await highestRef(businessId)) + 1}`;
    try {
      await collection.insertOne({
        businessId,
        ref,
        kind,
        vehicleRef: row.vehicleRef,
        customerRef: row.customerRef,
        to,
        body: row.preview,
        segments: countSegments(row.preview).segments,
        dueKey,
        status: "queued",
        statusNote: (await smsProviderFor(businessId)) ? "Waiting to send" : NO_PROVIDER,
        provider: null,
        providerMessageId: null,
        createdAt: now,
        sentAt: null,
        sendRef,
      });
      return ref;
    } catch (error) {
      if (isDuplicateKey(error, "vehicleRef")) return null;
      // A lost race for the ref: take the next number.
      if (!isDuplicateKey(error, "ref")) throw error;
    }
  }
  throw new Error("Could not allocate a message reference; please retry.");
}

/**
 * A reminder a person asked for, for a car the sweep leaves alone because it
 * is long overdue. Still one per due date, still never to someone who opted
 * out or has no mobile. A person pressed Send, so it goes to the provider at
 * once rather than waiting for a sweep that, with automatic reminders off,
 * would never come.
 */
export async function queueManualReminder(
  businessId: string,
  vehicleRef: string,
  now = new Date(),
  by: SmsSender | null = null,
): Promise<string> {
  const rows = await listReminderRows(businessId, now);
  const row = rows.find((entry) => entry.vehicleRef === vehicleRef);
  if (!row) throw new InputError(`${vehicleRef} is no longer on file.`);

  const { outcome } = row;
  if (outcome.kind === "done") throw new InputError("A reminder for this due date already exists.");
  if (outcome.kind === "skip" && outcome.reason !== "too-old") {
    throw new InputError(
      outcome.reason === "opted-out"
        ? `${row.ownerName || "This customer"} has reminders switched off.`
        : outcome.reason === "no-mobile"
          ? "There is no mobile number on file for the owner."
          : "This car has no service on record, so there is no due date to remind about.",
    );
  }
  if (!outcome.dueKey) throw new InputError("This car has no due date yet.");

  const sendRef = await openSend(businessId, { kind: "manual", body: row.preview, sentBy: by, leftOut: 0 }, now);
  const ref = await writeMessage(businessId, row, outcome.dueKey, "manual", now, sendRef);
  if (!ref) {
    await dropSend(businessId, sendRef);
    throw new InputError("A reminder for this due date already exists.");
  }
  return deliverNow(businessId, ref);
}

// ---- Messages written by hand -----------------------------------------------

/** Every customer, for the New message tab's list, textable ones first. */
export async function listTextBlastRecipients(businessId: string): Promise<TextBlastRecipient[]> {
  const db = await getDb();
  const customers = await db
    .collection<CustomerDocument>("customers")
    .find({ businessId }, { projection: { _id: 0, ref: 1, name: 1, phone: 1, smsOptOut: 1 } })
    .toArray();
  return customers
    .map((customer) => ({
      ref: customer.ref,
      name: customer.name,
      phone: customer.phone,
      optedOut: customer.smsOptOut ?? false,
      mobile: toE164(customer.phone) !== null,
    }))
    .sort(
      (a, b) =>
        Number(a.optedOut || !a.mobile) - Number(b.optedOut || !b.mobile) || a.name.localeCompare(b.name),
    );
}

/**
 * A message a person wrote, to the customers they ticked and any numbers they
 * typed. Customers who opted out or have no mobile are left out, the same as
 * for reminders; a typed number is taken as the person's say-so. Each
 * recipient gets one text, written first and then sent straight away.
 */
export async function sendCustomMessage(
  businessId: string,
  input: { body: string; customerRefs: string[]; numbers: string },
  now = new Date(),
  by: SmsSender | null = null,
): Promise<string> {
  const body = input.body.trim();
  if (!body) throw new InputError("Write a message first.");
  if (body.length > MAX_TEMPLATE_LENGTH) {
    throw new InputError(`Keep the message under ${MAX_TEMPLATE_LENGTH} characters.`);
  }
  const unknown = unknownPlaceholders(body, CUSTOM_PLACEHOLDERS);
  if (unknown.length > 0) {
    throw new InputError(
      `A message written by hand can use only {${CUSTOM_PLACEHOLDERS.join("}, {")}}, not {${unknown.join("}, {")}}.`,
    );
  }

  const typed = parseNumbers(input.numbers);
  if (typed.invalid.length > 0) {
    throw new InputError(`Not a mobile number: ${typed.invalid.slice(0, 3).join(", ")}. Use the 09XX XXX XXXX form.`);
  }

  const business = await findBusiness(businessId);
  if (!business) throw new InputError("That business is no longer on file.");

  const wanted = new Set(input.customerRefs.map(String));
  const db = await getDb();
  const customers = wanted.size
    ? await db.collection<CustomerDocument>("customers").find({ businessId, ref: { $in: [...wanted] } }).toArray()
    : [];

  // One text per number: a customer ticked and also typed in gets one, with their name.
  const recipients = new Map<string, { customerRef: string; name: string }>();
  let left = 0;
  for (const customer of customers) {
    const to = toE164(customer.phone);
    if (!to || customer.smsOptOut) {
      left += 1;
      continue;
    }
    if (!recipients.has(to)) recipients.set(to, { customerRef: customer.ref, name: customer.name });
  }
  for (const to of typed.valid) {
    if (!recipients.has(to)) recipients.set(to, { customerRef: "", name: "" });
  }

  if (recipients.size === 0) {
    throw new InputError(
      left > 0
        ? "None of the customers picked can be texted: they opted out or have no mobile number."
        : "Pick at least one customer or type a mobile number.",
    );
  }
  if (recipients.size > MAX_CUSTOM_RECIPIENTS) {
    throw new InputError(`One message can go to at most ${MAX_CUSTOM_RECIPIENTS} people. Send it in parts.`);
  }

  const collection = await messages();
  const provider = await smsProviderFor(businessId);
  const sendRef = await openSend(businessId, { kind: "custom", body, sentBy: by, leftOut: left }, now);
  const refs: string[] = [];
  let next = (await highestRef(businessId)) + 1;
  for (const [to, recipient] of recipients) {
    const text = renderTemplate(body, {
      name: recipient.name.trim(),
      business: business.name,
      vehicle: "",
      plate: "",
      due: "",
      link: "",
    });

    for (let attempt = 0; ; attempt += 1) {
      const ref = `SM-${next}`;
      try {
        await collection.insertOne({
          businessId,
          ref,
          kind: "custom",
          vehicleRef: "",
          customerRef: recipient.customerRef,
          to,
          body: text,
          segments: countSegments(text).segments,
          dueKey: ref,
          status: "queued",
          statusNote: provider ? "Waiting to send" : NO_PROVIDER,
          provider: null,
          providerMessageId: null,
          createdAt: now,
          sentAt: null,
          sendRef,
        });
        refs.push(ref);
        next += 1;
        break;
      } catch (error) {
        // Someone else took this ref, through either unique index: read the highest again.
        if (!isDuplicateKey(error) || attempt >= 4) throw error;
        next = (await highestRef(businessId)) + 1;
      }
    }
  }

  const skipped = left > 0 ? ` ${left} left out: opted out or no mobile.` : "";
  if (!provider) {
    return `${refs.length} written, not sent: ${NO_PROVIDER.toLowerCase()}.${skipped}`;
  }
  let sent = 0;
  let failed = 0;
  for (const ref of refs) {
    const ok = await deliver(businessId, ref, provider);
    if (ok === true) sent += 1;
    else if (ok === false) failed += 1;
  }
  return `${sent} sent${failed ? `, ${failed} failed (the reason is in the Outbox)` : ""}.${skipped}`;
}

// ---- History ----------------------------------------------------------------

/** The most sends History lists, newest first. */
const HISTORY_LIMIT = 100;

/**
 * Records one send before its texts are written, so every text can carry its
 * ref. Refs count per business, like the texts' own.
 */
async function openSend(
  businessId: string,
  input: Pick<SmsSendDocument, "kind" | "body" | "sentBy" | "leftOut">,
  now: Date,
): Promise<string> {
  const collection = await sends();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const refs = await collection.find({ businessId }, { projection: { _id: 0, ref: 1 } }).toArray();
    const highest = refs.reduce((max, doc) => {
      const parsed = Number.parseInt(doc.ref.replace("SB-", ""), 10);
      return Number.isFinite(parsed) && parsed > max ? parsed : max;
    }, 1000);
    const ref = `SB-${highest + 1}`;
    try {
      await collection.insertOne({ businessId, ref, ...input, createdAt: now });
      return ref;
    } catch (error) {
      // A lost race for the ref: take the next number.
      if (!isDuplicateKey(error, "ref")) throw error;
    }
  }
  throw new Error("Could not allocate a send reference; please retry.");
}

/** Takes back a send that ended up writing no text, so History has no empty rows. */
async function dropSend(businessId: string, ref: string): Promise<void> {
  const collection = await sends();
  await collection.deleteOne({ businessId, ref });
}

/** Texts written before sends were recorded are grouped by kind and the moment they were written. */
const LEGACY_KEY = /^at:(\d+):(service-due|manual|custom)$/;
const legacyKey = (createdAt: Date, kind: SmsKind) => `at:${createdAt.getTime()}:${kind}`;

const NO_STATUSES = (): Record<SmsStatus, number> => ({ queued: 0, sent: 0, failed: 0, expired: 0 });

function tally(statuses: SmsStatus[]): Record<SmsStatus, number> {
  const counts = NO_STATUSES();
  for (const status of statuses) if (status in counts) counts[status] += 1;
  return counts;
}

/**
 * Past sends, newest first: who sent what, when, to how many, and where their
 * texts stand. Texts from before sends were recorded still appear, grouped by
 * the moment they were written, with no name against them.
 */
export async function listSmsSends(businessId: string, limit = HISTORY_LIMIT): Promise<SmsSend[]> {
  const [sendCollection, messageCollection] = await Promise.all([sends(), messages()]);
  const recorded = await sendCollection.find({ businessId }).sort({ createdAt: -1 }).limit(limit).toArray();

  type Group = { statuses: SmsStatus[]; segments: number; count: number };
  const [byRef, legacy] = await Promise.all([
    messageCollection
      .aggregate<Group & { _id: string }>([
        { $match: { businessId, sendRef: { $in: recorded.map((send) => send.ref) } } },
        { $group: { _id: "$sendRef", statuses: { $push: "$status" }, segments: { $sum: "$segments" }, count: { $sum: 1 } } },
      ])
      .toArray(),
    messageCollection
      .aggregate<Group & { _id: { at: Date; kind: SmsKind }; body: string }>([
        { $match: { businessId, sendRef: { $exists: false } } },
        { $sort: { ref: 1 } },
        {
          $group: {
            _id: { at: "$createdAt", kind: "$kind" },
            body: { $first: "$body" },
            statuses: { $push: "$status" },
            segments: { $sum: "$segments" },
            count: { $sum: 1 },
          },
        },
        { $sort: { "_id.at": -1 } },
        { $limit: limit },
      ])
      .toArray(),
  ]);
  const groups = new Map(byRef.map((group) => [group._id, group]));

  const listed: { time: number; send: SmsSend }[] = [
    ...recorded.map((send) => {
      const group = groups.get(send.ref);
      return {
        time: send.createdAt.getTime(),
        send: {
          key: send.ref,
          ref: send.ref,
          kind: send.kind,
          body: send.body,
          by: send.sentBy?.name ?? "Automatic",
          at: formatStamp(send.createdAt),
          recipients: group?.count ?? 0,
          leftOut: send.leftOut,
          statuses: tally(group?.statuses ?? []),
          segments: group?.segments ?? 0,
        },
      };
    }),
    ...legacy.map((group) => ({
      time: group._id.at.getTime(),
      send: {
        key: legacyKey(group._id.at, group._id.kind),
        ref: null,
        kind: group._id.kind,
        body: group.body,
        // The sweep is the only thing that writes automatic reminders.
        by: group._id.kind === "service-due" ? "Automatic" : "Not recorded",
        at: formatStamp(group._id.at),
        recipients: group.count,
        leftOut: 0,
        statuses: tally(group.statuses),
        segments: group.segments,
      },
    })),
  ];

  return listed
    .sort((a, b) => b.time - a.time)
    .slice(0, limit)
    .map((entry) => entry.send);
}

/** Who one send went to, and what became of each text. Empty for a key not on file. */
export async function listSendRecipients(businessId: string, key: string): Promise<SmsSendRecipient[]> {
  const legacy = LEGACY_KEY.exec(key);
  if (!legacy && !/^SB-\d+$/.test(key)) return [];

  const collection = await messages();
  const docs = await collection
    .find(
      legacy
        ? { businessId, sendRef: { $exists: false }, createdAt: new Date(Number(legacy[1])), kind: legacy[2] as SmsKind }
        : { businessId, sendRef: key },
    )
    .limit(MAX_CUSTOM_RECIPIENTS)
    .toArray();

  const refs = [...new Set(docs.map((doc) => doc.customerRef).filter(Boolean))];
  const db = await getDb();
  const customers = refs.length
    ? await db
        .collection<CustomerDocument>("customers")
        .find({ businessId, ref: { $in: refs } }, { projection: { _id: 0, ref: 1, name: 1 } })
        .toArray()
    : [];
  const names = new Map(customers.map((customer) => [customer.ref, customer.name]));
  const number = (ref: string) => Number.parseInt(ref.replace("SM-", ""), 10) || 0;

  return docs
    .sort((a, b) => number(a.ref) - number(b.ref))
    .map((doc) => ({
      ref: doc.ref,
      to: doc.to,
      name: names.get(doc.customerRef) ?? "",
      body: doc.body,
      status: doc.status,
      statusNote: doc.statusNote,
      sent: doc.sentAt ? formatStamp(doc.sentAt) : null,
    }));
}

// ---- The sweep --------------------------------------------------------------

/** Businesses the timer should visit: the module granted and the switch on. */
export async function listSweepBusinessIds(): Promise<string[]> {
  const businesses = await businessesCollection();
  const docs = await businesses
    .find({ modules: "sms", "textBlast.enabled": true, status: "active" }, { projection: { businessId: 1 } })
    .toArray();
  return docs.map((doc) => doc.businessId);
}

/**
 * One pass for one business: write the texts that are due, hand queued ones to
 * the provider if there is one, retire the stale, and record what happened.
 *
 * Idempotent. Running it twice in a row, or from two timers at once, writes
 * nothing the first run did not: each car has at most one text per due date.
 */
export async function runReminderSweep(businessId: string, now = new Date()): Promise<SweepResult> {
  const business = await findBusiness(businessId);
  const idle = (note: string): SweepResult => ({ ran: false, created: 0, sent: 0, failed: 0, expired: 0, note });

  if (!business) return idle("Business not found.");
  if (!business.modules.includes("sms")) return idle("Text Blast is not enabled for this business.");
  if (!normalizeModules(business.modules).includes("crm")) {
    return idle("CRM is not enabled, so there are no customer cars or due dates to work from.");
  }
  if (!business.textBlast?.enabled) return idle("Automatic reminders are switched off.");

  const collection = await messages();

  // Retired before anything is sent, so connecting a provider later can never
  // release reminders that went stale while there was none.
  const cutoff = new Date(now.getTime() - QUEUE_EXPIRY_DAYS * 86_400_000);
  const expired = (
    await collection.updateMany(
      { businessId, status: "queued", createdAt: { $lt: cutoff } },
      { $set: { status: "expired", statusNote: `Not sent within ${QUEUE_EXPIRY_DAYS} days` } },
    )
  ).modifiedCount;

  let created = 0;
  let sent = 0;
  let failed = 0;
  let note: string;

  if (!isSendingHour(now)) {
    note = "Outside sending hours (9:00 AM to 6:00 PM); nothing written.";
  } else {
    const rows = await listReminderRows(businessId, now);
    // One run is one send in History, opened only once there is a car to text,
    // and dropped again if another run had already written them all.
    let sendRef: string | null = null;
    for (const row of rows) {
      if (row.outcome.kind !== "send") continue;
      sendRef ??= await openSend(
        businessId,
        {
          kind: "service-due",
          body: effectiveTemplate(business.textBlast?.template, bookingLink(business) !== ""),
          sentBy: null,
          leftOut: 0,
        },
        now,
      );
      if (await writeMessage(businessId, row, row.outcome.dueKey, "service-due", now, sendRef)) created += 1;
    }
    if (sendRef && created === 0) await dropSend(businessId, sendRef);

    const provider = await smsProviderFor(businessId);
    if (provider) {
      const queued = await collection
        .find({ businessId, status: "queued" }, { projection: { _id: 0, ref: 1 } })
        .sort({ createdAt: 1 })
        .toArray();
      for (const message of queued) {
        const ok = await deliver(businessId, message.ref, provider);
        if (ok === true) sent += 1;
        else if (ok === false) failed += 1;
      }
      note = `${created} written, ${sent} sent, ${failed} failed.`;
    } else {
      const waiting = await collection.countDocuments({ businessId, status: "queued" });
      note = `${created} written. ${waiting} queued, not sent: no SMS provider is connected.`;
    }
  }

  if (expired > 0) note += ` ${expired} expired.`;

  const businesses = await businessesCollection();
  await businesses.updateOne(
    { businessId },
    { $set: { "textBlast.lastRunAt": now, "textBlast.lastRunNote": note } },
  );

  return { ran: true, created, sent, failed, expired, note };
}
