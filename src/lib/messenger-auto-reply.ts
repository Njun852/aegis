import type { MessengerAutoReplySettings } from "@/types";

/**
 * The automatic Messenger reply's rules, kept pure so the admin screen and the
 * webhook agree on them: what the reply says by default, how its `{link}` is
 * filled, and how long it may be.
 */

/** Messenger refuses a text message over 2,000 characters. */
export const MESSENGER_TEXT_LIMIT = 2000;

/** Room left for the link itself, so a saved reply always fits once filled. */
export const AUTO_REPLY_TEXT_LIMIT = 1500;

export const DEFAULT_AUTO_REPLY: MessengerAutoReplySettings = {
  enabled: false,
  scope: "ads",
  text: "Hi! Thanks for messaging us. You can pick a time and book your service here: {link}\n\nOur team will confirm your booking shortly.",
};

/** The reply as sent: `{link}` filled in, or the link added at the end when the text has none. */
export function fillAutoReply(text: string, link: string): string {
  const body = text.trim() || DEFAULT_AUTO_REPLY.text;
  return body.includes("{link}") ? body.replaceAll("{link}", link) : `${body}\n\n${link}`;
}
