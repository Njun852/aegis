/**
 * Text Blast: messages to customers, sent now or at a set time, and automatic
 * reminders when a car is due for service. Nothing here may read as sent until
 * the SMS provider reports it accepted the text.
 */

/**
 * Where a text stands. `scheduled` waits for its time and `queued` for the
 * next pass. `sending` means one sender has claimed it: from then on no other
 * may touch it, which is what keeps a text from going out twice. The rest are
 * final, unless a person presses Try again on a `failed` or `expired` one that
 * is known never to have gone out.
 */
export type SmsStatus = "scheduled" | "queued" | "sending" | "sent" | "failed" | "expired" | "cancelled";

/**
 * Why a text exists: the automatic sweep, a person pressing "Send reminder",
 * or a message a person wrote themselves on the New message tab.
 */
export type SmsKind = "service-due" | "manual" | "custom";

/** Per-business settings, stored on the business record. */
export interface TextBlastConfig {
  /** The automatic sweep runs for this business only while this is true. */
  enabled: boolean;
  template: string;
  /** Days before the due date to send. 0 sends on the day it falls due. */
  leadDays: number;
  updatedAt: Date;
  /** When the sweep last ran for this business, and what it did, in words. */
  lastRunAt?: Date | null;
  lastRunNote?: string | null;
}

/** The same, as the screen receives it. */
export interface TextBlastSettings {
  enabled: boolean;
  template: string;
  leadDays: number;
  /** ISO 8601. */
  lastRunAt: string | null;
  lastRunNote: string | null;
}

/** Stored shape. One document per text. */
export interface SmsMessageDocument {
  businessId: string;
  ref: string;
  kind: SmsKind;
  /** "" on a `custom` text, which is about no car. */
  vehicleRef: string;
  /** "" on a `custom` text sent to a number typed in by hand. */
  customerRef: string;
  /** E.164, "+639171234567". */
  to: string;
  body: string;
  /** How many SMS parts the body takes, which is what a provider bills. */
  segments: number;
  /**
   * The due date this reminder is for, "2026-10-02". With `vehicleRef` it is
   * unique, which is what holds a car to one reminder per due date however
   * often the sweep runs. A `custom` text has no due date: it carries its own
   * `ref` here, which keeps it unique under the same index.
   */
  dueKey: string;
  status: SmsStatus;
  /** Why it is in this state, in words: "No SMS provider connected". */
  statusNote: string;
  provider: string | null;
  providerMessageId: string | null;
  createdAt: Date;
  sentAt: Date | null;
  /**
   * The send this text went out in, "SB-1001": one press of Send, one
   * reminder sent by hand, or one run of the sweep. Missing on texts written
   * before sends were recorded; History groups those by when they were written.
   */
  sendRef?: string;
  /** The name a file had for this number, on a text to someone from a file. */
  recipientName?: string;
  /** From an uploaded file: a customer's wish not to be texted then stops it, which it does not for a number typed by hand. */
  fromFile?: boolean;
  /**
   * When it goes out: the time chosen, or the moment Send was pressed. Null
   * only while its send is still being written, so half a list never starts
   * going out. Missing on reminders the sweep writes and on every text from
   * before timed texts, which the dispatcher therefore never touches.
   */
  sendAt?: Date | null;
  /** When a sender claimed it. */
  claimedAt?: Date;
  /** On a failed or expired text: it is certain it never went out, so Try again is safe. */
  retryable?: boolean;
}

/** Who pressed Send. Null on a send the automatic sweep made. */
export interface SmsSender {
  userId: string;
  name: string;
}

/**
 * Stored shape. One document per send: what History lists. The texts
 * themselves stay in `smsMessages`, each carrying this `ref` as `sendRef`, so
 * a recipient's status is always the text's own.
 */
export interface SmsSendDocument {
  businessId: string;
  ref: string;
  kind: SmsKind;
  /**
   * The message as written, placeholders and all: the hand-written text, the
   * reminder template a sweep used, or the one reminder sent by hand.
   */
  body: string;
  sentBy: SmsSender | null;
  /** Customers picked who could not be texted: opted out or no mobile. */
  leftOut: number;
  createdAt: Date;
  /** The time chosen for it, or missing when it was sent at once. */
  sendAt?: Date;
  /** The file its people came from, by name. The file itself is not kept. */
  fileName?: string;
}

/** One send as History lists it. */
export interface SmsSend {
  /** "SB-1001", or a key built from the time for a send made before sends were recorded. */
  key: string;
  /** "SB-1001", or null for an older send. */
  ref: string | null;
  kind: SmsKind;
  body: string;
  /** A person's name, "Automatic" for the sweep, or "Not recorded" for an older send. */
  by: string;
  /** "Oct 2 · 09:15" */
  at: string;
  recipients: number;
  leftOut: number;
  /** How many of its texts are in each state. */
  statuses: Record<SmsStatus, number>;
  /** SMS parts across every text, which is what a provider bills. */
  segments: number;
  /** "Wed, Dec 24, 2026 · 9:00 AM", for a send with a chosen time. */
  sendAt: string | null;
  /** ISO 8601, to put the next one to go out first. */
  sendAtIso: string | null;
  fileName: string | null;
  /** How many of its texts never went out and can safely be tried again. */
  retryable: number;
  /** How many can still be stopped. A reminder waiting on the sweep is not among them. */
  cancellable: number;
}

/** One person a send went to, loaded when History opens that send. */
export interface SmsSendRecipient {
  ref: string;
  to: string;
  /** The customer's name, or the file's, or "" for a number typed in by hand. */
  name: string;
  body: string;
  status: SmsStatus;
  statusNote: string;
  /** "Oct 2 · 09:16", or null while not sent. */
  sent: string | null;
  /** "Oct 2, 2026", the service a reminder is about. Null on a message written by hand. */
  due: string | null;
}

/** One text found by name or number, across every send. */
export interface SmsFound extends SmsSendRecipient {
  /** The send it belongs to, or null on a text from before sends were recorded. */
  sendRef: string | null;
  kind: SmsKind;
  /** "Oct 2 · 09:15", when it was written. */
  created: string;
}

/** How many texts are waiting and have gone out, for the top of the screen. */
export interface TextBlastCounts {
  scheduled: number;
  waiting: number;
  sentToday: number;
  sent7: number;
  sent30: number;
}

/** A message a person wrote, as the screen sends it. */
export interface CustomMessageInput {
  body: string;
  customerRefs: string[];
  /** Numbers typed by hand, one per line or separated by commas. */
  numbers: string;
  /** People from an uploaded file, already reviewed on screen. */
  people?: { to: string; name: string }[];
  fileName?: string;
  /** Manila wall-clock, "2026-12-24T09:00". Null or missing sends now. */
  sendAt?: string | null;
  /**
   * Made once per message on screen. A second press, or a retry after the
   * connection dropped, carries the same one and is recognised, not sent again.
   */
  requestId?: string;
}

export interface SmsMessage {
  ref: string;
  kind: SmsKind;
  vehicleRef: string;
  customerRef: string;
  to: string;
  body: string;
  segments: number;
  dueKey: string;
  status: SmsStatus;
  statusNote: string;
  /** "Oct 2 · 09:15" */
  created: string;
  /** "Oct 2 · 09:16", or null while not sent. */
  sent: string | null;
}

/** What the sweep will do, or has done, about one car. */
export type ReminderOutcome =
  /** Due and eligible: the next sweep in sending hours writes the text. */
  | { kind: "send"; dueKey: string }
  /** Not yet due. `sendOn` is the day the text will be written. */
  | { kind: "wait"; dueKey: string; sendOn: string }
  /** A text for this due date already exists. */
  | { kind: "done"; dueKey: string; status: SmsStatus }
  | { kind: "skip"; reason: SkipReason; dueKey: string | null };

export type SkipReason =
  | "no-history"
  | "no-mobile"
  | "opted-out"
  /** Overdue for longer than the catch-up window, so not texted automatically. */
  | "too-old";

/** One row of the Upcoming list. */
export interface ReminderRow {
  vehicleRef: string;
  plate: string;
  vehicle: string;
  customerRef: string;
  ownerName: string;
  ownerPhone: string;
  optedOut: boolean;
  /** "Oct 2, 2026", or null with no service on record. */
  dueDay: string | null;
  /** "Apr 2, 2026", the latest service on record, or null with none. */
  lastServiceDay: string | null;
  /** How often the car is serviced, which sets the due date. */
  intervalMonths: number;
  intervalDays: number | null;
  outcome: ReminderOutcome;
  /** The text as it would read for this car, for the preview. */
  preview: string;
}

/** A customer as the New message tab lists them. */
export interface TextBlastRecipient {
  ref: string;
  name: string;
  phone: string;
  optedOut: boolean;
  /** Whether the number on file is a Philippine mobile a text can reach. */
  mobile: boolean;
}

/** What one run of the sweep did. */
export interface SweepResult {
  /** False when the business is not set up to run: why is in `note`. */
  ran: boolean;
  created: number;
  sent: number;
  failed: number;
  expired: number;
  note: string;
}
