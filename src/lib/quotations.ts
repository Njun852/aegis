import type {
  JobOrderStatus,
  JobOrderSummary,
  QuoteLine,
  QuoteLineOrigin,
  QuotePriceItem,
  QuoteResponseMethod,
  QuoteSection,
  QuoteStatus,
  QuoteStatusFilter,
  QuoteSigner,
  QuoteTotals,
  Quotation,
  QuotationConfig,
  QuotationSettings,
  QuotationSummary,
  QuotePdfColors,
  StoredQuoteStatus,
} from "@/types";

/**
 * Pure quotation rules: line amounts, totals, markup, the price-list match.
 * Nothing here touches the database, so the editor, the PDF and the check
 * script all compute a total the same way.
 */

export const QUOTE_STATUSES: QuoteStatus[] = [
  "Draft",
  "Sent",
  "Approved",
  "Partially Approved",
  "Declined",
  "Expired",
];

/** A job order's statuses, in the order the work moves through them. */
export const JOB_ORDER_STATUSES: JobOrderStatus[] = ["Open", "In progress", "Completed", "Cancelled"];

export const QUOTE_RESPONSE_METHODS: QuoteResponseMethod[] = [
  "Purchase order",
  "In person",
  "Signed copy",
  "Phone call",
  "Email",
  "Messenger or text",
];

/** Ways a quotation reaches a customer other than AEGIS's own email. */
export const QUOTE_HANDOVER_METHODS = [
  "Printed and handed over",
  "Shown on screen",
  "Sent by Messenger or text",
  "Read out by phone",
] as const;

/** How each status reads as a badge. */
export function quoteStatusTone(status: QuoteStatus): "positive" | "warning" | "accent" | "neutral" | "negative" {
  switch (status) {
    case "Approved":
      return "positive";
    case "Partially Approved":
      return "accent";
    case "Sent":
      return "warning";
    case "Declined":
    case "Expired":
      return "negative";
    default:
      return "neutral";
  }
}

/** Days a quotation stays open when the business has not set its own. */
export const DEFAULT_VALID_DAYS = 30;
export const MAX_VALID_DAYS = 365;

/**
 * The status a person should see. Only a Sent quotation can lapse: once the
 * customer has answered, the date no longer matters, and a Draft has not
 * been offered to anyone yet.
 */
export function effectiveStatus(status: StoredQuoteStatus, validUntil: string, todayKey: string): QuoteStatus {
  return status === "Sent" && validUntil < todayKey ? "Expired" : status;
}

/** "2026-09-14" plus 30 days, as a calendar day, so no timezone can shift it. */
export function addDays(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

/** A quotation that has left the shop. Changing one starts a new revision rather than editing what the customer holds. */
export function hasLeftShop(status: StoredQuoteStatus): boolean {
  return status !== "Draft";
}

export const QUOTE_SECTIONS: { key: QuoteSection; label: string; noun: string }[] = [
  { key: "parts", label: "Parts", noun: "part" },
  { key: "labor", label: "Labor", noun: "labor line" },
];

export const MAX_LINES = 60;
export const MAX_QTY = 9999;
/** One peso short of ten million: far above any job, low enough to catch a slipped key. */
export const MAX_AMOUNT_CENTS = 999_999_900;

/** The colours the shop's paper form was drawn in. */
export const DEFAULT_PDF_COLORS: QuotePdfColors = {
  frame: "#1F3864",
  heading: "#2E75B6",
  shade: "#D9E1F2",
  highlight: "#E00000",
};

/** Ready-made colour schemes for the PDF; any colour can also be picked by hand. */
export const PDF_COLOR_PRESETS: { name: string; colors: QuotePdfColors }[] = [
  { name: "Classic blue", colors: DEFAULT_PDF_COLORS },
  { name: "Forest green", colors: { frame: "#1E4D2B", heading: "#2E7D32", shade: "#DCEDC8", highlight: "#C62828" } },
  { name: "Crimson", colors: { frame: "#6B1111", heading: "#B71C1C", shade: "#F8DEDE", highlight: "#B71C1C" } },
  { name: "Teal", colors: { frame: "#0B4F5C", heading: "#138D90", shade: "#D4F0F0", highlight: "#D32F2F" } },
  { name: "Orange", colors: { frame: "#7A3E00", heading: "#E67E22", shade: "#FDEBD0", highlight: "#C0392B" } },
  { name: "Purple", colors: { frame: "#3E1F5C", heading: "#7B3FA0", shade: "#E8DAF2", highlight: "#C2185B" } },
  { name: "Charcoal", colors: { frame: "#222222", heading: "#444444", shade: "#E6E6E6", highlight: "#000000" } },
];

export const PDF_COLOR_FIELDS: { key: keyof QuotePdfColors; label: string; hint: string }[] = [
  { key: "frame", label: "Frame", hint: "Border, and the name box when there is no logo" },
  { key: "heading", label: "Headings", hint: "QUOTATION, TOTAL and the footer" },
  { key: "shade", label: "Shading", hint: "Behind headings; keep it light" },
  { key: "highlight", label: "Highlight", hint: "The total amount and the notes" },
];

export function isHexColor(value: unknown): value is string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value);
}

export const DEFAULT_QUOTATION_SETTINGS: QuotationSettings = {
  address: "",
  contact: "",
  notes: "",
  footer: "Thank you for your business!",
  markupPercent: 50,
  validDays: DEFAULT_VALID_DAYS,
  logo: null,
  signers: [],
  signOff: { accounting: "", headTechnician: "", manager: "" },
  pdfColors: DEFAULT_PDF_COLORS,
};

/** The stored config with every gap filled, so screens never branch on absence. */
export function quoteSettingsOf(config: QuotationConfig | undefined): QuotationSettings {
  return {
    address: config?.address ?? DEFAULT_QUOTATION_SETTINGS.address,
    contact: config?.contact ?? DEFAULT_QUOTATION_SETTINGS.contact,
    notes: config?.notes ?? DEFAULT_QUOTATION_SETTINGS.notes,
    footer: config?.footer ?? DEFAULT_QUOTATION_SETTINGS.footer,
    markupPercent: config?.markupPercent ?? DEFAULT_QUOTATION_SETTINGS.markupPercent,
    validDays: config?.validDays ?? DEFAULT_QUOTATION_SETTINGS.validDays,
    logo: config?.logo ?? null,
    signers: config?.signers ?? [],
    signOff: { ...DEFAULT_QUOTATION_SETTINGS.signOff, ...config?.signOff },
    pdfColors: {
      frame: isHexColor(config?.pdfColors?.frame) ? config.pdfColors.frame : DEFAULT_PDF_COLORS.frame,
      heading: isHexColor(config?.pdfColors?.heading) ? config.pdfColors.heading : DEFAULT_PDF_COLORS.heading,
      shade: isHexColor(config?.pdfColors?.shade) ? config.pdfColors.shade : DEFAULT_PDF_COLORS.shade,
      highlight: isHexColor(config?.pdfColors?.highlight) ? config.pdfColors.highlight : DEFAULT_PDF_COLORS.highlight,
    },
  };
}

// ---- Signatures --------------------------------------------------------------------

/** People who can sign, at most. Each signature is a small image on the business record. */
export const MAX_SIGNERS = 20;
/** About 110 KB of PNG: far more than a trimmed signature needs. */
export const MAX_SIGNATURE_CHARS = 150_000;

/** A name as it is matched: case, extra spaces and full stops ignored ("Juan  Dela Cruz." is "juan dela cruz"). */
export function signerKey(name: string): string {
  return name.toLowerCase().replace(/\./g, "").replace(/\s+/g, " ").trim();
}

/** The signature for a name printed on the form, or null when nobody by that name has one. */
export function signerFor(name: string, signers: QuoteSigner[]): QuoteSigner | null {
  const key = signerKey(name);
  if (!key) return null;
  return signers.find((signer) => signerKey(signer.name) === key) ?? null;
}

export interface SignatureBox {
  label: string;
  name: string;
  /** The signature image to print beside the name, or null for one signed by hand. */
  image: string | null;
}

/**
 * The six boxes at the foot of the form, in print order. Service Advisor and
 * Assigned Technician are whoever the quotation names; Accounting, Head
 * Technician and Manager are set once in the settings. A box prints a
 * signature only when a signer by that exact name has one. The customer's box
 * carries their name and is signed by hand.
 */
export function signatureBoxes(
  quotation: Pick<Quotation, "serviceAdvisor" | "technician" | "billTo">,
  settings: Pick<QuotationSettings, "signers" | "signOff">,
): SignatureBox[][] {
  const box = (label: string, name: string, signs = true): SignatureBox => ({
    label,
    name: name.trim(),
    image: signs ? (signerFor(name, settings.signers)?.image ?? null) : null,
  });
  return [
    [
      box("Service Advisor:", quotation.serviceAdvisor),
      box("Assigned Technician:", quotation.technician),
      box("Customer:", quotation.billTo.name, false),
    ],
    [
      box("Accounting:", settings.signOff.accounting),
      box("Head Technician:", settings.signOff.headTechnician),
      box("Manager:", settings.signOff.manager),
    ],
  ];
}

/** Quantity × unit price, rounded to the centavo. Zero while the line is unpriced. */
export function lineAmountCents(line: Pick<QuoteLine, "qty" | "unitPriceCents">): number {
  if (line.unitPriceCents === null) return 0;
  return Math.round(line.qty * line.unitPriceCents);
}

/** A row nobody has typed into. The editor keeps a few of these and the save drops them. */
export function isBlankLine(line: QuoteLine): boolean {
  return (
    line.description.trim() === "" &&
    line.po.trim() === "" &&
    line.unitPriceCents === null &&
    line.costCents === null
  );
}

export function quoteTotals(lines: QuoteLine[], discountCents: number): QuoteTotals {
  let partsCents = 0;
  let laborCents = 0;
  let unpricedCount = 0;
  let costCents = 0;
  let marginCents = 0;
  let costedSalesCents = 0;
  let costedLines = 0;
  let pricedLines = 0;

  for (const line of lines) {
    if (isBlankLine(line)) continue;
    if (line.unitPriceCents === null) {
      unpricedCount += 1;
      continue;
    }
    const amount = lineAmountCents(line);
    pricedLines += 1;
    if (line.section === "parts") partsCents += amount;
    else laborCents += amount;

    if (line.costCents !== null) {
      const cost = Math.round(line.qty * line.costCents);
      costCents += cost;
      marginCents += amount - cost;
      costedSalesCents += amount;
      costedLines += 1;
    }
  }

  const subtotalCents = partsCents + laborCents;
  // A discount larger than the bill would print a negative total; it is held
  // at the subtotal instead, and the editor refuses to save one anyway.
  const discount = Math.min(Math.max(discountCents, 0), subtotalCents);
  // The discount comes off the profit, so it comes off what the profit is a
  // share of too: ₱4,000 of sales costing ₱3,000, less ₱500 off, is ₱500 of
  // profit on ₱3,500, or 14.3%.
  const marginBase = costedSalesCents - discount;
  const marginPercent =
    costedLines > 0 && marginBase > 0 ? Math.round(((marginCents - discount) / marginBase) * 1000) / 10 : null;
  return {
    partsCents,
    laborCents,
    subtotalCents,
    discountCents: discount,
    totalCents: subtotalCents - discount,
    unpricedCount,
    costCents,
    marginCents: marginCents - discount,
    marginPercent,
    costedLines,
    pricedLines,
  };
}

/** Priced lines selling for less than they cost the business. */
export function belowCostLines(lines: QuoteLine[]): QuoteLine[] {
  return lines.filter(
    (line) =>
      !isBlankLine(line) &&
      line.unitPriceCents !== null &&
      line.costCents !== null &&
      line.unitPriceCents < line.costCents,
  );
}

/**
 * What an administrator signs off when they approve special pricing: the
 * discount and every line below cost, exactly. Empty when there is nothing to
 * approve. An approval is kept with the key it was given for, so changing any
 * of these figures afterwards needs a fresh one, while editing an ordinary
 * line does not.
 */
export function specialPricingKey(lines: QuoteLine[], discountCents: number): string {
  const below = belowCostLines(lines);
  if (discountCents <= 0 && below.length === 0) return "";
  const parts = below
    .map((line) => `${line.id}:${line.qty}:${line.unitPriceCents}:${line.costCents}`)
    .sort();
  return `d${Math.max(discountCents, 0)};${parts.join(",")}`;
}

/** Why a quotation needs an administrator's approval before it goes out, as a sentence. Null when it does not. */
export function specialPricingReason(lines: QuoteLine[], discountCents: number): string | null {
  const below = belowCostLines(lines).length;
  const reasons = [
    discountCents > 0 ? `a discount of ${formatPeso(discountCents)}` : "",
    below ? `${below} ${below === 1 ? "line" : "lines"} priced below cost` : "",
  ].filter(Boolean);
  return reasons.length ? `It has ${reasons.join(" and ")}.` : null;
}

/** Whether a quotation may go out as it is, as far as pricing goes: nothing special, or approved exactly as it stands. */
export function pricingCleared(quote: {
  lines: QuoteLine[];
  discountCents: number;
  pricingApproval: { key: string } | null;
}): boolean {
  const key = specialPricingKey(quote.lines, quote.discountCents);
  return key === "" || quote.pricingApproval?.key === key;
}

/** The lines a customer agreed to, in their original order. */
export function approvedLinesOf(lines: QuoteLine[], approvedIds: string[]): QuoteLine[] {
  const ids = new Set(approvedIds);
  return lines.filter((line) => ids.has(line.id));
}

/** "Oct 15, 2026 · 09:12", in the shop's timezone whatever the server's is. */
export function formatManilaStamp(date: Date): string {
  const day = date.toLocaleDateString("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
  const time = date.toLocaleTimeString("en-US", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return `${day} · ${time}`;
}

/** "2026-10-15T09:12", the value a datetime-local input wants, as the clock reads in Manila. */
export function manilaDateTimeInput(date: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}`;
}

/** A datetime-local value read as Manila wall-clock time. Null when it is not one. */
export function parseManilaDateTime(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+08:00`);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * The price offered for a cost at the business's markup, rounded to the whole
 * peso: 1,500.00 at 50% is 2,250.00. Only ever a suggestion the person can
 * overwrite.
 */
export function priceFromCost(costCents: number, markupPercent: number): number {
  return Math.round((costCents * (1 + markupPercent / 100)) / 100) * 100;
}

/** "2,250.00", as the printed form shows money: no currency sign. */
export function formatAmount(cents: number): string {
  return (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** "₱ 75,600.00", for the screens. The printed form uses `formatAmount`. */
export function formatPeso(cents: number): string {
  return `₱ ${formatAmount(cents)}`;
}

/**
 * An amount as typed ("2250", "2,250.00", "₱2,250", "PHP 2250") to centavos.
 * `null` when it is empty, `undefined` when it cannot be read, so callers can
 * tell "not priced yet" from "typo".
 */
export function parseAmount(input: string): number | null | undefined {
  const cleaned = input.replace(/php|[₱$,\s]/gi, "");
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return undefined;
  return Math.round(Number(cleaned) * 100);
}

/** A discount percentage as typed: null when empty, undefined when it is not between 0 and 100. */
export function parsePercent(input: string): number | null | undefined {
  const cleaned = input.replace(/[%\s]/g, "");
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return undefined;
  const percent = Number(cleaned);
  return percent > 0 && percent <= 100 ? percent : percent === 0 ? null : undefined;
}

/** The amount a percentage discount takes off the subtotal, to the centavo. */
export function discountFromPercent(subtotalCents: number, percent: number): number {
  return Math.round((subtotalCents * percent) / 100);
}

/** "10%" or "12.5%", as a discount is labelled. */
export function formatPercent(percent: number): string {
  return `${Number.isInteger(percent) ? percent : percent.toFixed(2).replace(/0$/, "")}%`;
}

/** A quantity as typed. Two decimals at most, for litres and metres. */
export function parseQty(input: string): number | undefined {
  const cleaned = input.replace(/[,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return undefined;
  const qty = Number(cleaned);
  return qty > 0 && qty <= MAX_QTY ? qty : undefined;
}

/** For an input's value: "2250.00" without separators, empty for null. */
export function amountInput(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

/**
 * What a price-list match is made on: "Remove/Install Injectors" and
 * "remove - install injectors" are one line.
 */
export function descriptionKey(description: string): string {
  return description
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The price list's key for a line: its section and normalised wording, as the list stores it. */
export function priceItemKey(section: string, description: string): string {
  return `${section}:${descriptionKey(description)}`;
}

const STOP_WORDS = new Set(["and", "the", "of", "for", "with", "a", "an", "to"]);

function words(key: string): Set<string> {
  return new Set(key.split(" ").filter((word) => word.length > 1 && !STOP_WORDS.has(word)));
}

/**
 * The remembered line a description most likely means, or null. An exact key
 * wins; otherwise the words must mostly agree, so "turbo clean" finds "Turbo
 * cleaning" through the shared stem but "turbo replacement" does not.
 *
 * Used where nobody picked from the list (a line read off a photo), so it errs
 * towards no match: a missing price is visible, a wrong one is not.
 */
export function matchPriceItem<T extends Pick<QuotePriceItem, "section" | "description">>(
  description: string,
  section: QuoteSection,
  items: T[],
): T | null {
  const key = descriptionKey(description);
  if (!key) return null;

  const candidates = items.filter((item) => item.section === section);
  const exact = candidates.find((item) => descriptionKey(item.description) === key);
  if (exact) return exact;

  const target = words(key);
  if (target.size === 0) return null;

  let best: T | null = null;
  let bestScore = 0;
  for (const item of candidates) {
    const other = words(descriptionKey(item.description));
    if (other.size === 0) continue;
    let shared = 0;
    for (const word of target) {
      if (other.has(word) || [...other].some((o) => stemMatch(word, o))) shared += 1;
    }
    const score = shared / Math.max(target.size, other.size);
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return bestScore >= 0.75 ? best : null;
}

/** "clean" and "cleaning", "injector" and "injectors". Four letters at least, so "oil" is not "oiled". */
function stemMatch(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.startsWith(short) && long.length - short.length <= 3;
}

let lineCounter = 0;

/** A key for a new editor row. Unique within a session, which is all a row key needs. */
export function newLineId(): string {
  lineCounter += 1;
  return `ln-${Date.now().toString(36)}-${lineCounter}`;
}

export function emptyLine(section: QuoteSection, origin: QuoteLineOrigin = "typed"): QuoteLine {
  return {
    id: newLineId(),
    section,
    po: "",
    description: "",
    qty: 1,
    unit: "",
    unitPriceCents: null,
    costCents: null,
    origin,
  };
}

/** "2026-09-14" for a date in Asia/Manila, where the shop is. */
export function manilaDateKey(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** "2026-09-14" to "Sep 14, 2026", read as a calendar day so no timezone can shift it. */
export function formatQuoteDay(dateKey: string): string {
  const [year, month, day] = dateKey.split("-").map(Number);
  if (!year || !month || !day) return dateKey;
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
    timeZone: "UTC",
  });
}

export function isDateKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/** Approved by the customer, with the job order still for staff to decide on. */
export function needsJobOrder(quote: Pick<QuotationSummary, "status" | "jobOrderRef">): boolean {
  return (quote.status === "Approved" || quote.status === "Partially Approved") && !quote.jobOrderRef;
}

export function filterQuotations(
  quotes: QuotationSummary[],
  options: { status: QuoteStatusFilter; search: string },
): QuotationSummary[] {
  const term = options.search.trim().toLowerCase();
  const plateTerm = term.replace(/[^a-z0-9]/g, "");
  return quotes.filter((quote) => {
    if (options.status === "Needs job order") {
      if (!needsJobOrder(quote)) return false;
    } else if (options.status !== "All" && quote.status !== options.status) {
      return false;
    }
    if (!term) return true;
    return (
      quote.ref.toLowerCase().includes(term) ||
      (quote.poNumber ?? "").toLowerCase().includes(term) ||
      quote.customer.toLowerCase().includes(term) ||
      quote.company.toLowerCase().includes(term) ||
      quote.makeModel.toLowerCase().includes(term) ||
      (plateTerm !== "" && quote.plate.toLowerCase().replace(/[^a-z0-9]/g, "").includes(plateTerm))
    );
  });
}

/** The same search as quotations, over job orders, plus the quotation and booking they came from. */
export function filterJobOrders(
  jobs: JobOrderSummary[],
  options: { status: JobOrderStatus | "All"; search: string },
): JobOrderSummary[] {
  const term = options.search.trim().toLowerCase();
  const plateTerm = term.replace(/[^a-z0-9]/g, "");
  return jobs.filter((job) => {
    if (options.status !== "All" && job.status !== options.status) return false;
    if (!term) return true;
    return (
      job.ref.toLowerCase().includes(term) ||
      job.drNos.some((no) => no.toLowerCase().includes(term)) ||
      job.customer.toLowerCase().includes(term) ||
      job.makeModel.toLowerCase().includes(term) ||
      job.quotationRef.toLowerCase().includes(term) ||
      (job.bookingRef ?? "").toLowerCase().includes(term) ||
      (plateTerm !== "" && job.plate.toLowerCase().replace(/[^a-z0-9]/g, "").includes(plateTerm))
    );
  });
}

/**
 * The email that carries the PDF, prefilled for a person to read and change
 * before sending. Plain text, like every message AEGIS sends.
 */
export function defaultQuoteEmail(
  quote: {
    ref: string;
    billTo: { name: string; company: string };
    vehicle: { plate: string; makeModel: string };
    totals: { totalCents: number };
  },
  businessName: string,
  contact: string,
): { subject: string; body: string } {
  const who = quote.billTo.name.trim() || quote.billTo.company.trim();
  const car = [quote.vehicle.makeModel.trim(), quote.vehicle.plate.trim() && `(${quote.vehicle.plate.trim()})`]
    .filter(Boolean)
    .join(" ");
  const body = [
    who ? `Good day ${who},` : "Good day,",
    "",
    `Please find attached our quotation ${quote.ref}${car ? ` for your ${car}` : ""}, with a total of PHP ${formatAmount(quote.totals.totalCents)}.`,
    "",
    "Let us know if you have any questions or would like to go ahead.",
    "",
    "Thank you,",
    businessName,
    ...(contact.trim() ? [contact.trim()] : []),
  ].join("\n");
  return { subject: `Quotation ${quote.ref} from ${businessName}`, body };
}
