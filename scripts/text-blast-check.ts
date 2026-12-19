/**
 * Text Blast rehearsal.
 *
 *   npm run sms:check
 *
 * Part one proves the rules on fixed dates: when a car is due, what the lead
 * days and the 30-day catch-up window do, who is skipped and why, the daytime
 * window, the template and the segment count.
 *
 * Part two runs the real sweep against a throwaway business in the configured
 * database and reads back what it wrote. That is possible because the sweep is
 * addressed by business id and needs no session. It proves the properties that
 * make automatic sending safe: one text per car per due date however often it
 * runs, nothing at night, nothing with the switch off, nothing to someone who
 * opted out, and that with no provider connected a text is `queued` and never
 * `sent`. Everything it writes is removed.
 *
 * No text is sent to anyone: there is no provider to send through.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { TEXT_BLAST_INDEXES } from "@/lib/data/text-blast";
import {
  listReminderRows,
  listSendRecipients,
  listSmsMessages,
  listSmsSends,
  queueManualReminder,
  runReminderSweep,
  saveTextBlastSettings,
  retireRemindersForServicedCar,
  sendCustomMessage,
  setVehicleSchedule,
} from "@/lib/dal/text-blast";
import { InputError } from "@/lib/dal/refs";
import clientPromise from "@/lib/db/mongodb";
import { describeSchedule, scheduleParts } from "@/lib/fleet";
import { getSmsProvider } from "@/lib/sms/provider";
import {
  CUSTOM_PLACEHOLDERS,
  DEFAULT_TEMPLATE,
  cleanSmsSuggestion,
  DEFAULT_TEMPLATE_WITH_LINK,
  countSegments,
  describeReminder,
  MAX_CHARS_PER_SEND,
  MAX_TEMPLATE_LENGTH,
  RELIABLE_UNICODE_SEGMENTS,
  unicodeInSms,
  effectiveTemplate,
  isSendingHour,
  nextReminderKey,
  parseNumbers,
  plainSms,
  reminderDecision,
  startOfManilaDay,
  renderTemplate,
  smsSize,
  smsText,
  splitForSending,
  toE164,
  unknownPlaceholders,
} from "@/lib/text-blast";

// ---- Part one: the rules ----------------------------------------------------

const at = (iso: string) => new Date(iso);
const morning = at("2026-10-02T10:00:00+08:00");
const car = (lastService: string | null, extra: Partial<Parameters<typeof reminderDecision>[0]> = {}) => ({
  lastServiceAt: lastService ? at(lastService) : null,
  intervalMonths: 6,
  ownerPhone: "0917 123 4567",
  ownerOptedOut: false,
  leadDays: 0,
  ...extra,
});

assert.deepEqual(reminderDecision(car("2026-04-02T10:00:00+08:00"), morning), { kind: "send", dueKey: "2026-10-02" }, "due today is sent today");
assert.deepEqual(
  reminderDecision(car("2026-04-03T10:00:00+08:00"), morning),
  { kind: "wait", dueKey: "2026-10-03", sendOn: "2026-10-03" },
  "due tomorrow waits",
);
assert.equal(reminderDecision(car("2026-04-09T10:00:00+08:00", { leadDays: 7 }), morning).kind, "send", "seven days' notice sends a week early");
assert.equal(reminderDecision(car("2026-04-10T10:00:00+08:00", { leadDays: 7 }), morning).kind, "wait");
assert.equal(reminderDecision(car("2026-03-02T10:00:00+08:00", { intervalMonths: 7 }), morning).kind, "send", "a car's own interval is honoured");

// Due Sep 2, 30 days before Oct 2: still inside the catch-up window. Sep 1 is not.
assert.equal(reminderDecision(car("2026-03-02T10:00:00+08:00"), morning).kind, "send", "30 days overdue is still reminded");
assert.deepEqual(
  reminderDecision(car("2026-03-01T10:00:00+08:00"), morning),
  { kind: "skip", reason: "too-old", dueKey: "2026-09-01" },
  "31 days overdue is left for a person",
);

assert.deepEqual(reminderDecision(car(null), morning), { kind: "skip", reason: "no-history", dueKey: null });
assert.equal((reminderDecision(car("2026-04-02T10:00:00+08:00", { ownerOptedOut: true }), morning) as { reason: string }).reason, "opted-out");
assert.equal((reminderDecision(car("2026-04-02T10:00:00+08:00", { ownerPhone: "(082) 221 0000" }), morning) as { reason: string }).reason, "no-mobile");
assert.equal((reminderDecision(car("2026-04-02T10:00:00+08:00", { ownerPhone: "" }), morning) as { reason: string }).reason, "no-mobile");
assert.equal(
  (reminderDecision(car("2026-04-02T10:00:00+08:00", { ownerPhone: "", ownerOptedOut: true }), morning) as { reason: string }).reason,
  "opted-out",
  "the customer's wish is the reason shown first",
);

assert.equal(isSendingHour(at("2026-10-02T08:59:00+08:00")), false);
assert.equal(isSendingHour(at("2026-10-02T09:00:00+08:00")), true);
assert.equal(isSendingHour(at("2026-10-02T17:59:00+08:00")), true);
assert.equal(isSendingHour(at("2026-10-02T18:00:00+08:00")), false);
assert.equal(isSendingHour(at("2026-10-02T02:00:00Z")), true, "10am Manila, whatever this machine's timezone");

const values = { name: "Juan", vehicle: "Toyota Vios 2019", plate: "ABC 1234", due: "Oct 2, 2026", business: "AUTOBLITZ", link: "https://example.test/book/autoblitz" };
assert.equal(
  renderTemplate(DEFAULT_TEMPLATE_WITH_LINK, values),
  "Hi Juan, your Toyota Vios 2019 (ABC 1234) is due for service. Book at https://example.test/book/autoblitz or call us. AUTOBLITZ",
);
assert.equal(renderTemplate("Book at {link} today.", { ...values, link: "" }), "Book at today.", "an empty placeholder leaves no double space");
assert.deepEqual(unknownPlaceholders("Hi {nmae}, {plate} {nmae} {x}"), ["nmae", "x"]);
assert.deepEqual(unknownPlaceholders(DEFAULT_TEMPLATE_WITH_LINK), []);
assert.equal(effectiveTemplate("  ", true), DEFAULT_TEMPLATE_WITH_LINK);
assert.equal(effectiveTemplate(null, false), DEFAULT_TEMPLATE);
assert.equal(effectiveTemplate(" Custom ", false), "Custom");

assert.deepEqual(countSegments("a".repeat(160)), { segments: 1, characters: 160, unicode: false });
assert.equal(countSegments("a".repeat(161)).segments, 2, "161 plain characters is two texts");
assert.equal(countSegments("a".repeat(306)).segments, 2);
assert.equal(countSegments("a".repeat(307)).segments, 3);
assert.equal(countSegments("[]").characters, 4, "brackets cost two each");
assert.deepEqual(countSegments("a".repeat(69) + "ñ"), { segments: 1, characters: 70, unicode: false }, "ñ is in the GSM alphabet");
assert.equal(countSegments("a".repeat(70) + "’").unicode, true, "a curly quote forces Unicode");
assert.equal(countSegments("a".repeat(70) + "’").segments, 2, "…and 71 Unicode characters is two texts");
assert.equal(countSegments("").segments, 0);

// Emoji are kept; a long text with one goes as Unicode and the screen warns about it.
const thanks = `A HEARTFELT THANK YOU ❤️ ${"to all our customers this year. ".repeat(13)}`.trim();
assert.equal(smsText(thanks), thanks, "an emoji is sent as written");
assert.equal(countSegments(smsText(thanks)).segments, 7, "one emoji makes a 450-character text seven parts");
assert.ok(countSegments(smsText(thanks)).segments > RELIABLE_UNICODE_SEGMENTS, "…which the screen warns may not arrive");
assert.deepEqual(unicodeInSms(thanks), ["❤"], "the screen names the emoji, not its invisible selector");
assert.ok(countSegments(smsText("Merry Christmas! 🎄")).segments <= RELIABLE_UNICODE_SEGMENTS, "a short text with an emoji is not warned about");
assert.equal(smsText("👍🎉"), "👍🎉", "a message of only emoji is kept");
// Punctuation with a plain form is still swapped, so a stray curly quote never makes a text Unicode.
assert.equal(smsText("Salamat “po” — ₱500… Cristína\r\n\r\n\r\nSee you!"), 'Salamat "po" - PHP 500... Cristina\n\nSee you!');
assert.equal(countSegments(smsText("Salamat “po” — ₱500… Cristína")).unicode, false);
assert.deepEqual(unicodeInSms("Salamat “po” — Cristína"), [], "swapped punctuation and accents are not reported");
assert.equal(
  renderTemplate("Hi {name}! 🎉 Merry Christmas from {business}’s team", { name: "Ana", business: "AUTOBLITZ", vehicle: "", plate: "", due: "", link: "" }),
  "Hi Ana! 🎉 Merry Christmas from AUTOBLITZ's team",
  "every Text Blast message keeps its emoji and gets plain punctuation",
);
assert.equal(plainSms("Alert 🚨 “new” booking"), 'Alert "new" booking', "owner alerts and AI suggestions still drop emoji");
assert.equal(renderTemplate("Line one\nLine two", { name: "", business: "", vehicle: "", plate: "", due: "", link: "" }), "Line one\nLine two", "line breaks are kept");
assert.ok(MAX_TEMPLATE_LENGTH >= 1300, "a year-end letter of about 1,300 characters fits in one message");
assert.equal(countSegments("a".repeat(1264)).segments, 9, "…and costs nine texts a person in plain text");
console.log("✓ emoji are kept; punctuation goes plain; a long emoji text is flagged");

// The real year-end letter: Semaphore cut it at 1,024 characters, losing the 🎄 line. It now goes as two texts.
const yearEnd = [
  "A HEARTFELT THANK YOU TO OUR VALUED CUSTOMERS ❤️",
  "As 2026 comes to a close, we would like to take a moment to express our deepest gratitude to everyone who has been part of our journey this year.",
  "We know that you have many choices when it comes to taking care of your vehicles, and we are sincerely grateful that you continue to choose us.",
  "To our loyal customers who have been with us through the years, thank you for your unwavering trust and support.",
  "To our new customers, thank you for giving us the opportunity to serve you.",
  "And to those who have recommended us to your family and friends, thank you for believing in our work enough to put your own name behind it.",
  "Every visit, every recommendation, and every piece of feedback has helped us grow. Your continued support also means so much to our hardworking team and their families.",
  "As we welcome 2027, we remain committed to continuously improving, delivering quality workmanship, and serving you with honesty and integrity.",
  "We look forward to serving you for many more years to come.",
  "we wish you and your family Merry Christmas and a Happy New Year! 🎄",
  "May the coming year bring you good health, happiness, prosperity, and countless safe journeys.",
  "Daghang salamat, and may God bless you and your family! ❤️",
].join("\n\n");
const yearEndParts = splitForSending(yearEnd);
assert.equal(yearEndParts.length, 2, "the 1,273-character letter goes as two texts");
assert.ok(yearEndParts.every((part) => part.length <= MAX_CHARS_PER_SEND));
assert.equal(yearEndParts.join("\n\n"), yearEnd, "split at a paragraph, nothing lost");
assert.ok(yearEndParts[1].includes("Merry Christmas and a Happy New Year! 🎄"), "the tree is in what is sent");
assert.equal(smsSize(yearEnd).messages, 2);
assert.deepEqual(splitForSending("Hello"), ["Hello"], "a short text is one send");
assert.ok(splitForSending("x".repeat(2500)).every((part) => part.length <= MAX_CHARS_PER_SEND), "even a run with no spaces is cut to fit");
assert.equal(splitForSending("x".repeat(2500)).join(""), "x".repeat(2500));
console.log("✓ a message longer than one send goes as several, split at a paragraph, nothing cut");

assert.equal(toE164("0917 123 4567"), "+639171234567");
assert.equal(toE164("+63 917 123 4567"), "+639171234567");
assert.equal(toE164("(082) 221 0000"), null);
assert.deepEqual(parseNumbers("0917 123 4567, +63 917 123 4567\n0918-765-4321; (082) 221 0000"), {
  valid: ["+639171234567", "+639187654321"],
  invalid: ["(082) 221 0000"],
});
assert.deepEqual(unknownPlaceholders("Hi {name} {plate}", CUSTOM_PLACEHOLDERS), ["plate"]);
assert.deepEqual(
  reminderDecision(car("2026-09-18T10:00:00+08:00", { intervalDays: 14 }), morning),
  { kind: "send", dueKey: "2026-10-02" },
  "a schedule in days wins over the months",
);
assert.equal(reminderDecision(car("2026-09-18T10:00:00+08:00", { intervalDays: 21 }), morning).kind, "wait");
assert.equal(nextReminderKey({ kind: "wait", dueKey: "2026-10-12", sendOn: "2026-10-09" }, true, "2026-10-02"), "2026-10-09");
assert.equal(nextReminderKey({ kind: "send", dueKey: "2026-10-02" }, true, "2026-10-02"), "2026-10-02");
assert.equal(nextReminderKey({ kind: "wait", dueKey: "2026-10-12", sendOn: "2026-10-09" }, false, "2026-10-02"), null, "nothing goes out with automatic off");
assert.equal(startOfManilaDay(at("2026-10-02T01:00:00+08:00")).toISOString(), "2026-10-01T16:00:00.000Z");
assert.deepEqual(scheduleParts({ intervalMonths: 6, intervalDays: 14 }), { count: 2, unit: "week" });
assert.deepEqual(scheduleParts({ intervalMonths: 6, intervalDays: 10 }), { count: 10, unit: "day" });
assert.deepEqual(scheduleParts({ intervalMonths: 6, intervalDays: null }), { count: 6, unit: "month" });
assert.equal(describeSchedule({ intervalMonths: 1 }), "every month");

// How each outcome reads on the screen. With no provider, nothing may say "Sent".
const on = { automatic: true, providerConnected: false };
const off = { automatic: false, providerConnected: false };
const queuedStatus = describeReminder({ kind: "done", dueKey: "2026-10-02", status: "queued" }, on);
assert.equal(queuedStatus.label, "Not sent yet");
assert.match(queuedStatus.detail, /no SMS provider is connected/);
assert.equal(describeReminder({ kind: "done", dueKey: "2026-10-02", status: "sent" }, on).label, "Sent");
assert.equal(describeReminder({ kind: "send", dueKey: "2026-10-02" }, on).canSendByHand, false, "automatic will do it");
assert.equal(describeReminder({ kind: "send", dueKey: "2026-10-02" }, off).canSendByHand, true, "with automatic off a person can");
assert.match(describeReminder({ kind: "send", dueKey: "2026-10-02" }, off).detail, /automatic reminders are off/);
assert.equal(describeReminder({ kind: "wait", dueKey: "2026-10-12", sendOn: "2026-10-12" }, on).detail, "Will be texted on Oct 12, 2026.");
assert.equal(describeReminder({ kind: "wait", dueKey: "2026-10-12", sendOn: "2026-10-12" }, off).label, "Not due yet");
assert.equal(describeReminder({ kind: "skip", reason: "too-old", dueKey: "2026-06-01" }, on).canSendByHand, true);
for (const reason of ["opted-out", "no-mobile", "no-history"] as const) {
  const status = describeReminder({ kind: "skip", reason, dueKey: null }, on);
  assert.equal(status.label, "Won't be texted");
  assert.equal(status.canSendByHand, false);
  assert.ok(status.detail.length > 10, "every skip says why");
}

console.log("✓ rules: due dates, lead days, 30-day catch-up, skips, daytime window");
console.log("✓ status wording: one status and one reason per car");
console.log("✓ template, placeholders, segment counts, phone format");

// An AI suggestion is made plain SMS before anyone sees it.
assert.equal(
  cleanSmsSuggestion('"**Hi {name},** we’re open Sunday — see you! 🚗\n{business}"'),
  "Hi {name}, we're open Sunday - see you! {business}",
  "markdown, curly quotes, dashes, emoji and line breaks are taken out",
);
assert.equal(cleanSmsSuggestion("- Hi {name}, oil change is ₱1,500 on [date]."), "Hi {name}, oil change is PHP 1,500 on [date].");
assert.equal(countSegments(cleanSmsSuggestion("Salamat po 🙏 {business}")).unicode, false, "never a 70-character part");
console.log("✓ AI suggestions: plain GSM text, no markdown, blanks kept for a person to fill");

// ---- Part two: the real sweep, on a throwaway business -----------------------

assert.equal(getSmsProvider(), null, "this rehearsal expects no provider; with one connected it would send real texts");

const mongo = await new MongoClient(process.env.MONGODB_URI!).connect();
const db = mongo.db(process.env.MONGODB_DB_NAME!);
const businessId = `SMS-CHECK-${randomUUID().slice(0, 8)}`;
const scoped = { businessId };

try {
  for (const index of TEXT_BLAST_INDEXES) {
    await db.collection(index.collection).createIndex(index.keys, index.options ?? {});
  }
  console.log(`✓ ${TEXT_BLAST_INDEXES.length} text blast indexes present on ${process.env.MONGODB_DB_NAME}`);

  await db.collection("businesses").insertOne({
    businessId,
    name: "Check Motors",
    meta: "Throwaway",
    onboarded: "",
    // Stored the old way, with "fleet": it must still read as CRM, so reminders keep running.
    modules: ["bookings", "fleet", "sms"],
    status: "active",
  });

  const customer = (ref: string, phone: string, smsOptOut = false) => ({ ...scoped, ref, name: `Owner ${ref}`, phone, email: "", notes: "", smsOptOut, createdAt: new Date() });
  await db.collection("customers").insertMany([
    customer("CU-1", "0917 000 0001"),
    customer("CU-2", "0917 000 0002", true),
    customer("CU-3", "(082) 221 0000"),
  ]);

  const vehicle = (ref: string, customerRef: string) => ({ ...scoped, ref, customerRef, plate: `CHK ${ref}`, plateKey: `CHK${ref.replace("-", "")}`, make: "Test", model: "Car", year: 2020, colour: "", odometerKm: null, odometerAt: null, intervalMonths: 6, intervalKm: 5000, notes: "", createdAt: new Date() });
  await db.collection("vehicles").insertMany([
    vehicle("VH-1", "CU-1"), // due today
    vehicle("VH-2", "CU-2"), // due today, owner opted out
    vehicle("VH-3", "CU-3"), // due today, landline only
    vehicle("VH-4", "CU-1"), // due next month
    vehicle("VH-5", "CU-1"), // three months overdue
    vehicle("VH-6", "CU-1"), // no history
  ]);

  const service = (ref: string, vehicleRef: string, performedAt: string) => ({ ...scoped, ref, vehicleRef, performedAt: at(performedAt), odometerKm: null, work: "Check", source: "manual", createdAt: new Date() });
  await db.collection("serviceRecords").insertMany([
    service("SR-1", "VH-1", "2026-04-02T10:00:00+08:00"),
    service("SR-2", "VH-2", "2026-04-02T10:00:00+08:00"),
    service("SR-3", "VH-3", "2026-04-02T10:00:00+08:00"),
    service("SR-4", "VH-4", "2026-05-02T10:00:00+08:00"),
    service("SR-5", "VH-5", "2026-01-02T10:00:00+08:00"),
  ]);

  const count = (filter: object = {}) => db.collection("smsMessages").countDocuments({ ...scoped, ...filter });

  const off = await runReminderSweep(businessId, morning);
  assert.equal(off.ran, false, "nothing runs until the switch is on");
  assert.equal(await count(), 0);

  await saveTextBlastSettings(businessId, { enabled: true, template: DEFAULT_TEMPLATE, leadDays: 0 });
  await assert.rejects(saveTextBlastSettings(businessId, { enabled: true, template: "Hi {nmae}", leadDays: 0 }), InputError, "a misspelt placeholder is refused");
  await assert.rejects(saveTextBlastSettings(businessId, { enabled: true, template: DEFAULT_TEMPLATE, leadDays: 31 }), InputError);

  const night = await runReminderSweep(businessId, at("2026-10-02T22:00:00+08:00"));
  assert.equal(night.ran, true);
  assert.equal(night.created, 0, "nothing is written at night");
  assert.equal(await count(), 0);

  const first = await runReminderSweep(businessId, morning);
  assert.equal(first.created, 1, "only the one car that is due, reachable and willing");
  assert.equal(first.sent, 0);
  assert.match(first.note, /no SMS provider/i);

  const second = await runReminderSweep(businessId, morning);
  assert.equal(second.created, 0, "a second run writes nothing");
  assert.equal(await count(), 1);

  const sendCount = () => db.collection("smsSends").countDocuments(scoped);
  const [sweepSend, ...noMore] = await listSmsSends(businessId);
  assert.equal(noMore.length, 0, "a run that writes nothing leaves no send in History");
  assert.equal(sweepSend.ref, "SB-1001");
  assert.equal(sweepSend.kind, "service-due");
  assert.equal(sweepSend.by, "Automatic");
  assert.equal(sweepSend.body, DEFAULT_TEMPLATE, "an automatic send records the template it used");
  assert.equal(sweepSend.recipients, 1);
  assert.deepEqual(sweepSend.statuses, { queued: 1, sent: 0, failed: 0, expired: 0 });

  const [message] = await listSmsMessages(businessId);
  assert.equal(message.vehicleRef, "VH-1");
  assert.equal(message.to, "+639170000001");
  assert.equal(message.status, "queued", "with no provider a text is queued…");
  assert.equal(await count({ status: "sent" }), 0, "…and never recorded as sent");
  assert.match(message.statusNote, /No SMS provider connected/);
  assert.equal(message.body, "Hi Owner CU-1, your Test Car 2020 (CHK VH-1) is due for service. Call us to book your visit. Check Motors");
  assert.equal(message.segments, 1);
  console.log("✓ sweep: off, night, one text per car per due date, queued and not sent");

  const rows = new Map((await listReminderRows(businessId, morning)).map((row) => [row.vehicleRef, row.outcome]));
  assert.deepEqual(rows.get("VH-1"), { kind: "done", dueKey: "2026-10-02", status: "queued" });
  assert.equal((rows.get("VH-2") as { reason: string }).reason, "opted-out");
  assert.equal((rows.get("VH-3") as { reason: string }).reason, "no-mobile");
  assert.equal(rows.get("VH-4")?.kind, "wait");
  assert.equal((rows.get("VH-5") as { reason: string }).reason, "too-old");
  assert.equal((rows.get("VH-6") as { reason: string }).reason, "no-history");

  const checker = { userId: "check", name: "Check Person" };
  await queueManualReminder(businessId, "VH-5", morning, checker);
  assert.equal(await count({ kind: "manual" }), 1, "a person can still remind a long-overdue car");
  await assert.rejects(queueManualReminder(businessId, "VH-5", morning, checker), InputError, "…but only once per due date");
  await assert.rejects(queueManualReminder(businessId, "VH-2", morning), InputError, "never someone who opted out");
  await assert.rejects(queueManualReminder(businessId, "VH-3", morning), InputError, "never without a mobile");
  await assert.rejects(queueManualReminder(businessId, "VH-6", morning), InputError);
  assert.equal(await sendCount(), 2, "a refused reminder leaves no send behind");
  const manualSend = (await listSmsSends(businessId)).find((send) => send.kind === "manual");
  assert.equal(manualSend?.by, "Check Person", "History records who sent it");
  assert.equal(manualSend?.recipients, 1);
  console.log("✓ manual reminders obey the same limits");

  const before = await count();
  const note = await sendCustomMessage(
    businessId,
    // CU-1 is also typed in: one text, with the name. CU-2 opted out, CU-3 has a landline.
    { body: "Hi {name}, we are open this Sunday. {business}", customerRefs: ["CU-1", "CU-2", "CU-3"], numbers: "0917 000 0001\n0918 555 0000" },
    morning,
    checker,
  );
  assert.match(note, /2 written, not sent/, note);
  assert.match(note, /2 left out/, "opted-out and landline customers are left out, and the note says so");
  const custom = (await listSmsMessages(businessId)).filter((sms) => sms.kind === "custom");
  assert.equal(custom.length, 2);
  assert.equal(await count(), before + 2);
  const named = custom.find((sms) => sms.to === "+639170000001");
  const typedIn = custom.find((sms) => sms.to === "+639185550000");
  assert.equal(named?.body, "Hi Owner CU-1, we are open this Sunday. Check Motors");
  assert.equal(typedIn?.body, "Hi, we are open this Sunday. Check Motors", "{name} closes up for a typed number");
  assert.equal(named?.status, "queued", "with no provider, still never sent");
  await sendCustomMessage(businessId, { body: "Second note", customerRefs: [], numbers: "09185550000" }, morning);
  assert.equal(await count({ kind: "custom" }), 3, "custom texts never collide under the per-car index");
  await assert.rejects(sendCustomMessage(businessId, { body: "Hi {plate}", customerRefs: ["CU-1"], numbers: "" }, morning), InputError, "car placeholders are refused");
  await assert.rejects(sendCustomMessage(businessId, { body: "Hi", customerRefs: ["CU-2"], numbers: "" }, morning), InputError, "nobody textable");
  await assert.rejects(sendCustomMessage(businessId, { body: "Hi", customerRefs: [], numbers: "(082) 221 0000" }, morning), InputError, "a landline is refused");
  await assert.rejects(sendCustomMessage(businessId, { body: "  ", customerRefs: ["CU-1"], numbers: "" }, morning), InputError);
  assert.equal(await sendCount(), 4, "two custom sends recorded, none for the refused ones");

  const customSend = (await listSmsSends(businessId)).find((send) => send.kind === "custom" && send.recipients === 2);
  assert.ok(customSend, "the custom send is in History");
  assert.equal(customSend.body, "Hi {name}, we are open this Sunday. {business}", "History shows the message as written");
  assert.equal(customSend.by, "Check Person");
  assert.equal(customSend.leftOut, 2);
  assert.equal(customSend.statuses.queued, 2);
  const went = await listSendRecipients(businessId, customSend.key);
  assert.deepEqual(went.map((recipient) => [recipient.name, recipient.to, recipient.status]), [
    ["Owner CU-1", "+639170000001", "queued"],
    ["", "+639185550000", "queued"],
  ], "each recipient with their own status, typed numbers without a name");
  assert.deepEqual(await listSendRecipients(businessId, "SB-404"), []);
  assert.deepEqual(await listSendRecipients(businessId, "not a key"), []);
  const rowsAfter = new Map((await listReminderRows(businessId, morning)).map((row) => [row.vehicleRef, row.outcome]));
  assert.equal(rowsAfter.get("VH-4")?.kind, "wait", "a custom text does not count as anyone's reminder");
  console.log("✓ messages written by hand: one per number, opt-outs respected, no clash with reminders");

  await db.collection("smsMessages").updateOne({ ...scoped, vehicleRef: "VH-1" }, { $set: { createdAt: at("2026-09-17T10:00:00+08:00") } });
  const later = await runReminderSweep(businessId, morning);
  assert.equal(later.expired, 1, "a text queued for more than 14 days is retired");
  assert.equal(later.created, 0, "…and is not written again for the same due date");
  assert.equal(await count({ status: "expired" }), 1);

  const business = await db.collection("businesses").findOne({ businessId });
  assert.ok(business?.textBlast?.lastRunAt, "each run records when it ran");
  assert.match(business?.textBlast?.lastRunNote ?? "", /expired/);
  console.log("✓ stale queued texts expire; each run is recorded");

  // VH-4: last service May 2, every 6 months, so due Nov 2 and waiting.
  const vh4 = async () => (await listReminderRows(businessId, morning)).find((row) => row.vehicleRef === "VH-4")!;
  assert.equal((await vh4()).outcome.dueKey, "2026-11-02");
  const weekly = await setVehicleSchedule(businessId, "VH-4", { count: 22, unit: "week" });
  assert.equal((await vh4()).intervalDays, 154, "weeks are kept as days");
  assert.deepEqual((await vh4()).outcome, { kind: "wait", dueKey: "2026-10-03", sendOn: "2026-10-03" }, "the due date follows the car's own schedule");
  assert.match(weekly, /every 22 weeks/);
  assert.match(weekly, /Oct 3, 2026/, "the note says when the next text goes out");
  await setVehicleSchedule(businessId, "VH-4", { count: 10, unit: "day" });
  assert.equal((await vh4()).outcome.kind, "skip", "May 12 is long past: left for a person");
  await setVehicleSchedule(businessId, "VH-4", { count: 6, unit: "month" });
  assert.equal((await vh4()).intervalDays, null, "back to months clears the days");
  assert.equal((await vh4()).outcome.dueKey, "2026-11-02");
  await assert.rejects(setVehicleSchedule(businessId, "VH-4", { count: 0, unit: "day" }), InputError);
  await assert.rejects(setVehicleSchedule(businessId, "VH-4", { count: 37, unit: "month" }), InputError);
  await assert.rejects(setVehicleSchedule(businessId, "VH-4", { count: 2, unit: "year" as "day" }), InputError);
  await assert.rejects(setVehicleSchedule(businessId, "VH-404", { count: 2, unit: "week" }), InputError);
  console.log("✓ each car's schedule can be set in days, weeks or months, and its reminder follows");

  const waiting = (dueKey: string, ref: string) => ({ ...scoped, ref, kind: "manual", vehicleRef: "VH-4", customerRef: "CU-1", to: "+639170000001", body: "x", segments: 1, dueKey, status: "queued", statusNote: "", provider: null, providerMessageId: null, createdAt: morning, sentAt: null });
  await db.collection("smsMessages").insertMany([waiting("2026-09-01", "SM-9001"), waiting("2026-11-02", "SM-9002")]);
  assert.equal(await retireRemindersForServicedCar(businessId, "VH-4", "Serviced before it was sent", morning), 1);
  assert.equal((await db.collection("smsMessages").findOne({ ...scoped, ref: "SM-9001" }))?.status, "expired", "a text for an old due date is retired");
  assert.equal((await db.collection("smsMessages").findOne({ ...scoped, ref: "SM-9002" }))?.status, "queued", "…one for the current due date stays");
  console.log("✓ a car serviced or rescheduled drops texts for its old due date");

  // SM-9001 and SM-9002 carry no sendRef, like texts written before sends were
  // recorded: History groups them by the moment they were written.
  const older = (await listSmsSends(businessId)).find((send) => send.ref === null);
  assert.ok(older, "texts from before sends were recorded still show in History");
  assert.equal(older.by, "Not recorded");
  assert.equal(older.recipients, 2);
  assert.deepEqual(older.statuses, { queued: 1, sent: 0, failed: 0, expired: 1 });
  assert.deepEqual((await listSendRecipients(businessId, older.key)).map((recipient) => recipient.ref), ["SM-9001", "SM-9002"]);
  console.log("✓ History: each send with who, what, how many and every recipient's status");
} finally {
  for (const name of ["smsMessages", "smsSends", "serviceRecords", "vehicles", "customers", "businesses"]) {
    await db.collection(name).deleteMany(scoped);
  }
  await mongo.close();
  await (await clientPromise).close();
}

console.log("✓ test records removed; no text was sent to anyone");
