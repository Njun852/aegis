import type { MessengerAutoReplyConfig, MetaAdsConfig } from "./ads";
import type { OptionalModuleKey } from "./business";
import type { MailAutoReplyConfig } from "./mail";
import type { OwnerAlertConfig } from "./owner-alerts";
import type { QuotationConfig } from "./quotations";
import type { TextBlastConfig } from "./text-blast";

/**
 * AEGIS staff see and administer every business. A member only ever sees the
 * businesses they hold a membership for.
 */
export type UserRole = "aegis_admin" | "member";

/** What a member does in one business; see `src/lib/business-roles.ts`. */
export type BusinessRole = "owner" | "service_advisor" | "accounting" | "marketing_admin";

export interface AegisUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  /** Where the user lands before they pick a business. */
  defaultBusinessId: string;
}

/** Links a member to one business. Admins bypass this collection entirely. */
export interface Membership {
  userId: string;
  businessId: string;
  /** Always set. A stored value that is not a known role reads as the default. */
  role: BusinessRole;
}

/** An account as the Users screen sees it. Never carries a password or hash. */
export interface ManagedUser {
  id: string;
  username: string;
  name: string;
  role: UserRole;
  /** Businesses a member may reach. Empty for administrators, who reach all. */
  businessIds: string[];
  /** The member's role in each of those businesses. */
  businessRoles: Record<string, BusinessRole>;
  /** ISO 8601. */
  createdAt: string;
}

/** What `verifySession()` hands back to every DAL read. */
export interface AegisSession {
  userId: string;
  role: UserRole;
  /** Already validated against the user's memberships — safe to filter on. */
  activeBusinessId: string;
  /** The member's role in the active business. Null for administrators only. */
  businessRole: BusinessRole | null;
}

/** Stored shape of `businesses`. `modules` is the entitlement grant. */
/**
 * A connected mailbox, as stored on the business.
 *
 * The app password is held encrypted (`src/lib/auth/secrets.ts`) and never
 * leaves the server: no read path returns `secretCipher` to a browser, and the
 * admin screen shows only whether a mailbox is configured and which address.
 */
export interface MailboxConfig {
  /** The address AEGIS signs in to, and sends replies from. */
  address: string;
  /** The Gmail app password, AES-256-GCM encrypted. Server-only, always. */
  secretCipher: string;
  updatedAt: Date;
}

/**
 * The business's own SMS account (Semaphore), which every text it sends goes
 * through: reminders, messages written by hand, owner alerts. The API key is
 * held encrypted like the mailbox password and never leaves the server.
 */
export interface SmsSenderConfig {
  provider: "semaphore";
  /** The Semaphore API key, AES-256-GCM encrypted. Server-only, always. */
  apiKeyCipher: string;
  /** The key's last four characters, so the screen can tell keys apart. */
  keyHint: string;
  /** The approved sender name texts show as from, or null for Semaphore's default. */
  senderName: string | null;
  updatedAt: Date;
}

/** What the admin screen may know about a business's SMS account. Never the key. */
export interface SmsSenderStatus {
  /** Where this business's texts go out from right now. */
  source: "business" | "server" | "none";
  provider: string | null;
  /** "…f4f", only for the business's own key. */
  keyHint: string | null;
  senderName: string | null;
  /** ISO 8601, when the business's own key was saved. */
  updatedAt: string | null;
  /** True when a key is stored but cannot be decrypted with this server's key. */
  unreadable: boolean;
}

export interface BusinessDocument {
  businessId: string;
  name: string;
  meta: string;
  onboarded: string;
  modules: OptionalModuleKey[];
  status: "active" | "suspended";
  /** Absent until an admin connects a mailbox for this business. */
  mailbox?: MailboxConfig;
  /** Absent until an admin connects the business's own SMS account. */
  smsSender?: SmsSenderConfig;
  /** Absent until an admin connects a Meta ad account for this business. */
  metaAds?: MetaAdsConfig;
  /** Absent until an admin turns on the public booking page. */
  onlineBooking?: OnlineBookingConfig;
  /** Absent until someone saves Text Blast settings; treated as switched off. */
  textBlast?: TextBlastConfig;
  /** Absent until someone saves the quotation letterhead; defaults apply. */
  quotation?: QuotationConfig;
  /** Absent until an admin saves owner text alerts; treated as switched off. */
  ownerAlerts?: OwnerAlertConfig;
  /** Absent until an admin switches automatic mail replies on; treated as off. */
  mailAutoReply?: MailAutoReplyConfig;
  /** Absent until an admin saves the Messenger auto-reply; treated as off. */
  messengerAutoReply?: MessengerAutoReplyConfig;
}

/**
 * The public booking page at /book/<slug>. Anyone can open it without an
 * account, so it is off until an admin switches it on.
 */
export interface OnlineBookingConfig {
  enabled: boolean;
  /** Lower case letters, digits and dashes. Unique across businesses. */
  slug: string;
}

/** What the admin panel shows about the public page. */
export interface OnlineBookingStatus {
  enabled: boolean;
  slug: string | null;
  /** Whether the business holds Bookings, without which the page stays closed. */
  hasBookings: boolean;
  /** Requests received through the page so far. */
  requestCount: number;
}

/** What the admin screen may safely know about a mailbox. Never the password. */
export interface MailboxStatus {
  connected: boolean;
  address: string | null;
  updatedAt: string | null;
  /** ISO 8601 of the last successful retrieval, or null if none has succeeded. */
  lastSyncAt: string | null;
  /** The last failure, already worded for a person. */
  lastError: string | null;
  lastErrorAt: string | null;
}

/**
 * Where the last sync got to, kept apart from the business record because it is
 * rewritten on every run while the mailbox config almost never changes.
 */
export interface MailSyncDocument {
  businessId: string;
  /** IMAP resets UIDs when this changes; a change forces a fresh import. */
  uidValidity: string | null;
  lastUid: number | null;
  lastSyncAt: Date | null;
  lastOutcome: string | null;
  lastError: string | null;
  lastErrorAt: Date | null;
}
