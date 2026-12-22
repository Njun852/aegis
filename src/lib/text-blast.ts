import { isPhilippineMobile, manilaDateKey } from "@/lib/booking-slots";
import { phoneKey } from "@/lib/crm";
import { nextServiceAt } from "@/lib/fleet";
import { readMobile } from "@/lib/recipient-file";
import type { ReminderOutcome, SkipReason } from "@/types";

/**
 * The rules of Text Blast, kept pure so the sweep, the screen and
 * `scripts/text-blast-check.ts` all apply exactly the same ones.
 *
 * Sending is automatic, so these rules are what stand between "a reminder when
 * the car is due" and a surprise mass-text: one text per car per due date, only
 * near the due date, only in the daytime, never to someone who opted out.
 */

/** Days after a due date a reminder is still worth sending on its own. */
export const CATCH_UP_DAYS = 30;
/** A queued text not sent within this many days is retired, never sent late. */
export const QUEUE_EXPIRY_DAYS = 14;
export const MAX_LEAD_DAYS = 30;
/** Texts are written from 9:00 up to 18:00, Manila time. */
export const SENDING_HOURS = { from: 9, to: 18 };
/**
 * Long enough for a year-end letter (about 1,300 characters), and the most
 * Twilio takes as one message. Each part is billed: 1,600 plain characters is
 * eleven texts per person, so the screen shows the count as the message is
 * written, and the send confirmation gives the total.
 */
export const MAX_TEMPLATE_LENGTH = 1600;

export const PLACEHOLDERS = ["name", "vehicle", "plate", "due", "business", "link"] as const;
export type Placeholder = (typeof PLACEHOLDERS)[number];

/** What a message written by hand may use: it is about a customer, not a car. */
export const CUSTOM_PLACEHOLDERS = ["name", "business"] as const satisfies readonly Placeholder[];
/**
 * The most people one hand-written message goes to in one press. The shop's own
 * list is about 700; at two a second a full 1,000 takes some nine minutes, sent
 * in the background.
 */
export const MAX_CUSTOM_RECIPIENTS = 1000;
/** About how many texts go out in a minute, for saying how long a list takes. */
export const TEXTS_PER_MINUTE = 110;

/** The furthest ahead a message can be timed. */
export const MAX_SCHEDULE_DAYS = 365;
/**
 * How late a text may still go out when AEGIS was not running, or had no SMS
 * provider, at its time. Past it the text is dropped and says so: a morning
 * greeting must not arrive at night.
 */
export const LATE_LIMIT_MINUTES = 180;
/**
 * A text claimed this long ago was being sent when the server stopped. Whether
 * it went out cannot be known, so it is closed and never sent again.
 */
export const STUCK_AFTER_MINUTES = 10;

/**
 * "2026-12-24T09:00", as typed on screen, read as Manila time. The error is
 * worded for the person.
 */
export function parseSendAt(value: string, now: Date): { ok: true; at: Date } | { ok: false; error: string } {
  const at = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? new Date(`${value}:00+08:00`) : new Date(Number.NaN);
  // A day that does not exist, such as Feb 30, would roll over to another one.
  if (Number.isNaN(at.getTime()) || manilaDateKey(at) !== value.slice(0, 10)) return { ok: false, error: "Choose the date and time to send." };
  if (at.getTime() <= now.getTime()) return { ok: false, error: "That time has already passed. Choose a later one, or send now." };
  if (at.getTime() > now.getTime() + MAX_SCHEDULE_DAYS * 86_400_000) return { ok: false, error: "Choose a time within the next year." };
  return { ok: true, at };
}

export const DEFAULT_TEMPLATE_WITH_LINK =
  "Hi {name}, your {vehicle} ({plate}) is due for service. Book at {link} or call us. {business}";
export const DEFAULT_TEMPLATE =
  "Hi {name}, your {vehicle} ({plate}) is due for service. Call us to book your visit. {business}";

/** The template in force: the saved one, or the default that suits the business. */
export function effectiveTemplate(saved: string | null | undefined, hasLink: boolean): string {
  const trimmed = saved?.trim();
  if (trimmed) return trimmed;
  return hasLink ? DEFAULT_TEMPLATE_WITH_LINK : DEFAULT_TEMPLATE;
}

/** Placeholders in a template that Text Blast does not know, e.g. a typo. */
export function unknownPlaceholders(template: string, allowed: readonly string[] = PLACEHOLDERS): string[] {
  const found = [...template.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]);
  return [...new Set(found.filter((name) => !allowed.includes(name)))];
}

/**
 * Numbers typed by hand, one per line or separated by commas: each as E.164,
 * duplicates dropped, and anything that is not a Philippine mobile returned
 * as typed so the screen can say which.
 */
export function parseNumbers(text: string): { valid: string[]; invalid: string[] } {
  const valid = new Set<string>();
  const invalid: string[] = [];
  for (const part of text.split(/[\n,;]+/)) {
    const typed = part.trim();
    if (!typed) continue;
    // Read as a file's cell is, so a number copied from Excel without its first 0 works too.
    const reading = readMobile(typed);
    if (reading.ok) valid.add(reading.to);
    else invalid.push(typed);
  }
  return { valid: [...valid], invalid };
}

/**
 * Fills a template. A placeholder with nothing to put in it (no booking link)
 * is removed, and the doubled space it leaves is closed up.
 */
export function renderTemplate(template: string, values: Record<Placeholder, string>): string {
  const filled = template.replace(/\{([a-z]+)\}/g, (whole, name: string) =>
    PLACEHOLDERS.includes(name as Placeholder) ? values[name as Placeholder] : whole,
  );
  // Every text Text Blast writes, and every preview of one, passes through here,
  // so this is where it is made plain SMS text: see `smsText`.
  return smsText(filled)
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ ([.,!?])/g, "$1")
    .trim();
}

/** Every character of the GSM 7-bit default alphabet; the last few count double. */
const GSM_BASIC =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà";
const GSM_EXTENDED = "^{}\\[~]|€";

/**
 * How many SMS parts a text takes, which is what a provider bills. Plain text
 * fits 160 characters in one part, 153 each once it is split; any character
 * outside the GSM alphabet (an emoji, a curly quote) drops that to 70 and 67.
 */
export function countSegments(body: string): { segments: number; characters: number; unicode: boolean } {
  const chars = [...body];
  const unicode = chars.some((char) => !GSM_BASIC.includes(char) && !GSM_EXTENDED.includes(char));

  if (unicode) {
    // UTF-16 code units are what the limit counts, so an emoji is two.
    const units = body.length;
    return { segments: units === 0 ? 0 : units <= 70 ? 1 : Math.ceil(units / 67), characters: units, unicode };
  }

  const septets = chars.reduce((sum, char) => sum + (GSM_EXTENDED.includes(char) ? 2 : 1), 0);
  return {
    segments: septets === 0 ? 0 : septets <= 160 ? 1 : Math.ceil(septets / 153),
    characters: septets,
    unicode,
  };
}

/**
 * The longest text sent in one call. Semaphore keeps only the first 1,024
 * characters of a message and drops the rest without a word: a year-end
 * letter lost its last lines, Christmas tree and all. A longer message goes
 * as several texts, cut at a paragraph, a sentence or a space.
 */
export const MAX_CHARS_PER_SEND = 1000;

/** A message as the texts it is sent as, in order: one, unless it is longer than one send takes. */
export function splitForSending(body: string, limit = MAX_CHARS_PER_SEND): string[] {
  const text = body.trim();
  if (text.length <= limit) return text ? [text] : [];

  // Each level breaks a piece too long for one text into smaller ones.
  const levels: Array<(piece: string) => string[]> = [
    (piece) => piece.split(/(?<=\n\n)/),
    (piece) => piece.split(/(?<=\n)/),
    (piece) => piece.split(/(?<=[.!?])(?=\s)/),
    (piece) => piece.split(/(?=\s)/),
    // A run with no space at all: cut by characters, never inside an emoji.
    (piece) => {
      const chunks: string[] = [];
      let chunk = "";
      for (const char of piece) {
        if (chunk.length + char.length > limit) {
          chunks.push(chunk);
          chunk = "";
        }
        chunk += char;
      }
      return chunk ? [...chunks, chunk] : chunks;
    },
  ];
  const pieces = (piece: string, level: number): string[] =>
    piece.length <= limit || level >= levels.length ? [piece] : levels[level](piece).flatMap((part) => pieces(part, level + 1));

  const parts: string[] = [];
  let current = "";
  for (const piece of pieces(text, 0)) {
    if (current && (current + piece).trimEnd().length > limit) {
      parts.push(current.trim());
      current = "";
    }
    current += piece;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.filter(Boolean);
}

/** What a message costs and how it goes: SMS parts across all its texts, and how many texts. */
export function smsSize(body: string): { segments: number; characters: number; unicode: boolean; messages: number } {
  const parts = splitForSending(body);
  const whole = countSegments(body);
  return {
    segments: parts.reduce((sum, part) => sum + countSegments(part).segments, 0),
    characters: whole.characters,
    unicode: whole.unicode,
    messages: parts.length,
  };
}

/**
 * Plain GSM text on one line. The characters that SMS cannot carry cheaply
 * (the peso sign, curly quotes, the middle dot, the dash) are swapped for
 * plain ones, since a single one would cut each part to 70; anything else
 * outside the GSM alphabet, such as an emoji, is dropped.
 */
export function plainSms(body: string): string {
  return toSms(body, false).replace(/\s+/g, " ").trim();
}

/**
 * A GSM character as it is, or a stand-in for one that is not. A character
 * with no stand-in, such as an emoji, is kept when `keep` is set, else dropped.
 */
function gsmChar(char: string, keep: boolean): string {
  if (!countSegments(char).unicode) return char;
  const swapped = SWAPS[char];
  if (swapped !== undefined) return swapped;
  // An accented letter outside the alphabet ("í", "ç") becomes its plain letter.
  const bare = char.normalize("NFD").replace(/\p{M}/gu, "");
  if (bare && !countSegments(bare).unicode) return bare;
  return keep ? char : "";
}

const SWAPS: Record<string, string> = {
  "₱": "PHP ",
  "‘": "'",
  "’": "'",
  "‚": "'",
  "“": '"',
  "”": '"',
  "„": '"',
  "·": "-",
  "•": "-",
  "–": "-",
  "—": "-",
  "…": "...",
  " ": " ",
  "\t": " ",
};

function toSms(body: string, keepSymbols: boolean): string {
  // Dropped before spaces are tidied, so a removed emoji leaves no gap behind.
  return [...body.replace(/\r\n?/g, "\n")]
    .map((char) => gsmChar(char, keepSymbols))
    .join("")
    .replace(/[ ]{2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * What a hand-written message or a reminder is sent as, line breaks kept.
 * One character outside the GSM alphabet turns the whole text into Unicode,
 * which cuts each part from 153 characters to 67, so punctuation that has a
 * plain form (curly quotes, dashes) is swapped and accents are taken off
 * letters the alphabet lacks: a slip of the keyboard never makes a text
 * longer. An emoji has no plain form and is kept: the person chose it, and
 * the screen warns them what it costs (`unicodeInSms`).
 */
export function smsText(body: string): string {
  return toSms(body, true);
}

/**
 * The visible characters, such as an emoji, that make a message go as Unicode,
 * so the screen can say so. Swapped punctuation is not listed: it is sent plain.
 */
export function unicodeInSms(body: string): string[] {
  return [...new Set([...body].filter((char) => !/\p{Cf}|[︀-️]/u.test(char) && gsmChar(char, false) === ""))];
}

/**
 * Long Unicode texts (an emoji in a message over this many parts) were
 * accepted by Semaphore and reported sent, yet never reached the phones.
 * Above it the screen warns that the text may not arrive.
 */
export const RELIABLE_UNICODE_SEGMENTS = 2;

/** The most SMS parts an AI suggestion may take; longer ones are refused. */
export const MAX_SUGGESTION_SEGMENTS = 2;

/**
 * An AI suggestion made fit to send: markdown a model may add anyway (bold,
 * headings, bullets, code marks, a wrapping pair of quotes) is taken out, then
 * it is made plain SMS text.
 */
export function cleanSmsSuggestion(text: string): string {
  const stripped = text
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*(#{1,6}\s+|[-*]\s+|\d+[.)]\s+)/gm, "")
    .replace(/\[([^\]]+)\]\((https?:[^)]+)\)/g, "$1 $2")
    .trim()
    .replace(/^"([\s\S]*)"$/, "$1");
  return plainSms(stripped);
}

/** "0917 123 4567" → "+639171234567", the form a provider is given. */
export function toE164(mobile: string): string | null {
  if (!isPhilippineMobile(mobile)) return null;
  return `+63${phoneKey(mobile).slice(1)}`;
}

/** Whether a text may be written now: daytime in Manila, any day of the week. */
export function isSendingHour(now: Date): boolean {
  const hour = new Date(now.getTime() + 8 * 3_600_000).getUTCHours();
  return hour >= SENDING_HOURS.from && hour < SENDING_HOURS.to;
}

/** Whole days from one calendar day to another; negative when `to` is earlier. */
export function daysBetween(fromKey: string, toKey: string): number {
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / 86_400_000);
}

function shiftKey(dateKey: string, days: number): string {
  return new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export interface ReminderInput {
  /** The car's latest service, or null with none on record. */
  lastServiceAt: Date | null;
  intervalMonths: number;
  /** Set when the car's schedule is in days or weeks; it then wins over the months. */
  intervalDays?: number | null;
  /** The owner's number as typed, or "" with no owner on file. */
  ownerPhone: string;
  ownerOptedOut: boolean;
  leadDays: number;
}

/**
 * What should happen about one car today. The due date is the last service
 * plus the car's own interval in months (six by default), the same date Fleet
 * shows; the reminder goes `leadDays` before it.
 *
 * Checked in this order: nothing to remind about, then the customer's wishes,
 * then whether there is a number to text, then the calendar. So a row always
 * shows the reason a person could act on first.
 */
export function reminderDecision(input: ReminderInput, now: Date): ReminderOutcome {
  if (!input.lastServiceAt) return { kind: "skip", reason: "no-history", dueKey: null };

  const dueKey = manilaDateKey(nextServiceAt(input.lastServiceAt, input));
  const skip = (reason: SkipReason): ReminderOutcome => ({ kind: "skip", reason, dueKey });

  if (input.ownerOptedOut) return skip("opted-out");
  if (!isPhilippineMobile(input.ownerPhone)) return skip("no-mobile");

  const today = manilaDateKey(now);
  const sendOn = shiftKey(dueKey, -input.leadDays);
  if (today < sendOn) return { kind: "wait", dueKey, sendOn };

  // Long overdue: texting now would be a blast about something months old.
  if (daysBetween(dueKey, today) > CATCH_UP_DAYS) return skip("too-old");

  return { kind: "send", dueKey };
}

export interface ReminderStatus {
  /** One or two words: the state the reminder is in. */
  label: string;
  /** One sentence saying why, or what happens next. */
  detail: string;
  tone: "neutral" | "accent" | "positive" | "warning" | "negative";
  icon: string;
  /** Whether a person may write this reminder themselves. */
  canSendByHand: boolean;
}

/**
 * How a car's reminder reads on the screen: a short status and one plain
 * sentence. Every row answers the same two questions, "has this customer been
 * texted?" and "if not, why not, or when?", without the words the sweep uses
 * for itself (queued, skipped, next run).
 */
export function describeReminder(
  outcome: ReminderOutcome,
  { automatic, providerConnected }: { automatic: boolean; providerConnected: boolean },
): ReminderStatus {
  if (outcome.kind === "done") {
    const service = `the ${formatKey(outcome.dueKey)} service`;
    switch (outcome.status) {
      case "sent":
        return { label: "Sent", detail: `Reminder sent for ${service}.`, tone: "positive", icon: "check", canSendByHand: false };
      case "queued":
        return {
          label: "Not sent yet",
          detail: providerConnected
            ? "The text is written and goes out on the next check."
            : "The text is written, but no SMS provider is connected to send it.",
          tone: "warning",
          icon: "clock",
          canSendByHand: false,
        };
      case "scheduled":
      case "sending":
        return { label: "Sending", detail: "The text is on its way to the provider.", tone: "accent", icon: "send", canSendByHand: false };
      case "failed":
        return { label: "Failed to send", detail: "The provider refused it. The reason is in History.", tone: "negative", icon: "circle-alert", canSendByHand: false };
      case "cancelled":
        return { label: "Cancelled", detail: `The text for ${service} was cancelled before it went out.`, tone: "neutral", icon: "minus", canSendByHand: false };
      case "expired":
        return { label: "Never sent", detail: `The text for ${service} waited more than ${QUEUE_EXPIRY_DAYS} days and was dropped.`, tone: "neutral", icon: "minus", canSendByHand: false };
    }
  }

  if (outcome.kind === "send") {
    return automatic
      ? { label: "Due now", detail: "A text will be written within 15 minutes, between 9 AM and 6 PM.", tone: "accent", icon: "send", canSendByHand: false }
      : { label: "Due now", detail: "Not texted: automatic reminders are off.", tone: "warning", icon: "alert-triangle", canSendByHand: true };
  }

  if (outcome.kind === "wait") {
    return automatic
      ? { label: "Scheduled", detail: `Will be texted on ${formatKey(outcome.sendOn)}.`, tone: "neutral", icon: "calendar", canSendByHand: false }
      : { label: "Not due yet", detail: `Due ${formatKey(outcome.dueKey)}. Automatic reminders are off.`, tone: "neutral", icon: "calendar", canSendByHand: false };
  }

  switch (outcome.reason) {
    case "too-old":
      return {
        label: "Overdue",
        detail: `More than ${CATCH_UP_DAYS} days overdue, so not texted automatically.`,
        tone: "warning",
        icon: "alert-triangle",
        canSendByHand: true,
      };
    case "opted-out":
      return { label: "Won't be texted", detail: "Reminders are switched off for this customer.", tone: "neutral", icon: "minus", canSendByHand: false };
    case "no-mobile":
      return { label: "Won't be texted", detail: "The owner has no mobile number on file.", tone: "neutral", icon: "minus", canSendByHand: false };
    case "no-history":
      return { label: "Won't be texted", detail: "No service on record yet, so there is no due date.", tone: "neutral", icon: "minus", canSendByHand: false };
  }
}

/**
 * The day the next text for this car will be written, as a date key, or null
 * when none is coming on its own: already written, never texted, or automatic
 * reminders off.
 */
export function nextReminderKey(outcome: ReminderOutcome, automatic: boolean, todayKey: string): string | null {
  if (!automatic) return null;
  if (outcome.kind === "wait") return outcome.sendOn;
  if (outcome.kind === "send") return todayKey;
  return null;
}

/** Midnight today in Manila, for "sent today". */
export function startOfManilaDay(now: Date): Date {
  return new Date(`${manilaDateKey(now)}T00:00:00+08:00`);
}

/** "Oct 2, 2026" from a date key. */
export function formatKey(dateKey: string): string {
  return new Date(`${dateKey}T12:00:00+08:00`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "Asia/Manila",
  });
}
