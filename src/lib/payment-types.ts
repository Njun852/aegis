import type { IntakePaymentMethod, MoneyAccount } from "@/types";

/**
 * How money in was paid, as the shop's daily sales sheet writes it: "GCASH",
 * "CREDIT CARD", or "QR / CASH" when a customer paid two ways. Separate from
 * the account it went into: a QR and a card payment can reach one bank
 * account. Typed, with the common ones suggested, so a new way to pay needs
 * no change here. Pure, so the forms and the server agree.
 */

/** The common ones, suggested as a person types. Anything else can be typed. */
export const PAYMENT_TYPES = ["Cash", "GCash", "Maya", "QR", "Credit card", "Debit card", "Bank transfer", "Cheque"];

/** The longest payment type, so it fits its column on the PDF. */
export const PAYMENT_TYPE_MAX_LENGTH = 40;

const plain = (text: string) => text.toLowerCase().replace(/[\s-]+/g, "");

/**
 * A typed payment type, tidied: "gcash" and "G-Cash" are the suggested
 * "GCash", so one type is never written two ways, and "GCASH/QR" is
 * "GCash / QR".
 */
export function tidyPaymentType(text: string): string {
  return text
    .split("/")
    .map((part) => part.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .map((part) => PAYMENT_TYPES.find((entry) => plain(entry) === plain(part)) ?? part)
    .join(" / ");
}

/** What is typed, as the types before the last slash and the one being typed. */
function parts(text: string): { before: string[]; typing: string } {
  const all = text.split("/");
  return { before: all.slice(0, -1).filter((part) => part.trim()), typing: all[all.length - 1] };
}

/**
 * The suggestions for what is typed: those containing it, the ones starting
 * with it first. An empty box, or one already holding a suggestion, lists
 * them all so another can be picked. After a slash they are for the next
 * type, without those already typed.
 */
export function suggestPaymentTypes(text: string): string[] {
  const { before, typing } = parts(text);
  const used = before.map(plain);
  const left = PAYMENT_TYPES.filter((entry) => !used.includes(plain(entry)));
  const typed = plain(typing);
  if (!typed || left.some((entry) => plain(entry) === typed)) return left;
  const starts = left.filter((entry) => plain(entry).startsWith(typed));
  return [...starts, ...left.filter((entry) => !starts.includes(entry) && plain(entry).includes(typed))];
}

/** What is typed with a suggestion picked: it takes the place of the type being typed. */
export function pickPaymentType(text: string, picked: string): string {
  return tidyPaymentType([...parts(text).before, picked].join("/"));
}

/** Why money in cannot be recorded with this payment type, or null when it can. */
export function paymentTypeProblem(text: string): string | null {
  const value = tidyPaymentType(text);
  if (!value) return "Enter the payment type, such as Cash or GCash.";
  return value.length > PAYMENT_TYPE_MAX_LENGTH ? `Keep the payment type to ${PAYMENT_TYPE_MAX_LENGTH} characters.` : null;
}

/** The type an account's own kind implies, to start the form on, or null when it could be several. */
export function paymentTypeForAccount(account: Pick<MoneyAccount, "type" | "name" | "institution"> | undefined): string | null {
  if (!account) return null;
  if (account.type === "cash") return "Cash";
  if (account.type !== "ewallet") return null;
  const named = plain(`${account.institution} ${account.name}`);
  if (named.includes("gcash")) return "GCash";
  return named.includes("maya") ? "Maya" : null;
}

/** The type a scanned document's method implies, or null when it could be several (a card, an e-wallet). */
export function paymentTypeForMethod(method: IntakePaymentMethod): string | null {
  if (method === "cash") return "Cash";
  if (method === "cheque") return "Cheque";
  return method === "bank" ? "Bank transfer" : null;
}
