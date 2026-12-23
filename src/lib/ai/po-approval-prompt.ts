import { clip } from "@/lib/format";
import { plateKey } from "@/lib/fleet";
import { formatPeso } from "@/lib/quotations";
import type { MailAttachmentInfo } from "@/types";
import {
  CLEAR_LEAD,
  amountsIn,
  matchContent,
  mentionsPlate,
  statedAmount,
  type QuoteContentForMatch,
} from "./po-content-match";

/**
 * What the purchase-order reader asks the model, and the checks its answer
 * must pass before anything is recorded on a quotation.
 *
 * Free of `server-only` and of the database, like `mail-triage-prompt.ts`, so
 * the prompt and the matching rules can be exercised from a script.
 *
 * The reader only ever records a quotation as Approved. It never makes a job
 * order: staff decide that. And it is biased one way: an approval it cannot
 * tie to a quotation with certainty is left for a person ("review"), because
 * a quotation wrongly marked Approved costs more than a person typing a PO
 * number in.
 */

/**
 * Bump when the prompt or the rules change: every recent email is read again.
 * v2: attachment filenames go with the text, and a PO attached as a PDF or
 * photo is opened when the text leaves the approval unclear.
 * v3: an email that gives no quotation number is matched on the unit, the
 * prices and the parts and labor it lists.
 */
export const PO_PROMPT_VERSION = 3;

/** Emails per request. */
export const PO_BATCH_SIZE = 5;

/** Characters of each email's text sent to the model: room for a list of parts and labor with prices. */
export const PO_BODY_BUDGET = 2_500;

/** Open quotations listed to the model per request, newest first. */
export const PO_MAX_QUOTES = 40;

/** Only mail this recent is read; older approvals are not news. */
export const PO_LOOKBACK_DAYS = 14;

/** Lines of each open quotation shown to the model. All of them are compared in `matchContent`. */
export const PO_MAX_QUOTE_LINES = 10;

export const PO_TOKENS_PER_MESSAGE = 200;

export type PoConfidence = "high" | "medium" | "low";

/** One email's reading, after validation. */
export interface PoRead {
  id: string;
  isApproval: boolean;
  poNumber: string;
  company: string;
  quotationRefs: string[];
  /** The plate the approved work is for, as written, or "". */
  plate: string;
  /** The total approved, as written, or "". */
  total: string;
  /** False when only some of the work, or another price, is agreed to. */
  wholeQuotation: boolean;
  confidence: PoConfidence;
  reason: string;
}

/** What the model is shown of one email. */
export interface PoMessageInput {
  id: string;
  from: string;
  email: string;
  subject: string;
  body: string;
  /** Names of the files attached, e.g. "PO_2026-0145.pdf". The files themselves are not sent with the text. */
  attachments: string[];
}

/** What the model is shown of one open quotation. */
export interface PoQuoteInput {
  ref: string;
  quoteNumber: string;
  customer: string;
  company: string;
  email: string;
  plate: string;
  vehicle: string;
  parts: string;
  labor: string;
  total: string;
  /** "Brake pads x2 @ ₱ 1,750.00" */
  lines: string[];
  date: string;
}

export function toPoQuoteInput(quote: PoQuoteCandidate & { quoteDate: string }): PoQuoteInput {
  return {
    ref: quote.ref,
    quoteNumber: quote.quoteNumber,
    customer: quote.customer,
    company: quote.company,
    email: quote.email,
    plate: quote.plate,
    vehicle: quote.makeModel,
    parts: formatPeso(quote.partsCents),
    labor: formatPeso(quote.laborCents),
    total: formatPeso(quote.totalCents),
    lines: quote.lines
      .slice(0, PO_MAX_QUOTE_LINES)
      .map(
        (line) =>
          `${clip(line.description, 60)} x${line.qty}${line.unitPriceCents === null ? "" : ` @ ${formatPeso(line.unitPriceCents)}`}`,
      ),
    date: quote.quoteDate,
  };
}

export const PO_INSTRUCTIONS = `You read emails sent to a car-service shop and decide whether each one is a customer approving one of the shop's quotations.

Each email lists its attachment filenames; a filename such as "PO_2026-0145.pdf" or "Purchase Order 4500012.pdf" is part of what the email says. The files themselves are read separately.

An approval is: the customer sends or attaches a purchase order (PO) for the work, or clearly says the quotation is approved / accepted / "go signal" / "please proceed" with the work quoted. A PO number on its own, in reply to a quotation, counts. Telling the shop to go ahead with only part of the work ("approve only the brake pads for now") is still an approval, with those words in limits.

NOT an approval: asking a question about a quotation, asking for a discount or a new quote, a supplier's quotation or PO to the shop, an invoice or payment notice, a decline, "we will get back to you", newsletters, or anything uncertain.

For each email return:
- isApproval: true only for a clear approval as described, of all or part of the work.
- poNumber: the purchase order number exactly as written in the text or an attachment's filename (e.g. "PO-2026-0145", "4500012345"), or "" if none is given.
- company: the customer company or person approving, as written, or "".
- quotationRefs: refs from the OPEN QUOTATIONS list that this email approves. Use only refs in that list. Customers often give no quotation number. Then compare what the email does say with each open quotation: the unit (plate, make and model), the prices (total, parts, labor, line prices) and the parts and labor listed, as well as the sender and company. Wording may differ ("brake pad replacement" and "Replace brake pads"). Return the one quotation that fits. If it could be more than one and nothing singles one out, return [].
- plate: the plate number of the unit the approved work is for, as written in the email, or "" if none or several.
- total: the total amount the customer is approving, as written in the email, or "" if no total is written. Never add prices up yourself.
- limits: the customer's own words, copied from the email, that hold some of the quoted work back or change its price: "only the brake pads", "rotor next month", "except the labor", "approved at 12,000" when 14,000 was quoted. "" when there are none, which is usual. A customer listing the parts, labor and prices they approve is not a limit, even if worded differently or without a total.
- confidence: how sure you are that this is an approval and of the quotation: "high" when a quotation number is written, or the unit and the prices or work match exactly one quotation; "medium" when matched on less; "low" only when unsure it is an approval at all. Being unsure which quotation is not "low": return [] for quotationRefs.
- reason: one short sentence on what you read.

Never invent a ref, PO number, company, plate or amount, and never copy a plate or total from the OPEN QUOTATIONS list that the email does not contain. Answer for every email id you were given.`;

export const PO_SCHEMA = {
  type: "object",
  properties: {
    messages: {
      type: "array",
      items: {
        type: "object",
        properties: {
          id: { type: "string" },
          isApproval: { type: "boolean" },
          poNumber: { type: "string" },
          company: { type: "string" },
          quotationRefs: { type: "array", items: { type: "string" } },
          plate: { type: "string" },
          total: { type: "string" },
          limits: { type: "string" },
          confidence: { type: "string", enum: ["high", "medium", "low"] },
          reason: { type: "string" },
        },
        required: [
          "id",
          "isApproval",
          "poNumber",
          "company",
          "quotationRefs",
          "plate",
          "total",
          "limits",
          "confidence",
          "reason",
        ],
        additionalProperties: false,
      },
    },
  },
  required: ["messages"],
  additionalProperties: false,
} as const;

/**
 * Words an approval email almost always carries. Mail with none of them is not
 * sent to the model at all, which keeps the reader nearly free: most mail is
 * not about a quotation.
 */
const APPROVAL_HINT =
  /\b(purchase\s+order|approv\w*|accept\w*|go\s+signal|go\s+ahead|push\s+through|i?tuloy|proceed|confirm\w*|qt[-\s]?\d{3,}|quot\w*|estimate)\b/i;

/**
 * "PO" as a purchase order: written in capitals ("Our PO is attached"), or
 * in any case when followed by a number, "no." or "#" ("po 4500", "p.o. no.").
 * Never the bare lower-case word, which in Filipino mail is the polite "po"
 * of "Salamat po".
 */
const PO_NUMBERED = /(^|[^a-z])p\.?\s?o\.?(?=[\s_#:.-]*(no\b|no\.|num(ber)?\b|#|\d))/i;
const PO_CAPITALS = /(^|[^A-Za-z])P\.?O\.?(?![A-Za-z])/;

function mentionsPo(text: string): boolean {
  return PO_NUMBERED.test(text) || PO_CAPITALS.test(text);
}

/** A file named like a purchase order: "PO.pdf", "PO_2026-0145.pdf", "Purchase Order 12.pdf". */
const PO_FILENAME = /(^|[^a-z])(p\.?o\.?|purchase[\s_-]*order)([^a-z]|$)/i;

export function mightBeApproval(subject: string, body: string, filenames: string[] = []): boolean {
  const text = `${subject}\n${body.slice(0, 4_000)}`;
  return APPROVAL_HINT.test(text) || mentionsPo(text) || filenames.some((name) => PO_FILENAME.test(name));
}

export function toPoMessageInput(doc: {
  messageId: string;
  from: string;
  email: string;
  subject: string;
  body: string[];
  attachments?: MailAttachmentInfo[];
}): PoMessageInput {
  return {
    id: doc.messageId,
    from: doc.from,
    email: doc.email,
    subject: clip(doc.subject, 200),
    body: clip(doc.body.join("\n\n"), PO_BODY_BUDGET),
    // Files attached as files; logos and signatures pasted into the body are noise.
    attachments: (doc.attachments ?? [])
      .filter((file) => !file.inline)
      .slice(0, 6)
      .map((file) => clip(file.filename, 100)),
  };
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** The model's answer for a batch, or null when it is not usable at all. */
export function parsePoBatch(raw: unknown, sent: Set<string>): PoRead[] | null {
  const list = (raw as { messages?: unknown })?.messages;
  if (!Array.isArray(list)) return null;
  const reads: PoRead[] = [];
  for (const item of list) {
    const entry = (item ?? {}) as Record<string, unknown>;
    const id = text(entry.id, 300);
    if (!sent.has(id) || reads.some((read) => read.id === id)) continue;
    const confidence = (["high", "medium", "low"] as const).find((value) => value === entry.confidence) ?? "low";
    reads.push({
      id,
      isApproval: entry.isApproval === true,
      poNumber: text(entry.poNumber, 40),
      company: text(entry.company, 120),
      quotationRefs: Array.isArray(entry.quotationRefs)
        ? [...new Set(entry.quotationRefs.map((ref) => text(ref, 20).toUpperCase()).filter(Boolean))].slice(0, 5)
        : [],
      plate: text(entry.plate, 20),
      total: text(entry.total, 40),
      // The model quotes what limits the approval rather than judging whether
      // it is whole: asked for a verdict, it doubted plain itemised approvals.
      // Missing reads as limited, so a person looks.
      wholeQuotation: typeof entry.limits === "string" && /^\W*(none|n\/a)?\W*$/i.test(entry.limits),
      confidence,
      reason: text(entry.reason, 240),
    });
  }
  return reads;
}

// ---- Matching ----------------------------------------------------------------------

/** Mail providers anyone can sign up to: sharing one says nothing about being the same customer. */
const SHARED_DOMAINS = new Set([
  "gmail.com",
  "googlemail.com",
  "yahoo.com",
  "yahoo.com.ph",
  "ymail.com",
  "outlook.com",
  "hotmail.com",
  "live.com",
  "msn.com",
  "icloud.com",
  "me.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "gmx.com",
  "zoho.com",
]);

function domainOf(address: string): string {
  return address.trim().toLowerCase().split("@")[1] ?? "";
}

function fold(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** "QT-1004", "QT 1004" and "qt1004" are the same ref. */
function mentionsRef(haystack: string, ref: string): boolean {
  const digits = ref.replace(/^QT-?/i, "");
  return new RegExp(`\\bqt[-\\s#]?${digits}\\b`, "i").test(haystack);
}

/** Letters and digits with whatever is typed between them, as a pattern: "AB-014" also finds "AB 014". */
function loosely(value: string): string {
  return (value.match(/[a-z]+|\d+/gi) ?? []).join("[\\s./#-]*");
}

/**
 * The shop's own quotation number, the one on the customer's copy. It is free
 * form, so a bare number ("1023") counts only when it follows "quotation" or
 * the like, and one that is really the plate does not count at all.
 */
function mentionsQuoteNumber(haystack: string, quote: Pick<PoQuoteCandidate, "quoteNumber" | "plate">): boolean {
  const compact = plateKey(quote.quoteNumber);
  if (compact.length < 3 || !/\d/.test(compact) || compact === plateKey(quote.plate)) return false;
  const lead =
    /^\d+$/.test(compact) || compact.length < 5
      ? "\\b(?:quot(?:e|ation)s?|qtn|estimate)\\s*(?:no\\b|number|ref)?[\\s.:#-]*"
      : "(?<![a-z0-9])";
  return new RegExp(`${lead}${loosely(quote.quoteNumber)}(?![a-z0-9]|[/-][a-z0-9])`, "i").test(haystack);
}

export interface PoQuoteCandidate extends QuoteContentForMatch {
  ref: string;
  /** The number on the customer's copy, or "". */
  quoteNumber: string;
  customer: string;
  company: string;
  email: string;
  /** When the quotation was made: an approval cannot be older than the quotation. */
  createdAt: Date;
}

/**
 * Whether an email with none of the usual approval words is still worth
 * reading, because it names the plate, the number or the total of a waiting
 * quotation ("Paki gawa na po ABC 1234").
 */
export function mentionsOpenQuote(text: string, open: PoQuoteCandidate[]): boolean {
  const amounts = amountsIn(text);
  return open.some(
    (quote) =>
      mentionsPlate(text, quote.plate) ||
      mentionsRef(text, quote.ref) ||
      mentionsQuoteNumber(text, quote) ||
      amounts.has(quote.totalCents),
  );
}

export interface PoMatch {
  /** The quotations to record as Approved. */
  refs: string[];
  /** What tied the email to the quotation when it gave no number, for staff to check. "" when it did. */
  basis: string;
  /** When nothing is to be recorded: the quotations it may be about, best first. */
  closest: string[];
}

/**
 * The quotations an email may be recorded against. The model says whether it
 * is an approval; which quotation it approves has to be borne out by
 * something checkable in the email itself, so a model that guesses cannot
 * approve a quotation on its own say-so. In order:
 *
 * 1. The email gives a quotation number (AEGIS's ref or the shop's own).
 * 2. It describes one: the unit, the prices, the parts and labor
 *    (`matchContent`), clearly better than any other waiting quotation.
 * 3. It comes from the quotation's own address, the same company domain, or
 *    names its company, and the model picked that one.
 *
 * Nothing is recorded when the email agrees to only part of the work or to
 * another price, or (without a quotation number) gives a plate or total that
 * is not the quotation's.
 *
 * `reread` is an email an earlier version already looked at. Staff may have
 * recorded it by hand since, which leaves the sender's *other* quotation the
 * only one waiting, so who sent it is no longer enough.
 */
export function matchQuotations(
  message: PoMessageInput & { receivedAt: Date; reread?: boolean },
  read: PoRead,
  open: PoQuoteCandidate[],
): PoMatch {
  const none = (closest: string[]): PoMatch => ({ refs: [], basis: "", closest: [...new Set(closest)].slice(0, 3) });
  if (!read.isApproval) return none([]);
  const haystack = `${message.subject}\n${message.body}`;
  const eligible = open.filter((quote) => quote.createdAt.getTime() <= message.receivedAt.getTime());
  const picked = (quote: PoQuoteCandidate) => read.quotationRefs.includes(quote.ref);

  // The email names quotations: only those count. Where it names several, only
  // the ones the model read as approved ("QT-1004 approved, QT-1005 still
  // under review"); one named on its own stands even if the model missed it.
  const mentioned = eligible.filter((quote) => mentionsRef(haystack, quote.ref) || mentionsQuoteNumber(haystack, quote));
  if (mentioned.length > 0) {
    const refs = mentioned.map((quote) => quote.ref);
    if (read.confidence === "low" || !read.wholeQuotation) return none(refs);
    const agreed = mentioned.filter(picked).map((quote) => quote.ref);
    if (agreed.length > 0) return { refs: agreed, basis: "", closest: [] };
    return mentioned.length === 1 ? { refs, basis: "", closest: [] } : none(refs);
  }

  const scored = eligible
    .map((quote) => ({ quote, match: matchContent(haystack, quote) }))
    .sort((a, b) => b.match.score - a.match.score);
  const picks = scored.filter(({ quote }) => picked(quote));
  const review = none([...picks, ...scored.filter(({ match }) => match.score >= 3)].map(({ quote }) => quote.ref));
  if (read.confidence === "low" || !read.wholeQuotation || picks.length > 1) return review;

  // Another car, or another amount, is another quotation or another deal.
  // Only as far as the email really says so: the model sometimes fills these
  // in from the quotation it has in mind.
  const statedPlate = mentionsPlate(haystack, read.plate) ? plateKey(read.plate) : "";
  const readTotal = statedAmount(read.total);
  const statedTotal = readTotal !== null && amountsIn(haystack).has(readTotal) ? readTotal : null;
  const possible = scored.filter(({ quote, match }) => {
    const otherPlate = statedPlate !== "" && plateKey(quote.plate) !== "" && statedPlate !== plateKey(quote.plate);
    const otherTotal = statedTotal !== null && Math.abs(statedTotal - quote.totalCents) >= 100;
    return !(otherPlate && !match.plateSeen) && !otherTotal;
  });
  const pick = possible.find(({ quote }) => picked(quote));
  if (picks.length === 1 && !pick) return review;

  const [best, next] = possible;
  if (best?.match.strong && best.match.score - (next?.match.score ?? 0) >= CLEAR_LEAD) {
    // The words point at one quotation and the model at another: a person decides.
    if (pick && pick !== best) return review;
    return { refs: [best.quote.ref], basis: best.match.basis, closest: [] };
  }
  // Two units described alike ("ABC 1234 approved, XYZ 5678 to follow"): the
  // model read which one is approved, and that one's plate is there.
  if (pick?.match.strong && pick.match.plateSeen) {
    return { refs: [pick.quote.ref], basis: pick.match.basis, closest: [] };
  }

  if (!pick || message.reread) return review;
  const sender = message.email.trim().toLowerCase();
  const senderDomain = domainOf(sender);
  const senderText = ` ${fold(`${message.from} ${haystack}`)} `;
  const vouched = (quote: PoQuoteCandidate) => {
    const quoteEmail = quote.email.trim().toLowerCase();
    const company = fold(quote.company);
    return (
      (quoteEmail !== "" && quoteEmail === sender) ||
      (quoteEmail !== "" && senderDomain !== "" && !SHARED_DOMAINS.has(senderDomain) && domainOf(quoteEmail) === senderDomain) ||
      (company.length >= 4 && senderText.includes(` ${company} `))
    );
  };
  if (!vouched(pick.quote)) return review;
  // A customer with several quotations waiting: who sent it does not say
  // which, so what the email describes has to.
  const rivals = possible.filter((entry) => entry !== pick && vouched(entry.quote));
  if (rivals.some((rival) => pick.match.score - rival.match.score < CLEAR_LEAD)) return review;
  return { refs: [pick.quote.ref], basis: ["the sender", pick.match.basis].filter(Boolean).join(", "), closest: [] };
}

// ---- Attachments -------------------------------------------------------------------

/**
 * Attachments opened per sync. Each costs about as much as fifteen emails read
 * as text, so the few that need it are read and the rest wait their turn.
 */
export const PO_ATTACHMENTS_PER_RUN = 3;

/** Pages of a PDF sent: a purchase order states its number, buyer and total on the first page. */
export const PO_ATTACHMENT_PAGES = 2;

/** Larger files are not sent; a person reads them. */
export const PO_ATTACHMENT_MAX_BYTES = 8 * 1024 * 1024;

/** Attachment reading stops once this share of the monthly budget is spent; text reading carries on. */
export const PO_ATTACHMENT_BUDGET_SHARE = 0.8;

const READABLE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp"];

/** Pasted into the body rather than attached: only a big one can be a photographed PO, not a logo. */
const MIN_INLINE_IMAGE_BYTES = 150 * 1024;

const PO_WORDS = /\b(purchase\s+order|approv\w*|go\s+signal|proceed)/i;
const MENTIONS_ATTACHMENT = /\b(attach\w*|enclos\w*|see\s+(the\s+)?file)\b/i;

/**
 * The one attachment worth opening for a purchase order, or null: one named
 * like a PO first, then a PDF, then the largest photo.
 */
export function pickPoAttachment(attachments: MailAttachmentInfo[] | undefined): MailAttachmentInfo | null {
  const readable = (attachments ?? []).filter(
    (file) =>
      READABLE_TYPES.includes(file.contentType) &&
      file.size > 0 &&
      file.size <= PO_ATTACHMENT_MAX_BYTES &&
      (!file.inline || (file.contentType !== "application/pdf" && file.size >= MIN_INLINE_IMAGE_BYTES)),
  );
  if (readable.length === 0) return null;
  return (
    readable.find((file) => PO_FILENAME.test(file.filename)) ??
    readable.find((file) => file.contentType === "application/pdf") ??
    [...readable].sort((a, b) => b.size - a.size)[0]
  );
}

/**
 * Whether the attachment has to be opened to settle the email. Only when the
 * text leaves it open: an approval with no PO number or no clear quotation,
 * or an email that is only "PO attached" and a file.
 */
export function shouldReadPoAttachment(read: PoRead | null, input: PoMessageInput, file: MailAttachmentInfo | null): boolean {
  if (!file) return false;
  if (read?.isApproval) {
    return !read.poNumber || read.confidence !== "high" || read.quotationRefs.length === 0;
  }
  if (PO_FILENAME.test(file.filename)) return true;
  const words = `${input.subject}\n${input.body}`;
  return MENTIONS_ATTACHMENT.test(words) && (PO_WORDS.test(words) || mentionsPo(words));
}

export const PO_ATTACHMENT_INSTRUCTIONS = `You are given one email sent to a car-service shop, the shop's OPEN QUOTATIONS, and one file attached to the email (a PDF or a photo).

Decide whether the email and its attachment together are the customer approving one of the open quotations, usually by issuing a purchase order (PO) to the shop. A PO issued BY the shop to a supplier, a supplier's quotation, an invoice, a receipt, or a photo of a car is NOT an approval.

Return:
- isApproval: true only for a clear approval.
- poNumber: the purchase order number exactly as printed, or "".
- company: the buyer's company or name as printed, or "".
- quotationRefs: refs from the OPEN QUOTATIONS list the document approves: one printed on it or, when none is printed, the single quotation that the unit (plate, make and model), the prices and the parts and labor on the document match. [] if unsure or if more than one could match.
- plate: the plate number of the unit the work is for, as printed, or "" if none or several.
- total: the total amount as printed, or "".
- limits: the words, copied from the document or the email, that hold some of the quoted work back or change its price ("only the brake pads", "the rest later"). "" when there are none, which is usual. A PO listing the parts, labor and prices is not a limit; one that leaves out a quoted part or labor line is: then write "leaves out" and the line.
- confidence: "high" when a quotation number is printed, or the unit and the prices or work match exactly one quotation; "medium" when matched on less; "low" only when unsure it is an approval at all.
- reason: one short sentence on what the document is.
- documentText: copy, word for word, the lines of the document that carry the PO number, the buyer, any quotation number referred to, the unit and its plate, each part and labor line with its price, and the total. At most 1500 characters. "" if the file is not a document.

Never invent a ref, number or name that is not printed.`;

export const PO_ATTACHMENT_SCHEMA = {
  type: "object",
  properties: {
    isApproval: { type: "boolean" },
    poNumber: { type: "string" },
    company: { type: "string" },
    quotationRefs: { type: "array", items: { type: "string" } },
    plate: { type: "string" },
    total: { type: "string" },
    limits: { type: "string" },
    confidence: { type: "string", enum: ["high", "medium", "low"] },
    reason: { type: "string" },
    documentText: { type: "string" },
  },
  required: [
    "isApproval",
    "poNumber",
    "company",
    "quotationRefs",
    "plate",
    "total",
    "limits",
    "confidence",
    "reason",
    "documentText",
  ],
  additionalProperties: false,
} as const;

export interface PoAttachmentRead {
  read: PoRead;
  /** What the model copied off the document: where a number, unit, price or part printed on it is looked for. */
  documentText: string;
}

export function parsePoAttachment(raw: unknown, messageId: string): PoAttachmentRead | null {
  if (!raw || typeof raw !== "object") return null;
  const entry = raw as Record<string, unknown>;
  const [read] = parsePoBatch({ messages: [{ ...entry, id: messageId }] }, new Set([messageId])) ?? [];
  if (!read) return null;
  return { read, documentText: text(entry.documentText, 2_000) };
}

/**
 * The email's reading once its attachment has been opened. The document
 * settles what the text left open; the text's findings stay where the
 * document says nothing.
 */
export function mergePoReads(fromText: PoRead | null, fromFile: PoRead): PoRead {
  if (!fromFile.isApproval) return fromText ?? fromFile;
  const rank = { low: 0, medium: 1, high: 2 } as const;
  return {
    id: fromFile.id,
    isApproval: true,
    poNumber: fromFile.poNumber || fromText?.poNumber || "",
    company: fromFile.company || fromText?.company || "",
    quotationRefs: fromFile.quotationRefs.length ? fromFile.quotationRefs : (fromText?.quotationRefs ?? []),
    plate: fromFile.plate || fromText?.plate || "",
    total: fromFile.total || fromText?.total || "",
    // "Only the brake pads, PO attached": either can say it is not the whole.
    wholeQuotation: fromFile.wholeQuotation && (!fromText?.isApproval || fromText.wholeQuotation),
    confidence:
      fromText?.isApproval && rank[fromText.confidence] > rank[fromFile.confidence] ? fromText.confidence : fromFile.confidence,
    reason: fromFile.reason || fromText?.reason || "",
  };
}
