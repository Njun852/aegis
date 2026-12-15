import "server-only";

import { formatManila } from "@/lib/booking-slots";
import { sendPageMessage, type MetaOutcome } from "@/lib/meta/client";
import { MESSENGER_TEXT_LIMIT, fillAutoReply } from "@/lib/messenger-auto-reply";
import { readPageTokenFor } from "./ad-account";
import { businessesCollection, messengerConversationsCollection } from "./db";
import {
  MAX_MESSAGES,
  ensureBookingLinkTokenFor,
  findConversation,
  openBookingPageSlug,
} from "./messenger";
import type { MessengerAutoReplyRecord, MessengerConversationDocument } from "@/types";

/**
 * Messages AEGIS sends from the business's Page, in reply to a customer.
 *
 * Two ways in: staff typing in the Messenger inbox, and the automatic first
 * reply the webhook sends once per chat. Both go through `deliver`, which uses
 * the stored Page token and records what was sent in the chat, so the inbox
 * shows the reply even before Meta echoes it back.
 *
 * Meta decides who may be messaged. AEGIS does not guess; it sends, and turns
 * Meta's refusal into a sentence staff can act on.
 */

export type SendResult = { ok: true } | { ok: false; error: string };

type Failure = Extract<MetaOutcome<unknown>, { ok: false }>;

/** Meta's refusal, worded for staff. */
export function explainSendFailure(failure: Failure): string {
  const { code, subcode } = failure;
  if (code === 10 && subcode === 2018278) {
    return "Messenger only allows a reply within 24 hours of the customer's last message. Ask them to message the Page again.";
  }
  if (code === 551) return "This person isn't available on Messenger right now.";
  if (code === 190 || failure.reason === "token-invalid") {
    return "Meta rejected the Page token. Generate a new one in the Meta app dashboard and replace it in Admin → Businesses → Messenger.";
  }
  if (code === 10 || code === 200 || failure.reason === "no-permission") {
    return `Meta did not let the app message this person. While the AEGIS app is in Development mode it can only message people with a role on the app, and the Page token needs pages_messaging. Meta said: ${failure.detail}`;
  }
  return `Meta refused the message: ${failure.detail}`;
}

/** An address only this computer can open. */
export function isLocalAddress(url: string): boolean {
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url);
}

/**
 * The address customers reach the app at. `APP_PUBLIC_URL` wins, unless it
 * names this computer while the request came in through a public address (a
 * tunnel whose name changes on every restart): a customer cannot open
 * localhost, so the address Meta or the browser actually used is better.
 */
export function publicBase(fallback: string | null): string | null {
  const configured = process.env.APP_PUBLIC_URL?.trim().replace(/\/$/, "") || null;
  const seen = fallback?.trim().replace(/\/$/, "") || null;
  if (configured && !(isLocalAddress(configured) && seen && !isLocalAddress(seen))) return configured;
  return seen ?? configured;
}

/** Sends one text from the chat's Page and records it in the chat. */
async function deliver(
  businessId: string,
  chat: MessengerConversationDocument,
  text: string,
): Promise<SendResult> {
  const token = await readPageTokenFor(businessId);
  if (!token) {
    return {
      ok: false,
      error: "No Page access token is stored, so AEGIS cannot send. Paste one in Admin → Businesses → Messenger.",
    };
  }

  const sent = await sendPageMessage(token, chat.pageId, chat.psid, text);
  if (!sent.ok) return { ok: false, error: explainSendFailure(sent) };

  const now = new Date();
  const mid = sent.data.message_id ?? `aegis-${now.getTime()}`;
  const conversations = await messengerConversationsCollection();
  // Meta echoes the message back to the webhook under the same id; whichever
  // arrives second finds it already stored.
  await conversations.updateOne(
    { businessId, psid: chat.psid, "messages.mid": { $ne: mid } },
    {
      $set: { lastMessageAt: now },
      $push: {
        messages: {
          $each: [{ mid, text, at: now, fromPage: true }],
          $slice: -MAX_MESSAGES,
        },
      },
    },
  );
  return { ok: true };
}

/** A chat's own booking-page link, or why there is none. */
export async function bookingLinkFor(
  businessId: string,
  psid: string,
  base: string | null,
): Promise<{ ok: true; url: string } | { ok: false; error: string }> {
  const slug = await openBookingPageSlug(businessId);
  if (!slug) {
    return { ok: false, error: "The online booking page is switched off. An admin can open it in Admin → Businesses." };
  }
  if (!base) {
    return { ok: false, error: "The app's public address is not set. Add APP_PUBLIC_URL to the server's settings." };
  }
  const token = await ensureBookingLinkTokenFor(businessId, psid);
  if (!token) return { ok: false, error: "That Messenger chat is no longer on file. Reload the inbox." };
  return { ok: true, url: `${base}/book/${slug}?m=${token}` };
}

/**
 * Staff replying from the inbox. The chat is found through the signed-in
 * business, so staff can only ever write to their own business's customers.
 */
export async function sendStaffMessage(psid: string, text: string): Promise<SendResult> {
  const body = text.trim();
  if (!body) return { ok: false, error: "Type a message first." };
  if (body.length > MESSENGER_TEXT_LIMIT) {
    return { ok: false, error: `Messenger takes up to ${MESSENGER_TEXT_LIMIT} characters. Shorten the message.` };
  }
  const chat = await findConversation(psid);
  if (!chat) return { ok: false, error: "That Messenger chat is no longer on file. Reload the inbox." };
  return deliver(chat.businessId, chat, body);
}

/** "test", "Test", "TEST!" — a message that only asks whether the Page answers. */
export function isTestMessage(text: string): boolean {
  return /^test[.!?\s]*$/i.test(text.trim());
}

/**
 * The answer to a customer typing "test": proof, in Messenger, that their
 * message reached AEGIS and that AEGIS can answer from the Page. It says which
 * ad the chat is credited to and carries the chat's own booking link, so one
 * message checks the whole path. Sent every time, unlike the first reply.
 * A failure is written to the server log, since there is no one to show it to.
 */
export async function sendTestReply(
  businessId: string,
  psid: string,
  base: string | null,
): Promise<void> {
  try {
    const conversations = await messengerConversationsCollection();
    const chat = await conversations.findOne({ businessId, psid });
    if (!chat) return;

    const link = await bookingLinkFor(businessId, psid, base);
    const text = [
      `AEGIS test reply: your message reached AEGIS on ${formatManila(new Date())}, and this reply was sent from the Page.`,
      chat.campaignId
        ? `This chat is credited to the ad campaign "${chat.campaignName || chat.campaignId}".`
        : chat.adId
          ? `This chat started from ad ${chat.adId}, which is not in the synced ad account.`
          : "This chat did not start from an ad.",
      link.ok ? `Booking link for this chat: ${link.url}` : `No booking link: ${link.error}`,
    ].join("\n\n");

    const sent = await deliver(businessId, chat, text);
    if (!sent.ok) console.error("[messenger] test reply not sent:", sent.error);
  } catch (error) {
    console.error("[messenger] test reply failed:", error instanceof Error ? error.message : error);
  }
}

/**
 * The automatic first reply, called by the webhook after a customer's message
 * is stored. It runs at most once per chat: the chat is claimed before anything
 * is sent, so Meta retrying a delivery, or two messages arriving together,
 * cannot send it twice. It never answers a chat staff have already replied in.
 */
export async function autoReplyToChat(
  businessId: string,
  psid: string,
  base: string | null,
): Promise<void> {
  const businesses = await businessesCollection();
  const business = await businesses.findOne(
    { businessId },
    { projection: { messengerAutoReply: 1 } },
  );
  const config = business?.messengerAutoReply;
  if (!config?.enabled) return;

  const conversations = await messengerConversationsCollection();
  const chat = await conversations.findOne({ businessId, psid });
  if (!chat || chat.autoReply) return;
  if (config.scope === "ads" && !chat.adId) return;
  if (chat.messages.some((message) => message.fromPage)) return;

  const claim: MessengerAutoReplyRecord = { at: new Date(), state: "sending", note: "" };
  const claimed = await conversations.updateOne(
    { businessId, psid, $or: [{ autoReply: null }, { autoReply: { $exists: false } }] },
    { $set: { autoReply: claim } },
  );
  if (claimed.modifiedCount === 0) return;

  const finish = (state: "sent" | "failed", note: string) =>
    conversations.updateOne(
      { businessId, psid },
      { $set: { autoReply: { at: new Date(), state, note } } },
    );

  try {
    const link = await bookingLinkFor(businessId, psid, base);
    if (!link.ok) {
      await finish("failed", link.error);
      return;
    }
    const sent = await deliver(businessId, chat, fillAutoReply(config.text, link.url));
    await finish(sent.ok ? "sent" : "failed", sent.ok ? "" : sent.error);
  } catch (error) {
    await finish("failed", error instanceof Error ? error.message : "The reply could not be sent.");
  }
}
