import "server-only";

import { createHash } from "node:crypto";
import { MongoBulkWriteError, ObjectId } from "mongodb";
import type { Filter, Sort } from "mongodb";
import { formatManila, manilaDateKey } from "@/lib/booking-slots";
import { normalizeModules } from "@/lib/data/businesses";
import { MAX_INTERVAL, describeSchedule } from "@/lib/fleet";
import type { IntervalUnit } from "@/lib/fleet";
import { formatStamp } from "@/lib/format";
import { vehicleLabel } from "@/lib/fleet";
import type { SmsProvider, SmsSendResult } from "@/lib/sms/provider";
import { cleanName } from "@/lib/recipient-file";
import {
  CUSTOM_PLACEHOLDERS,
  LATE_LIMIT_MINUTES,
  MAX_CUSTOM_RECIPIENTS,
  MAX_LEAD_DAYS,
  MAX_TEMPLATE_LENGTH,
  QUEUE_EXPIRY_DAYS,
  STUCK_AFTER_MINUTES,
  parseSendAt,
  smsSize,
  startOfManilaDay,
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
  CustomMessageInput,
  ReminderRow,
  ServiceRecordDocument,
  SmsFound,
  SmsKind,
  SmsMessage,
  SmsMessageDocument,
  SmsSend,
  SmsSendDocument,
  SmsSendRecipient,
  SmsSender,
  SmsStatus,
  SweepResult,
  TextBlastCounts,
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

/** How many texts of one message are saved in a single write. */
const WRITE_BATCH = 200;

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

/** What is waiting and what has gone out, for the top of the screen. */
export async function countTexts(businessId: string, now = new Date()): Promise<TextBlastCounts> {
  const collection = await messages();
  const today = startOfManilaDay(now);
  // Today and the days before it, so "7 days" is today and the six before.
  const sentIn = (days: number) =>
    collection.countDocuments({
      businessId,
      status: "sent",
      sentAt: { $gte: new Date(today.getTime() - (days - 1) * 86_400_000) },
    });
  const [scheduled, waiting, sentToday, sent7, sent30] = await Promise.all([
    collection.countDocuments({ businessId, status: "scheduled" }),
    collection.countDocuments({ businessId, status: { $in: ["queued", "sending"] } }),
    sentIn(1),
    sentIn(7),
    sentIn(30),
  ]);
  return { scheduled, waiting, sentToday, sent7, sent30 };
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
 * Takes one waiting text for this caller alone. Finding it and marking it
 * `sending` is a single database operation, so of any number of timers,
 * servers and people pressing Send at once, exactly one gets each text. This
 * is the rule every text goes through and what keeps one from going out twice.
 */
async function claim(filter: Filter<SmsMessageDocument>, sort: Sort = {}): Promise<SmsMessageDocument | null> {
  const collection = await messages();
  return collection.findOneAndUpdate(
    filter,
    { $set: { status: "sending", statusNote: "Being sent", claimedAt: new Date() } },
    { sort, returnDocument: "after" },
  );
}

/** Connection faults that happen before anything reaches the provider. */
const NEVER_REACHED = new Set(["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"]);

/**
 * Hands a claimed text to the provider and records exactly what it reported.
 * A text is "sent" only when the provider said it accepted it. When a failure
 * leaves any doubt (a timeout, half of it accepted) it is not `retryable`: a
 * text that may have arrived is never offered to be sent again.
 */
async function handOver(message: SmsMessageDocument, provider: SmsProvider): Promise<boolean> {
  let result: SmsSendResult;
  try {
    result = await provider.send(message.to, message.body);
  } catch (error) {
    const cause = error instanceof Error ? (error.cause as { code?: string } | undefined) : undefined;
    result =
      cause?.code && NEVER_REACHED.has(cause.code)
        ? { ok: false, error: "Could not reach the SMS provider. Nothing was sent." }
        : { ok: false, unsure: true, error: "The connection broke while sending. It may have gone out, so it is not tried again." };
  }
  const collection = await messages();
  // By the claim itself: what the provider reported belongs to this attempt only.
  await collection.updateOne(
    { businessId: message.businessId, ref: message.ref, claimedAt: message.claimedAt },
    result.ok
      ? { $set: { status: "sent", statusNote: `Accepted by ${provider.name}`, provider: provider.name, providerMessageId: result.id, sentAt: new Date(), retryable: false } }
      : { $set: { status: "failed", statusNote: result.error, provider: provider.name, retryable: !result.unsure } },
  );
  return result.ok;
}

/**
 * Sends one queued reminder. True when accepted, false when refused, null when
 * it was no longer waiting, or someone else had already taken it.
 */
async function deliver(businessId: string, ref: string, provider: SmsProvider): Promise<boolean | null> {
  const message = await claim({ businessId, ref, status: "queued" });
  return message ? handOver(message, provider) : null;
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
        segments: smsSize(row.preview).segments,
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
      // A lost race for the ref: take the next number, once a big list being
      // saved at the same moment has had time to finish.
      if (!isDuplicateKey(error, "ref")) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * (attempt + 1)));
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
 * recipient gets one text. People from a file are the reviewed rows, checked
 * again here; one whose number is a customer who opted out is left out.
 *
 * Nothing is sent here. The texts are written with the time they are due, and
 * `dispatchDueTexts` sends them: at once, in the background, for Send now, and
 * from the timer for a chosen time. So a list of hundreds never depends on a
 * page staying open, and both ways go through the one claim.
 */
export async function sendCustomMessage(
  businessId: string,
  input: CustomMessageInput,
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

  let sendAt: Date | null = null;
  if (input.sendAt) {
    const chosen = parseSendAt(input.sendAt, now);
    if (!chosen.ok) throw new InputError(chosen.error);
    sendAt = chosen.at;
  }

  const business = await findBusiness(businessId);
  if (!business) throw new InputError("That business is no longer on file.");

  const wanted = new Set(input.customerRefs.map(String));
  const db = await getDb();
  const customers = wanted.size
    ? await db.collection<CustomerDocument>("customers").find({ businessId, ref: { $in: [...wanted] } }).toArray()
    : [];

  // One text per number: a customer ticked and also typed in gets one, with their name.
  const recipients = new Map<string, { customerRef: string; name: string; fromFile?: true }>();
  let left = 0;
  for (const customer of customers) {
    const to = toE164(customer.phone);
    if (!to || customer.smsOptOut) {
      left += 1;
      continue;
    }
    if (!recipients.has(to)) recipients.set(to, { customerRef: customer.ref, name: customer.name });
  }
  const people = input.people ?? [];
  if (people.length > 0) {
    const refused = new Set(await listOptedOutNumbers(businessId));
    for (const person of people) {
      const to = toE164(person.to);
      if (!to || refused.has(to)) left += 1;
      else if (!recipients.has(to)) recipients.set(to, { customerRef: "", name: cleanName(person.name), fromFile: true });
    }
  }
  for (const to of typed.valid) {
    if (!recipients.has(to)) recipients.set(to, { customerRef: "", name: "" });
  }

  if (recipients.size === 0) {
    throw new InputError(
      left > 0
        ? "None of the people picked can be texted: they opted out or have no mobile number."
        : "Pick at least one customer, add a file, or type a mobile number.",
    );
  }
  if (recipients.size > MAX_CUSTOM_RECIPIENTS) {
    throw new InputError(`One message can go to at most ${MAX_CUSTOM_RECIPIENTS} people. Send it in parts.`);
  }

  const collection = await messages();
  const provider = await smsProviderFor(businessId);
  const sendRef = await openSend(
    businessId,
    {
      kind: "custom",
      body,
      sentBy: by,
      leftOut: left,
      ...(sendAt ? { sendAt } : {}),
      ...(people.length > 0 && input.fileName ? { fileName: input.fileName.slice(0, 120) } : {}),
    },
    now,
    input.requestId,
  );
  if (!sendRef) return "This message had already been taken in, so it was not sent a second time.";

  try {
    await writeCustomTexts(businessId, business.name, body, recipients, sendRef, now);
  } catch (error) {
    // Half a list must not go out, and the person must be able to press Send again.
    await collection.deleteMany({ businessId, sendRef, sendAt: { $type: "null" } });
    await dropSend(businessId, sendRef);
    throw error;
  }
  // Only now, with every text written, may any of them go out.
  await collection.updateMany(
    { businessId, sendRef },
    { $set: { sendAt: sendAt ?? now, status: sendAt ? "scheduled" : "queued", statusNote: sendAt ? "Waiting for its time" : provider ? "Waiting to send" : NO_PROVIDER } },
  );

  const count = recipients.size;
  const texts = `${count} ${count === 1 ? "text" : "texts"}`;
  const skipped = left > 0 ? ` ${left} left out: opted out or no mobile.` : "";
  if (sendAt) {
    const warning = provider ? "" : " No SMS provider is connected yet; without one by then they will not go out.";
    return `${texts} set for ${formatManila(sendAt)}.${skipped}${warning}`;
  }
  if (!provider) return `${count} written, not sent: ${NO_PROVIDER.toLowerCase()}.${skipped}`;
  return `${texts} going out now through ${provider.name}.${skipped}`;
}

/** Writes one text per person, held back by a null `sendAt` until all are written. */
async function writeCustomTexts(
  businessId: string,
  businessName: string,
  body: string,
  recipients: Map<string, { customerRef: string; name: string; fromFile?: true }>,
  sendRef: string,
  now: Date,
): Promise<void> {
  const collection = await messages();
  const people = [...recipients];
  let written = 0;
  let stuck = 0;
  let next = (await highestRef(businessId)) + 1;

  while (written < people.length) {
    const batch = people.slice(written, written + WRITE_BATCH).map(([to, recipient], index): SmsMessageDocument => {
      const ref = `SM-${next + index}`;
      const text = renderTemplate(body, {
        name: recipient.name.trim(),
        business: businessName,
        vehicle: "",
        plate: "",
        due: "",
        link: "",
      });
      return {
        businessId,
        ref,
        kind: "custom",
        vehicleRef: "",
        customerRef: recipient.customerRef,
        to,
        body: text,
        segments: smsSize(text).segments,
        dueKey: ref,
        status: "queued",
        statusNote: "Being written",
        provider: null,
        providerMessageId: null,
        createdAt: now,
        sentAt: null,
        sendRef,
        sendAt: null,
        ...(recipient.fromFile ? { fromFile: true, recipientName: recipient.name } : {}),
      };
    });

    try {
      // In order, so a clash leaves exactly the ones before it written.
      await collection.insertMany(batch, { ordered: true });
      written += batch.length;
      next += batch.length;
      stuck = 0;
    } catch (error) {
      // Someone else took a ref, through either unique index: carry on after
      // the ones that went in, from the highest ref there is now. The other
      // one may be part-way through a batch of its own, so give it a moment,
      // longer each time and never the same for two of them.
      if (!(error instanceof MongoBulkWriteError) || !isDuplicateKey(error)) throw error;
      written += error.insertedCount;
      stuck = error.insertedCount > 0 ? 0 : stuck + 1;
      if (stuck >= 20) throw error;
      await new Promise((resolve) => setTimeout(resolve, Math.random() * 50 * (stuck + 1)));
      next = (await highestRef(businessId)) + 1;
    }
  }
}

/** The numbers of every customer who asked not to be texted, in E.164. */
export async function listOptedOutNumbers(businessId: string): Promise<string[]> {
  const db = await getDb();
  const customers = await db
    .collection<CustomerDocument>("customers")
    .find({ businessId, smsOptOut: true }, { projection: { _id: 0, phone: 1 } })
    .toArray();
  return customers.map((customer) => toE164(customer.phone)).filter((to): to is string => to !== null);
}

// ---- Sending what is due ----------------------------------------------------

/** Texts not yet claimed by a sender, whose time was set: timed ones, and Send now's. */
const HELD: Filter<SmsMessageDocument> = { status: { $in: ["scheduled", "queued"] }, sendAt: { $type: "date" } };

/** Businesses with a text the dispatcher may have to send, or close. */
export async function listDispatchBusinessIds(): Promise<string[]> {
  const collection = await messages();
  return collection.distinct("businessId", {
    $or: [{ status: { $in: ["scheduled", "queued"] }, sendAt: { $exists: true } }, { status: "sending" }],
  });
}

export interface DispatchResult {
  sent: number;
  failed: number;
  /** Closed without being sent: too late, or left behind by a stopped server. */
  dropped: number;
}

/**
 * Sends every text of one business whose time has come, one after another.
 *
 * Safe to run any number of times at once, here or on another server: each
 * text is claimed before it is sent. Whether automatic reminders are on makes
 * no difference: these are messages a person wrote and pressed Send on.
 *
 * `options` is for the check script, which sends through a stand-in.
 */
export async function dispatchDueTexts(
  businessId: string,
  options: { clock?: () => Date; provider?: SmsProvider | null } = {},
): Promise<DispatchResult> {
  const clock = options.clock ?? (() => new Date());
  const collection = await messages();
  const minutesAgo = (minutes: number) => new Date(clock().getTime() - minutes * 60_000);
  const result: DispatchResult = { sent: 0, failed: 0, dropped: 0 };
  const close = async (filter: Filter<SmsMessageDocument>, status: "failed" | "expired", statusNote: string, retryable: boolean) => {
    const closed = await collection.updateMany({ businessId, ...filter }, { $set: { status, statusNote, retryable } });
    result.dropped += closed.modifiedCount;
  };

  // Claimed long ago and never finished: the server stopped mid-send. It may
  // have gone out, so it is closed rather than sent again.
  await close(
    { status: "sending", claimedAt: { $lt: minutesAgo(STUCK_AFTER_MINUTES) } },
    "failed",
    "AEGIS stopped while sending this. It may have gone out, so it is not tried again.",
    false,
  );
  // A list whose writing was cut short. None of it went out.
  await close(
    { status: "queued", sendAt: { $type: "null" }, createdAt: { $lt: minutesAgo(STUCK_AFTER_MINUTES) } },
    "expired",
    "AEGIS stopped while this message was being written. Nothing was sent.",
    false,
  );
  const provider = options.provider === undefined ? await smsProviderFor(businessId) : options.provider;
  await close(
    { ...HELD, sendAt: { $lt: minutesAgo(LATE_LIMIT_MINUTES) } },
    "expired",
    `Not sent: ${provider ? "AEGIS was not able to send at its time" : "no SMS provider was connected at its time"}, and it was more than ${LATE_LIMIT_MINUTES / 60} hours late.`,
    true,
  );

  const business = await findBusiness(businessId);
  if (!business || business.status !== "active" || !business.modules.includes("sms")) return result;
  if (!provider) {
    await collection.updateMany({ businessId, ...HELD, sendAt: { $lte: clock() } }, { $set: { status: "queued", statusNote: NO_PROVIDER } });
    return result;
  }

  for (;;) {
    const due = { businessId, ...HELD, sendAt: { $lte: clock() } };
    const message = await claim(due, { sendAt: 1, _id: 1 });
    if (!message) return result;
    // Asked again for each text: a customer may opt out after a message was timed.
    if (await hasOptedOut(message)) {
      await collection.updateOne(
        { businessId, ref: message.ref, claimedAt: message.claimedAt },
        { $set: { status: "cancelled", statusNote: "Not sent: the customer asked not to be texted" } },
      );
      continue;
    }
    if (await handOver(message, provider)) result.sent += 1;
    else result.failed += 1;
  }
}

/** Whether the person a text is for has since asked not to be texted. A number typed by hand is the sender's own say-so. */
async function hasOptedOut(message: SmsMessageDocument): Promise<boolean> {
  if (message.customerRef) {
    const db = await getDb();
    const customer = await db
      .collection<CustomerDocument>("customers")
      .findOne({ businessId: message.businessId, ref: message.customerRef }, { projection: { smsOptOut: 1 } });
    return customer?.smsOptOut ?? false;
  }
  return message.fromFile ? (await listOptedOutNumbers(message.businessId)).includes(message.to) : false;
}

/**
 * Stops what is left of one send: all of a timed one before its time, or the
 * rest of one going out. A text already claimed by a sender is past stopping.
 */
export async function cancelSend(businessId: string, sendRef: string, by: SmsSender | null = null): Promise<string> {
  const collection = await messages();
  const { modifiedCount } = await collection.updateMany(
    { businessId, sendRef, ...HELD },
    { $set: { status: "cancelled", statusNote: `Cancelled${by ? ` by ${by.name}` : ""}` } },
  );
  if (modifiedCount === 0) throw new InputError("There is nothing left to cancel: its texts have already gone out or been cancelled.");
  const out = await collection.countDocuments({ businessId, sendRef, status: { $in: ["sending", "sent"] } });
  const cancelled = `${modifiedCount} ${modifiedCount === 1 ? "text" : "texts"} cancelled.`;
  return out > 0 ? `${cancelled} ${out} had already gone out.` : `${cancelled} Nothing was sent.`;
}

/**
 * Puts back in line the texts of one send that are known never to have gone
 * out: refused by the provider (no credit, say) or missed because AEGIS was
 * off. Those already sent, and any that may have been, are left alone, so
 * trying again after credit ran out halfway never texts the first half twice.
 */
export async function retrySend(businessId: string, sendRef: string, now = new Date()): Promise<string> {
  const collection = await messages();
  const provider = await smsProviderFor(businessId);
  if (!provider) throw new InputError("No SMS provider is connected, so there is nothing to send through.");
  const { modifiedCount } = await collection.updateMany(
    { businessId, sendRef, status: { $in: ["failed", "expired"] }, retryable: true },
    { $set: { status: "queued", statusNote: "Waiting to send again", sendAt: now, retryable: false } },
  );
  if (modifiedCount === 0) throw new InputError("There is nothing here that can safely be tried again.");
  return `${modifiedCount} ${modifiedCount === 1 ? "text" : "texts"} going out again. Those already sent are not repeated.`;
}

// ---- History ----------------------------------------------------------------

/** The most sends History lists, newest first; anything still to go out is always listed. */
const HISTORY_LIMIT = 200;

type NewSend = Omit<SmsSendDocument, "businessId" | "ref" | "createdAt">;

/**
 * Records one send before its texts are written, so every text can carry its
 * ref. Refs count per business, like the texts' own.
 *
 * With a `requestId` the record's own id is made from it, so the database
 * itself refuses the same message a second time (a double press, or a retry
 * after the connection dropped): null then.
 */
async function openSend(businessId: string, input: NewSend, now: Date): Promise<string>;
async function openSend(businessId: string, input: NewSend, now: Date, requestId: string | undefined): Promise<string | null>;
async function openSend(businessId: string, input: NewSend, now: Date, requestId?: string): Promise<string | null> {
  const collection = await sends();
  const _id = requestId
    ? new ObjectId(createHash("sha256").update(`${businessId}:${requestId}`).digest("hex").slice(0, 24))
    : new ObjectId();
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const refs = await collection.find({ businessId }, { projection: { _id: 0, ref: 1 } }).toArray();
    const highest = refs.reduce((max, doc) => {
      const parsed = Number.parseInt(doc.ref.replace("SB-", ""), 10);
      return Number.isFinite(parsed) && parsed > max ? parsed : max;
    }, 1000);
    const ref = `SB-${highest + 1}`;
    try {
      await collection.insertOne({ _id, businessId, ref, ...input, createdAt: now });
      return ref;
    } catch (error) {
      if (requestId && isDuplicateKey(error, "_id")) return null;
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

const NO_STATUSES = (): Record<SmsStatus, number> => ({ scheduled: 0, queued: 0, sending: 0, sent: 0, failed: 0, expired: 0, cancelled: 0 });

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
  // One timed weeks ahead would otherwise slip off the end of the list before it goes out.
  const pending = await messageCollection.distinct("sendRef", { businessId, status: { $in: ["scheduled", "queued", "sending"] } });
  const [newest, waiting] = await Promise.all([
    sendCollection.find({ businessId }).sort({ createdAt: -1 }).limit(limit).toArray(),
    sendCollection.find({ businessId, ref: { $in: pending.filter((ref) => ref !== undefined) } }).toArray(),
  ]);
  const recorded = [...new Map([...waiting, ...newest].map((send) => [send.ref, send])).values()];

  type Group = { statuses: SmsStatus[]; segments: number; count: number; retryable: number; cancellable: number };
  const RETRYABLE = {
    $sum: { $cond: [{ $and: [{ $eq: ["$retryable", true] }, { $in: ["$status", ["failed", "expired"]] }] }, 1, 0] },
  };
  const CANCELLABLE = {
    $sum: { $cond: [{ $and: [{ $eq: [{ $type: "$sendAt" }, "date"] }, { $in: ["$status", ["scheduled", "queued"]] }] }, 1, 0] },
  };
  const [byRef, legacy] = await Promise.all([
    messageCollection
      .aggregate<Group & { _id: string }>([
        { $match: { businessId, sendRef: { $in: recorded.map((send) => send.ref) } } },
        { $group: { _id: "$sendRef", statuses: { $push: "$status" }, segments: { $sum: "$segments" }, count: { $sum: 1 }, retryable: RETRYABLE, cancellable: CANCELLABLE } },
      ])
      .toArray(),
    messageCollection
      .aggregate<Omit<Group, "retryable" | "cancellable"> & { _id: { at: Date; kind: SmsKind }; body: string }>([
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
          sendAt: send.sendAt ? formatManila(send.sendAt) : null,
          sendAtIso: send.sendAt ? send.sendAt.toISOString() : null,
          fileName: send.fileName ?? null,
          retryable: group?.retryable ?? 0,
          cancellable: group?.cancellable ?? 0,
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
        sendAt: null,
        sendAtIso: null,
        fileName: null,
        retryable: 0,
        cancellable: 0,
      },
    })),
  ];

  const isPending = (send: SmsSend) => send.statuses.scheduled + send.statuses.queued + send.statuses.sending > 0;
  return listed
    .sort((a, b) => b.time - a.time)
    .filter((entry, index) => index < limit || isPending(entry.send))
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

  const names = await customerNames(businessId, docs);
  const number = (ref: string) => Number.parseInt(ref.replace("SM-", ""), 10) || 0;
  return docs.sort((a, b) => number(a.ref) - number(b.ref)).map((doc) => toRecipient(doc, names));
}

/** The names, by ref, of the customers a set of texts went to. */
async function customerNames(businessId: string, docs: SmsMessageDocument[]): Promise<Map<string, string>> {
  const refs = [...new Set(docs.map((doc) => doc.customerRef).filter(Boolean))];
  const db = await getDb();
  const customers = refs.length
    ? await db
        .collection<CustomerDocument>("customers")
        .find({ businessId, ref: { $in: refs } }, { projection: { _id: 0, ref: 1, name: 1 } })
        .toArray()
    : [];
  return new Map(customers.map((customer) => [customer.ref, customer.name]));
}

function toRecipient(doc: SmsMessageDocument, names: Map<string, string>): SmsSendRecipient {
  return {
    ref: doc.ref,
    to: doc.to,
    name: names.get(doc.customerRef) ?? doc.recipientName ?? "",
    body: doc.body,
    status: doc.status,
    statusNote: doc.statusNote,
    sent: doc.sentAt ? formatStamp(doc.sentAt) : null,
    due: doc.kind === "custom" ? null : formatKey(doc.dueKey),
  };
}

const FOUND_LIMIT = 100;

/**
 * Texts to one person, by part of a name or number, newest first: "did we text
 * them, and did it go?" across every send, however old.
 */
export async function findTexts(businessId: string, term: string): Promise<SmsFound[]> {
  const wanted = term.trim().slice(0, 60);
  if (wanted.length < 3) return [];
  const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const byName = { $regex: literal(wanted), $options: "i" };
  const db = await getDb();
  const customers = await db
    .collection<CustomerDocument>("customers")
    .find({ businessId, name: byName }, { projection: { _id: 0, ref: 1 } })
    .limit(500)
    .toArray();
  // Stored as +639…, looked for as 09…, 639… or any run of digits in it.
  const digits = /^[\d\s+()-]+$/.test(wanted) ? wanted.replace(/\D/g, "").replace(/^0+/, "") : "";
  const collection = await messages();
  const docs = await collection
    .find({
      businessId,
      $or: [
        { recipientName: byName },
        ...(customers.length > 0 ? [{ customerRef: { $in: customers.map((customer) => customer.ref) } }] : []),
        ...(digits.length >= 3 ? [{ to: { $regex: digits } }] : []),
      ],
    })
    .sort({ createdAt: -1 })
    .limit(FOUND_LIMIT)
    .toArray();
  const names = await customerNames(businessId, docs);
  return docs.map((doc) => ({
    ...toRecipient(doc, names),
    sendRef: doc.sendRef ?? null,
    kind: doc.kind,
    created: formatStamp(doc.createdAt),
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
  // Texts with a `sendAt` are the dispatcher's, here and below: a message timed
  // for next month must not go out, or expire, with today's reminders.
  const cutoff = new Date(now.getTime() - QUEUE_EXPIRY_DAYS * 86_400_000);
  const expired = (
    await collection.updateMany(
      { businessId, status: "queued", sendAt: { $exists: false }, createdAt: { $lt: cutoff } },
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
        .find({ businessId, status: "queued", sendAt: { $exists: false } }, { projection: { _id: 0, ref: 1 } })
        .sort({ createdAt: 1 })
        .toArray();
      for (const message of queued) {
        const ok = await deliver(businessId, message.ref, provider);
        if (ok === true) sent += 1;
        else if (ok === false) failed += 1;
      }
      note = `${created} written, ${sent} sent, ${failed} failed.`;
    } else {
      const waiting = await collection.countDocuments({ businessId, status: "queued", sendAt: { $exists: false } });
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
