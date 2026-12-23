/**
 * Checks the purchase-order reader's matching rules: which quotations an
 * email may be recorded against as Approved, given what the AI read, with a
 * quotation number and without one (unit, prices, parts and labor).
 *
 *   npm run po:check
 *
 * Pure: no database, no model call, nothing stored. Exits non-zero on a
 * failed case.
 */
import {
  matchQuotations,
  mentionsOpenQuote,
  mergePoReads,
  mightBeApproval,
  parsePoAttachment,
  parsePoBatch,
  pickPoAttachment,
  shouldReadPoAttachment,
  toPoMessageInput,
  type PoQuoteCandidate,
  type PoRead,
} from "@/lib/ai/po-approval-prompt";
import { amountsIn } from "@/lib/ai/po-content-match";
import type { MailAttachmentInfo } from "@/types";

const day = (iso: string) => new Date(`${iso}T09:00:00+08:00`);

type Line = PoQuoteCandidate["lines"][number];
const part = (description: string, peso: number, qty = 1): Line => ({ section: "parts", description, qty, unitPriceCents: peso * 100 });
const labor = (description: string, peso: number): Line => ({ section: "labor", description, qty: 1, unitPriceCents: peso * 100 });

function quote(fields: Partial<PoQuoteCandidate> & { ref: string }): PoQuoteCandidate {
  const lines = fields.lines ?? [];
  const sum = (section: Line["section"]) =>
    lines.filter((line) => line.section === section).reduce((total, line) => total + line.qty * (line.unitPriceCents ?? 0), 0);
  return {
    quoteNumber: "",
    customer: "",
    company: "",
    email: "",
    plate: "",
    makeModel: "",
    partsCents: sum("parts"),
    laborCents: sum("labor"),
    totalCents: sum("parts") + sum("labor"),
    createdAt: day("2026-11-18"),
    ...fields,
    lines,
  };
}

const open = [
  quote({ ref: "QT-1004", customer: "Juan Cruz", company: "Acme Logistics Inc.", email: "purchasing@acmelogistics.ph", createdAt: day("2026-11-18") }),
  quote({ ref: "QT-1005", customer: "Ana Reyes", email: "ana.reyes@gmail.com", createdAt: day("2026-11-19") }),
  quote({ ref: "QT-1006", customer: "Ben Lim", company: "Northwind Fleet", email: "ben@northwind.ph", createdAt: day("2026-11-20") }),
  quote({ ref: "QT-1007", customer: "Carl Tan", company: "Northwind Fleet", email: "carl@northwind.ph", createdAt: day("2026-11-21") }),
];

function message(email: string, from: string, subject: string, body: string, received = "2026-11-22") {
  return { id: "m1", email, from, subject, body, attachments: [] as string[], receivedAt: day(received) };
}

function read(partial: Partial<PoRead>): PoRead {
  return {
    id: "m1",
    isApproval: true,
    poNumber: "PO-77",
    company: "",
    quotationRefs: [],
    plate: "",
    total: "",
    wholeQuotation: true,
    confidence: "high",
    reason: "",
    ...partial,
  };
}

const confirmedRefs = (...args: Parameters<typeof matchQuotations>) => matchQuotations(...args).refs;

let failed = 0;
function check(name: string, actual: unknown, expected: unknown) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `\n      expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`);
}

check(
  "ref written in the email is approved",
  confirmedRefs(message("x@other.com", "X", "PO for QT-1004", "Approved, PO-77 attached."), read({ quotationRefs: ["QT-1004"] }), open),
  ["QT-1004"],
);
check(
  "ref written as 'qt 1004' still matches",
  confirmedRefs(message("x@other.com", "X", "Re: quotation", "go signal on qt 1004 please"), read({}), open),
  ["QT-1004"],
);
check(
  "two refs written, only the one the AI read as approved",
  confirmedRefs(message("x@other.com", "X", "QT-1006 / QT-1007", "QT-1006 approved. QT-1007 still under review."), read({ quotationRefs: ["QT-1006"] }), open),
  ["QT-1006"],
);
check(
  "two refs written and the AI picked neither: nothing",
  confirmedRefs(message("x@other.com", "X", "QT-1006 / QT-1007", "Approved"), read({ quotationRefs: [] }), open),
  [],
);
check(
  "no ref, sender is the quotation's own address",
  confirmedRefs(message("ana.reyes@gmail.com", "Ana Reyes", "Go ahead", "Please proceed."), read({ quotationRefs: ["QT-1005"], confidence: "medium" }), open),
  ["QT-1005"],
);
check(
  "no ref, same company domain",
  confirmedRefs(message("accounting@acmelogistics.ph", "Acme Accounting", "PO", "Attached PO 4500012."), read({ quotationRefs: ["QT-1004"], confidence: "medium" }), open),
  ["QT-1004"],
);
check(
  "no ref, a stranger on gmail the AI matched anyway: nothing",
  confirmedRefs(message("someone@gmail.com", "Someone", "PO", "Approved."), read({ quotationRefs: ["QT-1005"], confidence: "medium" }), open),
  [],
);
check(
  "no ref, AI picked two quotations from one company: nothing",
  confirmedRefs(message("ops@northwind.ph", "Northwind", "PO", "Approved"), read({ quotationRefs: ["QT-1006", "QT-1007"], confidence: "medium" }), open),
  [],
);
check(
  "low confidence is never applied",
  confirmedRefs(message("x@other.com", "X", "QT-1004", "maybe"), read({ confidence: "low" }), open),
  [],
);
check(
  "not an approval is never applied",
  confirmedRefs(message("x@other.com", "X", "QT-1004", "Can you lower the price?"), read({ isApproval: false }), open),
  [],
);
check(
  "an email older than the quotation cannot approve it",
  confirmedRefs(message("x@other.com", "X", "QT-1007", "Approved", "2026-11-20"), read({ quotationRefs: ["QT-1007"] }), open),
  [],
);
check(
  "a ref the AI invented that is not open is dropped",
  confirmedRefs(message("ben@northwind.ph", "Ben", "PO", "ok"), read({ quotationRefs: ["QT-9999"], confidence: "medium" }), open),
  [],
);

// ---- No quotation number: the unit, the prices, the parts and labor --------------

const brakes = [part("Brake pads front", 1_750, 2), part("Rotor disc", 4_000), labor("Replace brake pads and rotor", 1_500)];
const hiace = quote({ ref: "QT-2001", quoteNumber: "1023", plate: "ABC 1234", makeModel: "Toyota Hiace Commuter", lines: brakes });
// The same job on the same model, another plate.
const twin = quote({ ref: "QT-2002", quoteNumber: "1024", plate: "XYZ 5678", makeModel: "Toyota Hiace Commuter", lines: brakes });
const turbo = quote({
  ref: "QT-2003",
  quoteNumber: "AB-2026-014",
  plate: "NBC 4321",
  makeModel: "Isuzu D-Max",
  lines: [part("Turbo repair kit", 8_500), labor("Turbo cleaning", 3_000), labor("Remove/Install turbo", 2_500)],
});
const waiting = [hiace, twin, turbo];
const stranger = (body: string, subject = "Approved") => message("someone@gmail.com", "Someone", subject, body);

check(
  "content: unit, prices, parts and labor from an address nobody knows",
  confirmedRefs(
    stranger("Please proceed. ABC-1234 Hiace: brake pads P3,500, rotor disc P4,000, labor replace brake pads and rotor 1,500."),
    read({ quotationRefs: ["QT-2001"], plate: "ABC-1234" }),
    waiting,
  ),
  ["QT-2001"],
);
check(
  "content: stands even if the AI could not pick",
  confirmedRefs(stranger("Go signal for abc1234, total 9,000.00"), read({ plate: "abc1234", total: "9,000.00" }), waiting),
  ["QT-2001"],
);
check(
  "content: says what it matched on",
  matchQuotations(stranger("Go signal for abc1234, total 9,000"), read({ quotationRefs: ["QT-2001"] }), waiting).basis,
  "plate ABC 1234, total ₱ 9,000.00",
);
check(
  "content: model and total, no plate, only one like it",
  confirmedRefs(stranger("Approved ang D-Max, total PHP 14,000"), read({ quotationRefs: ["QT-2003"], total: "PHP 14,000" }), waiting),
  ["QT-2003"],
);
check(
  "content: parts and labor as two subtotals",
  confirmedRefs(stranger("D-Max turbo: parts 8,500, labor 5,500. Approved."), read({ quotationRefs: ["QT-2003"] }), waiting),
  ["QT-2003"],
);
check(
  "content: every part and labor line and the total, no unit named",
  confirmedRefs(
    stranger("Approved: turbo repair kit 8,500, turbo cleaning 3,000, install turbo 2,500. Total 14,000"),
    read({ quotationRefs: ["QT-2003"], total: "14,000" }),
    waiting,
  ),
  ["QT-2003"],
);
const twins = matchQuotations(stranger("Approved the Hiace brake job, total 9,000"), read({ quotationRefs: ["QT-2001"] }), waiting);
check("content: two identical jobs and no plate: nothing", twins.refs, []);
check("content: and both are suggested to staff", twins.closest, ["QT-2001", "QT-2002"]);
check(
  "content: a plate alone is not enough from a stranger",
  confirmedRefs(stranger("Approved ABC 1234"), read({ quotationRefs: ["QT-2001"], plate: "ABC 1234" }), waiting),
  [],
);
check(
  "content: a total alone is not enough",
  confirmedRefs(stranger("Approved 14,000"), read({ quotationRefs: ["QT-2003"], total: "14,000" }), waiting),
  [],
);
check(
  "content: another plate, same model, job and total: nothing",
  confirmedRefs(
    stranger("Approved Hiace DEF 9999, brake pads and rotor, 9,000"),
    read({ quotationRefs: ["QT-2001"], plate: "DEF 9999", total: "9,000" }),
    [hiace, turbo],
  ),
  [],
);
check(
  "content: another total: nothing",
  confirmedRefs(stranger("ABC 1234 brake pads, rotor, labor. Approved at 8,000"), read({ quotationRefs: ["QT-2001"], total: "8,000" }), waiting),
  [],
);
check(
  "content: a plate and total the AI made up are ignored",
  confirmedRefs(
    stranger("Approved ABC 1234: brake pads 3,500, rotor disc 4,000, labor replace brake pads and rotor 1,500"),
    read({ quotationRefs: ["QT-2001"], plate: "XYZ 5678", total: "14,000" }),
    waiting,
  ),
  ["QT-2001"],
);
check(
  "content: only some of the lines, though the AI missed it: nothing",
  confirmedRefs(stranger("Approved ABC 1234 brake pads 3,500 and rotor disc 4,000"), read({ quotationRefs: ["QT-2001"] }), [
    quote({ ...hiace, lines: [...brakes, labor("Change oil", 500)], totalCents: 950_000 }),
  ]),
  [],
);
check(
  "partial: the AI read that only part is agreed, even with a ref: nothing",
  confirmedRefs(stranger("QT-2001, brake pads only please"), read({ quotationRefs: ["QT-2001"], wholeQuotation: false }), waiting),
  [],
);
check(
  "content: the words say one quotation and the AI another: nothing",
  confirmedRefs(stranger("Approved ABC 1234, 9,000"), read({ quotationRefs: ["QT-2003"] }), waiting),
  [],
);
check(
  "content: one unit approved, the other still under review",
  confirmedRefs(
    stranger("ABC 1234 brake pads and rotor 9,000 approved. XYZ 5678 brake pads and rotor 9,000 still under review."),
    read({ quotationRefs: ["QT-2001"], plate: "ABC 1234" }),
    waiting,
  ),
  ["QT-2001"],
);

check(
  "the shop's own quotation number, as on the customer's copy",
  confirmedRefs(message("x@other.com", "X", "Re: Quotation 1023 from AUTOBLITZ", "Please proceed"), read({}), waiting),
  ["QT-2001"],
);
check("own number with letters needs no lead", confirmedRefs(stranger("ok na po ang ab 2026-014"), read({}), waiting), ["QT-2003"]);
check("a bare number is not a quotation number", confirmedRefs(stranger("Approved. Call me at local 1023"), read({}), waiting), []);

const fleet = [quote({ ...hiace, email: "ops@fleet.ph" }), quote({ ...turbo, email: "ops@fleet.ph" })];
const fromFleet = (body: string) => message("ops@fleet.ph", "Fleet Ops", "PO", body);
check(
  "one sender, two quotations waiting, nothing singles one out: nothing",
  confirmedRefs(fromFleet("Approved, PO-77"), read({ quotationRefs: ["QT-2001"], confidence: "medium" }), fleet),
  [],
);
check(
  "one sender, two quotations waiting, the plate singles one out",
  confirmedRefs(fromFleet("Approved ABC 1234, PO-77"), read({ quotationRefs: ["QT-2001"], confidence: "medium" }), fleet),
  ["QT-2001"],
);
check(
  "an email read before is not approved on its sender alone",
  confirmedRefs({ ...fromFleet("Approved, PO-77"), reread: true }, read({ quotationRefs: ["QT-2001"] }), [fleet[0]]),
  [],
);

const amounts = (text: string) => [...amountsIn(text).keys()].map((cents) => cents / 100);
check("amounts: ways of writing one", amounts("₱12,500 P12500.00 PHP 12,500.00 12.5k"), [12_500]);
check("amounts: not plates, PO numbers or quantities", amounts("ABC1234 PO-4500 QT-1004 2 pcs"), []);

check("prefilter: names a waiting unit with no approval word", mentionsOpenQuote("Paki gawa na po ang ABC-1234", waiting), true);
check("prefilter: names nothing waiting", mentionsOpenQuote("Salamat po, bukas na lang", waiting), false);

check("prefilter: PO wording", mightBeApproval("Purchase Order 4500", ""), true);
check("prefilter: approval wording", mightBeApproval("Re: your quote", "Go signal, thanks"), true);
check("prefilter: unrelated", mightBeApproval("Lunch on Friday?", "See you there"), false);

check(
  "parse drops ids that were not sent and keeps known ones",
  parsePoBatch(
    { messages: [{ id: "m1", isApproval: true, poNumber: " PO-1 ", company: "A", quotationRefs: ["qt-1004"], confidence: "high", reason: "r" }, { id: "zz" }] },
    new Set(["m1"]),
  )?.map((entry) => [entry.id, entry.poNumber, entry.quotationRefs]),
  [["m1", "PO-1", ["QT-1004"]]],
);

const wholeWhen = (limits: unknown) =>
  parsePoBatch({ messages: [{ id: "m1", isApproval: true, limits }] }, new Set(["m1"]))?.[0].wholeQuotation;
check("parse: no limiting words is the whole quotation", [wholeWhen(""), wholeWhen("none")], [true, true]);
check("parse: limiting words, or no answer, is not", [wholeWhen("only the brake pads"), wholeWhen(undefined)], [false, false]);

// ---- Attachments ----------------------------------------------------------------

const att = (filename: string, contentType: string, size: number, inline = false, index = 0): MailAttachmentInfo => ({
  index,
  filename,
  contentType,
  size,
  inline,
});
const logo = att("image001.png", "image/png", 12_000, true, 0);
const poPdf = att("PO_2026-0145.pdf", "application/pdf", 90_000, false, 1);
const otherPdf = att("terms.pdf", "application/pdf", 40_000, false, 2);
const photo = att("IMG_2231.jpg", "image/jpeg", 2_400_000, false, 3);

check("pick: PO-named file first", pickPoAttachment([logo, otherPdf, photo, poPdf])?.filename, "PO_2026-0145.pdf");
check("pick: a PDF before a photo", pickPoAttachment([photo, otherPdf])?.filename, "terms.pdf");
check("pick: a signature logo is never read", pickPoAttachment([logo]), null);
check("pick: a Word file is not readable", pickPoAttachment([att("PO.docx", "application/msword", 30_000)]), null);
check("pick: too big is skipped", pickPoAttachment([att("PO.pdf", "application/pdf", 20 * 1024 * 1024)]), null);

const input = (subject: string, body: string, files: MailAttachmentInfo[] = []) =>
  toPoMessageInput({ messageId: "m1", from: "X", email: "x@acme.ph", subject, body: [body], attachments: files });

check("filenames go with the text, logos do not", input("PO", "", [logo, poPdf]).attachments, ["PO_2026-0145.pdf"]);
check(
  "open the file: text is an approval with no PO number",
  shouldReadPoAttachment(read({ poNumber: "" }), input("Approved", "Please proceed", [otherPdf]), otherPdf),
  true,
);
check(
  "skip the file: text already has PO number and ref at high confidence",
  shouldReadPoAttachment(read({ poNumber: "PO-1", quotationRefs: ["QT-1004"] }), input("PO-1 for QT-1004", "ok", [poPdf]), poPdf),
  false,
);
check(
  "open the file: not an approval in text, but the file is named like a PO",
  shouldReadPoAttachment(read({ isApproval: false }), input("Hello", "see attached", [poPdf]), poPdf),
  true,
);
check(
  "open the file: 'PO attached' with an unnamed scan",
  shouldReadPoAttachment(read({ isApproval: false }), input("Re: quotation", "Our PO is attached.", [photo]), photo),
  true,
);
check(
  "skip the file: photos of a car with no PO wording",
  shouldReadPoAttachment(read({ isApproval: false }), input("Car photos", "Attached are the photos of the dent", [photo]), photo),
  false,
);
check("prefilter sees attachment names", mightBeApproval("Hello", "see attached", ["PO_2026-0145.pdf"]), true);
check("prefilter: 'PO# 4500' in the text", mightBeApproval("Hello", "Here is our PO# 4500123"), true);
check("prefilter: 'P.O. No.' in the text", mightBeApproval("Hello", "P.O. No. 77 attached"), true);
check(
  "prefilter: Tagalog 'po' is not a purchase order",
  mightBeApproval("Kumusta", "Salamat po sa tulong ninyo. Kailan po kayo bukas?"),
  false,
);
check("prefilter: 'Our PO is attached' counts", mightBeApproval("Hi", "Our PO is attached"), true);
check("prefilter: 'photo.jpg' is not a PO file", mightBeApproval("Hi", "", ["photo.jpg", "repo.zip"]), false);

const fromFile = parsePoAttachment(
  {
    isApproval: true,
    poNumber: "PO-2026-0145",
    company: "Acme Logistics Inc.",
    quotationRefs: ["QT-1004"],
    plate: "",
    total: "PHP 3,500.00",
    limits: "",
    confidence: "high",
    reason: "A purchase order from Acme for the brake job.",
    documentText: "PURCHASE ORDER No. PO-2026-0145 · Ref: Quotation QT-1004 · Total PHP 3,500.00",
  },
  "m1",
);
check("parse attachment read", [fromFile?.read.poNumber, fromFile?.read.quotationRefs, fromFile?.documentText.includes("QT-1004")], [
  "PO-2026-0145",
  ["QT-1004"],
  true,
]);
const merged = mergePoReads(read({ poNumber: "", confidence: "medium", quotationRefs: [] }), fromFile!.read);
check("merge: the file fills in the PO number and ref", [merged.poNumber, merged.quotationRefs, merged.confidence], [
  "PO-2026-0145",
  ["QT-1004"],
  "high",
]);
check(
  "merge: 'only the brake pads' in the text outweighs the file",
  mergePoReads(read({ wholeQuotation: false }), fromFile!.read).wholeQuotation,
  false,
);
check(
  "merge: a file that is not a PO leaves the text's reading",
  mergePoReads(read({ poNumber: "X1" }), { ...fromFile!.read, isApproval: false }).poNumber,
  "X1",
);
check(
  "a ref printed only on the attached PO is approved",
  confirmedRefs(
    { ...message("x@other.com", "X", "PO attached", `Please see attached.\nPO_2026-0145.pdf\n${fromFile!.documentText}`) },
    merged,
    open,
  ),
  ["QT-1004"],
);

console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
