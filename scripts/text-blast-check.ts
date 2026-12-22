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
 * Then messages people write: lists read from files, timed sending, and the rule
 * that a text never goes out twice, sent through a stand-in that only counts.
 *
 * No text is sent to anyone: there is no provider to send through, and any
 * attempt to reach the internet stops the check.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { MongoClient } from "mongodb";
import { TEXT_BLAST_INDEXES } from "@/lib/data/text-blast";
import {
  cancelSend,
  dispatchDueTexts,
  findTexts,
  listDispatchBusinessIds,
  listReminderRows,
  listSendRecipients,
  listSmsMessages,
  listSmsSends,
  queueManualReminder,
  runReminderSweep,
  saveTextBlastSettings,
  retireRemindersForServicedCar,
  retrySend,
  sendCustomMessage,
  setVehicleSchedule,
} from "@/lib/dal/text-blast";
import { InputError } from "@/lib/dal/refs";
import clientPromise from "@/lib/db/mongodb";
import { describeSchedule, scheduleParts } from "@/lib/fleet";
import { cleanName, findColumns, readMobile, readPeople, reviewPeople } from "@/lib/recipient-file";
import { FileReadError, readRecipientFile } from "@/lib/recipient-file-read";
import { getSmsProvider, type SmsProvider } from "@/lib/sms/provider";
import { buildXlsx, zip } from "@/lib/xlsx";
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
  parseSendAt,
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

globalThis.fetch = (() => {
  throw new Error("This check must never reach the internet.");
}) as typeof fetch;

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

// ---- A list from a file: made-up people, in the shape of the shop's own list --

const good = (raw: string) => {
  const reading = readMobile(raw);
  return reading.ok ? reading.to : null;
};
for (const written of ["0917 123 4567", "9171234567", "+63 917 123 4567", "639171234567", "+63 0917-123-4567", "0917/123/4567", "0917.123.4567"]) {
  assert.equal(good(written), "+639171234567", written);
}
assert.deepEqual(readMobile("0917 123 4567 / 0918 765 4321"), { ok: true, to: "+639171234567", others: 1 }, "two numbers in a cell: the first");
assert.equal(good("(082) 221 0000 / 0918 765 4321"), "+639187654321", "a landline beside a mobile is passed over");
for (const wrong of ["1234567", "917123456", "96312345678", "9.17E+09", "none", "(082) 221 0000"]) assert.equal(good(wrong), null, wrong);
assert.match((readMobile("9.17E+09") as { problem: string }).problem, /shortened/, "a number Excel cut short is not guessed at");
assert.deepEqual(parseNumbers("9171234567").valid, ["+639171234567"], "a number pasted from Excel works typed in too");
assert.equal(cleanName("PE帽A CRUZ /"), "PEÑA CRUZ", "ñ broken by a wrong encoding is put right");
assert.equal(cleanName("  Maria   Pe帽a "), "Maria Peña");
assert.equal(cleanName("{name}"), "name", "a name cannot become a placeholder");

const listRows: (string | number | null)[][] = [
  ["Ana Reyes", 9170000101],
  ["Ben Santos", "0917 000 0102"],
  ["ANA REYES", 9170000101],
  ["Carla Peña", 9170000101],
  ["Dino Lim", 9170001],
  ["Ella Tan", null],
  ["Fe & Gil <Co>", 9170000104],
];
const sheet = buildXlsx("text", [{ header: "NAME", width: 24 }, { header: "CONTACT#", width: 20 }], listRows);
const [table] = readRecipientFile("list.xlsx", sheet);
const columns = findColumns(table.rows);
assert.deepEqual(columns, { numberColumn: 1, nameColumn: 0, headingRow: 0 }, "the columns are found by themselves");
const reviewed = reviewPeople(readPeople(table, columns!), ["+639170000104"]);
assert.deepEqual(
  reviewed.map((person) => [person.row, person.state, person.note]),
  [
    [2, "ok", ""],
    [3, "ok", ""],
    [4, "duplicate", "Same number as row 2"],
    [5, "duplicate", "Same number as row 2 (Ana Reyes)"],
    [6, "invalid", "7 digits; a mobile has 11"],
    [7, "missing", "No number"],
    [8, "opted-out", "Asked not to be texted"],
  ],
  "every row is accounted for, with the row number Excel shows",
);
assert.equal(reviewed[6].name, "Fe & Gil <Co>");
assert.equal(reviewPeople(readPeople(table, columns!), [], { 6: "0917 000 0105" })[4].state, "ok", "a number put right on screen counts");
assert.equal(reviewPeople(readPeople(table, columns!), [], { 6: "0917 000 0102" })[4].state, "duplicate", "…unless someone already has it");

const csv = (text: string) => readRecipientFile("list.csv", new TextEncoder().encode(text))[0].rows;
assert.deepEqual(csv('NAME,CONTACT#\r\n"Cruz, Ana",0917 000 0101\r\n'), [{ row: 1, cells: ["NAME", "CONTACT#"] }, { row: 2, cells: ["Cruz, Ana", "0917 000 0101"] }]);
const ansi = readRecipientFile("list.csv", Uint8Array.from(Buffer.from("Pe\u00f1a,09170000101", "latin1")))[0].rows;
assert.equal(ansi[0].cells[0], "Peña", "Excel's plain CSV keeps its ñ");
const swapped = findColumns(csv("Plate,Phone No.,Customer\nABC 1234,09170000101,Ana\nXYZ 9876,09170000102,Ben"));
assert.deepEqual(swapped, { numberColumn: 1, nameColumn: 2, headingRow: 0 }, "other columns and another order");
const bare = csv("09170000101,Ana\n09170000102,Ben");
assert.deepEqual(findColumns(bare), { numberColumn: 0, nameColumn: 1, headingRow: -1 }, "no headings: the first row is a person");
const notes = readRecipientFile("list.txt", new TextEncoder().encode("Please text these people\n1. Ana Reyes - 0917 000 0101\nBen: 09170000102\nDino 0917000"))[0];
assert.deepEqual(notes.rows, [
  { row: 2, cells: ["Ana Reyes", "0917 000 0101"] },
  { row: 3, cells: ["Ben", "09170000102"] },
  { row: 4, cells: ["Dino", "0917000"] },
]);
const wordCell = (text: string) => `<w:tc><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:tc>`;
const wordRow = (...cells: string[]) => `<w:tr>${cells.map(wordCell).join("")}</w:tr>`;
const word = readRecipientFile(
  "list.docx",
  zip({
    "word/document.xml": `<w:document><w:body><w:p><w:r><w:t>For December</w:t></w:r></w:p><w:tbl>${wordRow("Customer", "Mobile No.")}${wordRow("Ana", "0917 000 0101")}${wordRow("Ben", "0917 000")}</w:tbl><w:p><w:r><w:t>Carla</w:t></w:r><w:r><w:tab/><w:t>0917 000 0103</w:t></w:r></w:p></w:body></w:document>`,
  }),
);
assert.deepEqual(word.map((part) => [part.name, part.rows.map((row) => row.cells)]), [
  ["Table 1", [["Customer", "Mobile No."], ["Ana", "0917 000 0101"], ["Ben", "0917 000"]]],
  ["Text", [["Carla", "0917 000 0103"]]],
], "a Word table, and the lines outside it");
assert.throws(() => readRecipientFile("a.pdf", new TextEncoder().encode("%PDF-1.7")), FileReadError);
assert.throws(() => readRecipientFile("a.xls", Uint8Array.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0])), /older Excel/);
assert.throws(() => readRecipientFile("a.xlsx", new TextEncoder().encode("PK damaged")), FileReadError);
assert.throws(() => readRecipientFile("a.xlsx", new TextEncoder().encode("0917 000 0101")), /damaged/);
assert.throws(() => readRecipientFile("photo.jpg", new TextEncoder().encode("0917 000 0101")), /Use .xlsx/);
assert.throws(() => readRecipientFile("a.xlsx", sheet.slice(0, 900)), FileReadError, "a file cut short is refused, not half read");
assert.equal(findColumns(csv("Item,Price\nOil,1500")), null, "a file with no mobiles in it");
console.log("✓ lists from files: Excel, Word, CSV and text; lost zeros, repeats, wrong and missing numbers");

const noon = at("2026-12-22T12:00:00+08:00");
assert.deepEqual(parseSendAt("2026-12-24T09:00", noon), { ok: true, at: at("2026-12-24T01:00:00Z") }, "read as Manila time whatever this computer is set to");
for (const refused of ["2026-12-22T11:59", "2026-12-22T12:00", "2028-01-01T09:00", "2027-02-30T09:00", "tomorrow", ""]) {
  assert.equal(parseSendAt(refused, noon).ok, false, refused);
}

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
  const none = { scheduled: 0, queued: 0, sending: 0, sent: 0, failed: 0, expired: 0, cancelled: 0 };
  assert.deepEqual(sweepSend.statuses, { ...none, queued: 1 });
  assert.equal(sweepSend.cancellable, 0, "a reminder waiting on the sweep is not a message to cancel");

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
  assert.deepEqual(older.statuses, { ...none, queued: 1, expired: 1 });
  assert.deepEqual((await listSendRecipients(businessId, older.key)).map((recipient) => recipient.ref), ["SM-9001", "SM-9002"]);
  console.log("✓ History: each send with who, what, how many and every recipient's status");

  // ---- Messages people write, sent through a stand-in -------------------------

  /** Counts every text handed to it, takes a moment like a real provider, and can be told to fail. */
  const outbox: string[] = [];
  let answer: () => Awaited<ReturnType<SmsProvider["send"]>> = () => ({ ok: true, id: "stand-in" });
  const standIn: SmsProvider = {
    name: "stand-in",
    async send(to) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const result = answer();
      if (result.ok) outbox.push(to);
      return result;
    },
  };
  const dispatch = (iso: string) => dispatchDueTexts(businessId, { clock: () => at(iso), provider: standIn });
  const texts = (filter: object) => db.collection("smsMessages").find({ ...scoped, ...filter }).toArray();
  const newest = async () => (await listSmsSends(businessId))[0];

  // Earlier parts left texts waiting with no provider. They are retired, not let loose.
  const strays = await dispatch("2026-12-22T09:00:00+08:00");
  assert.equal(strays.sent, 0);
  assert.equal(outbox.length, 0, "texts that waited too long for a provider never go out");
  assert.equal(await count({ ref: "SM-9002", status: "queued" }), 1, "texts from before timed messages are left alone");

  const people = Array.from({ length: 12 }, (_, i) => ({ to: `+6391700002${String(i).padStart(2, "0")}`, name: `Person ${i}` }));
  const morningOf = at("2026-12-22T09:00:00+08:00");
  const timed = { body: "Hi {name}, see you. {business}", customerRefs: ["CU-1"], numbers: "", people, fileName: "list.xlsx", sendAt: "2026-12-24T09:00", requestId: "one" };
  assert.match(await sendCustomMessage(businessId, timed, morningOf, checker), /13 texts set for Thu, Dec 24, 2026 · 9:00 AM/);
  assert.match(await sendCustomMessage(businessId, timed, morningOf, checker), /not sent a second time/, "the same press twice is one message");
  assert.equal(await count({ status: "scheduled" }), 13);
  const plan = await newest();
  assert.deepEqual([plan.sendAt, plan.fileName, plan.cancellable, plan.statuses.scheduled], ["Thu, Dec 24, 2026 · 9:00 AM", "list.xlsx", 13, 13]);
  assert.ok((await listDispatchBusinessIds()).includes(businessId));

  await dispatch("2026-12-24T08:59:00+08:00");
  await runReminderSweep(businessId, at("2026-12-24T08:59:59+08:00"));
  await runReminderSweep(businessId, at("2027-01-20T10:00:00+08:00"));
  assert.equal(outbox.length, 0, "nothing goes out early");
  assert.equal(await count({ status: "scheduled" }), 13, "…and the reminder sweep neither sends nor expires it");

  await db.collection("customers").updateOne({ ...scoped, ref: "CU-1" }, { $set: { smsOptOut: true } });
  await Promise.all(Array.from({ length: 6 }, () => dispatch("2026-12-24T09:00:00+08:00")));
  assert.equal(outbox.length, 12, "six senders at once, and each text goes out once");
  assert.equal(new Set(outbox).size, 12, "nobody is texted twice");
  assert.ok(!outbox.includes("+639170000001"), "someone who opted out after it was timed is not texted");
  await db.collection("customers").updateOne({ ...scoped, ref: "CU-1" }, { $set: { smsOptOut: false } });
  await dispatch("2026-12-24T09:05:00+08:00");
  assert.equal(outbox.length, 12, "a later turn sends nothing again");
  assert.deepEqual((await newest()).statuses, { ...none, sent: 12, cancelled: 1 });
  assert.equal((await listSendRecipients(businessId, plan.key))[1].name, "Person 0", "History shows the name the file had");
  assert.equal((await findTexts(businessId, "person 3")).length, 1, "a person is found by name…");
  assert.equal((await findTexts(businessId, "0917 000 0203"))[0].name, "Person 3", "…or by number");
  assert.deepEqual(await findTexts(businessId, ".*"), [], "a search is taken as written");
  console.log("✓ timed messages: Manila time, never early, once each however many senders run, opt-outs honoured");

  const one = (over: object = {}) => ({ body: "Hi {name}", customerRefs: [], numbers: "0918 555 0001, 0918 555 0002, 0918 555 0003", sendAt: "2026-12-26T09:00", ...over });
  await sendCustomMessage(businessId, one(), at("2026-12-25T09:00:00+08:00"), checker);
  const doomed = await newest();
  assert.match(await cancelSend(businessId, doomed.key, checker), /3 texts cancelled\. Nothing was sent/);
  await dispatch("2026-12-26T09:00:00+08:00");
  assert.equal(outbox.length, 12, "a cancelled message never goes out");
  await assert.rejects(cancelSend(businessId, doomed.key, checker), InputError, "nothing left to cancel");
  await assert.rejects(cancelSend("SOMEONE-ELSE", plan.key, checker), InputError, "never another business's");

  await sendCustomMessage(businessId, one(), at("2026-12-25T10:00:00+08:00"), checker);
  const late = await dispatch("2026-12-26T12:01:00+08:00");
  assert.deepEqual([late.sent, late.dropped], [0, 3], "over three hours late is dropped, not sent at the wrong time");
  assert.equal((await newest()).retryable, 3, "…and can be tried again, since it never went out");
  console.log("✓ cancelling before it goes out; a message missed by hours is not sent late");

  // Credit runs out after the first text, and the last answer is unclear.
  await sendCustomMessage(businessId, one({ sendAt: null }), at("2026-12-27T09:00:00+08:00"), checker);
  const answers: (typeof answer)[] = [
    () => ({ ok: true, id: "1" }),
    () => ({ ok: false, error: "No credit" }),
    () => {
      throw new Error("The operation timed out");
    },
  ];
  answer = () => answers.shift()!();
  const mixed = await dispatch("2026-12-27T09:00:00+08:00");
  assert.deepEqual([mixed.sent, mixed.failed], [1, 2]);
  const half = await newest();
  assert.equal(half.retryable, 1, "only the clear refusal may be tried again; a timeout may have gone out");
  await assert.rejects(retrySend(businessId, half.key), InputError, "with no provider there is nothing to try through");

  // A server that stopped mid-send leaves a claimed text: closed, never resent.
  await db.collection("smsMessages").updateOne({ ...scoped, sendRef: half.key, status: "sent" }, { $set: { status: "sending", claimedAt: at("2026-12-27T09:00:00+08:00") } });
  answer = () => ({ ok: true, id: "again" });
  const before2 = outbox.length;
  await dispatch("2026-12-27T09:09:00+08:00");
  assert.equal((await texts({ sendRef: half.key, status: "sending" })).length, 1, "a text being sent right now is left to its sender");
  await dispatch("2026-12-27T09:11:00+08:00");
  assert.equal(outbox.length, before2, "a text left mid-send is not sent again");
  const stuck = (await texts({ sendRef: half.key, statusNote: { $regex: "stopped while sending" } }))[0];
  assert.deepEqual([stuck?.status, stuck?.retryable], ["failed", false]);

  // A list whose writing was cut short is closed too.
  await db.collection("smsMessages").insertOne({ ...waiting("half-written", "SM-9100"), vehicleRef: "", kind: "custom", sendRef: half.key, sendAt: null, createdAt: at("2026-12-27T09:00:00+08:00") });
  await dispatch("2026-12-27T09:11:00+08:00");
  assert.equal(await count({ ref: "SM-9100", status: "expired" }), 1);
  assert.equal(outbox.length, before2);

  // Big lists are saved in batches. Two at the same moment fight over text
  // numbers, and each still has to end up whole.
  const crowd = (prefix: string) => Array.from({ length: 450 }, (_, i) => ({ to: `+6391${prefix}${String(i).padStart(4, "0")}`, name: `P${i}` }));
  await Promise.all(
    ["8001", "8002", "8003"].map((prefix) =>
      sendCustomMessage(businessId, { body: `List ${prefix}`, customerRefs: [], numbers: "", people: crowd(prefix), sendAt: "2026-12-30T09:00", requestId: prefix }, at("2026-12-28T08:00:00+08:00"), checker),
    ),
  );
  for (const prefix of ["8001", "8002", "8003"]) {
    const list = await texts({ body: `List ${prefix}` });
    assert.equal(list.length, 450);
    assert.equal(new Set(list.map((text) => text.to)).size, 450, "each person once");
    assert.equal(new Set(list.map((text) => text.sendRef)).size, 1);
    assert.ok(list.every((text) => text.status === "scheduled" && text.sendAt instanceof Date), "none left half-written");
  }
  await db.collection("smsMessages").deleteMany({ ...scoped, body: { $regex: "^List 800" } });
  console.log("✓ big lists: three saved at once, 450 people each, none missing, repeated or mixed up");

  await db.collection("businesses").updateOne(scoped, { $set: { modules: ["bookings", "fleet"] } });
  await sendCustomMessage(businessId, one({ sendAt: null }), at("2026-12-28T09:00:00+08:00"), checker);
  await dispatch("2026-12-28T09:00:00+08:00");
  assert.equal(outbox.length, before2, "with Text Blast switched off for the business, nothing goes out");
  console.log("✓ failures: a refusal can be tried again, anything unclear never is; a stopped server resends nothing");
} finally {
  for (const name of ["smsMessages", "smsSends", "serviceRecords", "vehicles", "customers", "businesses"]) {
    await db.collection(name).deleteMany(scoped);
  }
  await mongo.close();
  await (await clientPromise).close();
}

console.log("✓ test records removed; no text was sent to anyone");
