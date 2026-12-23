import { plateKey } from "@/lib/fleet";
import { descriptionWords, formatPeso, lineAmountCents, sameWord } from "@/lib/quotations";
import type { QuoteLine } from "@/types";

/**
 * Which waiting quotation an email describes when it gives no quotation
 * number: the unit, the prices, and the parts and labor it lists, each looked
 * for in the email's own words.
 *
 * Pure text work, no model: the model suggests a quotation, and this is what
 * has to bear it out.
 */

/** What is compared of one quotation. Selling prices only, never costs. */
export interface QuoteContentForMatch {
  plate: string;
  makeModel: string;
  totalCents: number;
  partsCents: number;
  laborCents: number;
  lines: Pick<QuoteLine, "section" | "description" | "qty" | "unitPriceCents">[];
}

export interface ContentMatch {
  /** Unit (up to 3) + prices (up to 3) + work (up to 2). */
  score: number;
  /** Enough of it agrees, of at least two kinds, to say the email is about this quotation. */
  strong: boolean;
  plateSeen: boolean;
  /** "plate ABC 1234, total ₱12,500.00, 3 of 3 parts and labor lines", or "". */
  basis: string;
}

/** Points a quotation needs, and its lead over the next one, to be the one meant. */
const STRONG_SCORE = 4;
export const CLEAR_LEAD = 2;

/** Smaller figures are quantities, days and percentages as often as prices. */
const MIN_PRICE_CENTS = 100_00;

/** Every car of a make shares these, so they do not say which unit is meant. */
const COMMON_VEHICLE_WORDS = new Set(
  (
    "toyota mitsubishi isuzu nissan honda ford hyundai kia suzuki mazda hino fuso foton chevrolet mercedes benz bmw " +
    "volkswagen subaru lexus mg geely chery jac jmc byd gac volvo scania audi " +
    "car van truck bus suv pickup sedan unit vehicle model diesel gas gasoline manual automatic matic at mt white black silver gray grey red blue"
  ).split(" "),
);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** "ABC 1234", "abc-1234" and "ABC1234" are one plate. Too short to be a plate ("TBA") never matches. */
export function mentionsPlate(text: string, plate: string): boolean {
  const key = plateKey(plate);
  if (key.length < 5 || !/\d/.test(key)) return false;
  return new RegExp(`(?<![a-z0-9])${[...key].join("[\\s-]*")}(?![a-z0-9])`, "i").test(text);
}

function mentionsVehicle(words: Set<string>, makeModel: string): boolean {
  return tokens(makeModel).some(
    (word) => word.length >= 2 && /[a-z]/.test(word) && !COMMON_VEHICLE_WORDS.has(word) && words.has(word),
  );
}

/** A number right after one of these is a document's number, not a price. */
const DOCUMENT_NUMBER = /\b(?:p\.?\s?o\.?|qt|quote|quotation|invoice|dr)\s*(?:no\.?|number|#)?[\s.:#-]*$/i;

/**
 * The amounts written in a text, in centavos, with how many times each is
 * written. "₱12,500", "P12500.00", "PHP 12,500" and "12.5k" are the same;
 * the digits of a plate ("ABC1234") are not an amount.
 */
export function amountsIn(text: string): Map<number, number> {
  const found = new Map<number, number>();
  for (const match of text.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d+)(\.\d{1,2})?(?!\d)(k\b)?/gi)) {
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    if (/[a-z]$/i.test(before) && !/(?:^|[^a-z])(?:php|p)$/i.test(before)) continue;
    if (DOCUMENT_NUMBER.test(before)) continue;
    const value = Number(`${match[1].replace(/,/g, "")}${match[2] ?? ""}`) * (match[3] ? 1000 : 1);
    const cents = Math.round(value * 100);
    if (!Number.isSafeInteger(cents) || cents < MIN_PRICE_CENTS) continue;
    found.set(cents, (found.get(cents) ?? 0) + 1);
  }
  return found;
}

/** One amount as written ("PHP 12,500.00"), or null when it is not exactly one. */
export function statedAmount(text: string): number | null {
  const found = [...amountsIn(text).keys()];
  return found.length === 1 ? found[0] : null;
}

/**
 * Whether a part or job is named: most of its words, close together. Words
 * scattered over the email do not count, so "turbo ... brake cleaning" does
 * not name "Turbo cleaning".
 */
function describes(text: string[], description: string): boolean {
  const wanted = [...descriptionWords(description)];
  if (wanted.length === 0) return false;
  const needed = Math.ceil(wanted.length * 0.75);
  const span = wanted.length + 3;
  return text.some((word, start) => {
    if (!wanted.some((want) => sameWord(want, word))) return false;
    const near = text.slice(start, start + span);
    return wanted.filter((want) => near.some((entry) => sameWord(want, entry))).length >= needed;
  });
}

export function matchContent(text: string, quote: QuoteContentForMatch): ContentMatch {
  const textWords = tokens(text);
  const amounts = amountsIn(text);
  const lines = quote.lines.filter((line) => line.unitPriceCents !== null && line.description.trim() !== "");

  // The unit.
  const plateSeen = mentionsPlate(text, quote.plate);
  const vehicleSeen = mentionsVehicle(new Set(textWords), quote.makeModel);
  const unit = plateSeen ? 3 : vehicleSeen ? 1 : 0;

  // The work, then its prices. Each amount written answers for one line, and
  // the lines named take theirs first: "brake pads 500" is not also the
  // unnamed 500 of labor.
  const described = lines.map((line) => describes(textWords, line.description));
  const describedCount = described.filter(Boolean).length;
  const left = new Map(amounts);
  const pricedAt = lines.map(() => false);
  const order = lines.map((_, index) => index).sort((a, b) => Number(described[b]) - Number(described[a]));
  for (const index of order) {
    const line = lines[index];
    const amount = [lineAmountCents(line), line.unitPriceCents ?? 0].find((cents) => (left.get(cents) ?? 0) > 0);
    if (amount === undefined) continue;
    left.set(amount, (left.get(amount) ?? 0) - 1);
    pricedAt[index] = true;
  }
  // "Parts 8,500, labor 2,000": a section's subtotal answers for all its lines.
  const sectionSeen = (section: QuoteLine["section"], cents: number) =>
    lines.filter((line) => line.section === section).length > 1 && amounts.has(cents);
  const partsSeen = sectionSeen("parts", quote.partsCents);
  const laborSeen = sectionSeen("labor", quote.laborCents);
  const priced = lines.map((line, index) => pricedAt[index] || (line.section === "parts" ? partsSeen : laborSeen));
  const pricedCount = priced.filter(Boolean).length;

  const totalSeen = amounts.has(quote.totalCents);
  const allPriced = lines.length > 1 && pricedCount === lines.length;
  const price = totalSeen || allPriced ? 3 : pricedCount > 0 && pricedCount * 2 >= lines.length ? 2 : 0;
  const allDescribed = lines.length > 0 && describedCount === lines.length;
  const work = allDescribed ? 2 : describedCount > 0 && describedCount * 2 >= lines.length ? 1 : 0;

  // An email that lists some of the lines and not the total may be agreeing
  // to only those, so it does not stand for the whole quotation.
  const complete = totalSeen || (describedCount === 0 && pricedCount === 0) || lines.every((_, i) => described[i] || priced[i]);
  // With no unit named, a common job at a common price could be anyone's:
  // the total and every line, by name or by price, have to be there.
  const identified = unit > 0 || (totalSeen && work > 0 && lines.length > 1 && (allDescribed || allPriced));

  const score = unit + price + work;
  const kinds = [unit, price, work].filter((points) => points > 0).length;
  const basis = [
    plateSeen ? `plate ${quote.plate.trim()}` : vehicleSeen ? `unit ${quote.makeModel.trim()}` : "",
    totalSeen ? `total ${formatPeso(quote.totalCents)}` : pricedCount > 0 ? `${pricedCount} of ${lines.length} prices` : "",
    describedCount > 0 ? `${describedCount} of ${lines.length} parts and labor lines` : "",
  ]
    .filter(Boolean)
    .join(", ");
  return { score, strong: score >= STRONG_SCORE && kinds >= 2 && complete && identified, plateSeen, basis };
}
