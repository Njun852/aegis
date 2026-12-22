"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { requireModule } from "@/lib/dal/businesses";
import { setCustomerSmsOptOut } from "@/lib/dal/customers";
import { InputError } from "@/lib/dal/refs";
import {
  cancelSend,
  findTexts,
  listSendRecipients,
  queueManualReminder,
  retrySend,
  runReminderSweep,
  saveTextBlastSettings,
  sendCustomMessage,
  setVehicleSchedule,
} from "@/lib/dal/text-blast";
import { verifySession } from "@/lib/dal/session";
import { findUserById } from "@/lib/dal/users";
import type { IntervalUnit } from "@/lib/fleet";
import { dispatchBusiness } from "@/lib/sms/timer";
import { MAX_CUSTOM_RECIPIENTS } from "@/lib/text-blast";
import type { CustomMessageInput, SmsFound, SmsSendRecipient, SmsSender } from "@/types";

/**
 * Text Blast's actions. Each asserts the module entitlement first, and takes
 * the business from that check: the sweep functions are addressed by business
 * id, and that id must come from the session, never from the browser.
 */

type Result = { ok: true; note?: string } | { ok: false; error: string };

async function attempt(work: () => Promise<string | void>): Promise<Result> {
  try {
    const note = await work();
    revalidatePath("/text-blast");
    return { ok: true, note: note ?? undefined };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * The person signed in, for History's "sent by". Read here rather than in the
 * DAL, which the sweep and the check script also run with no session at all.
 */
async function textBlastSender(): Promise<SmsSender> {
  const { userId } = await verifySession();
  const user = await findUserById(userId);
  return { userId, name: user?.name || user?.username || "Unknown user" };
}

export async function saveTextBlastSettingsAction(input: {
  enabled: boolean;
  template: string;
  leadDays: number;
}): Promise<Result> {
  const business = await requireModule("sms");
  const saved = await attempt(() =>
    saveTextBlastSettings(business.id, {
      enabled: Boolean(input.enabled),
      template: String(input.template),
      leadDays: Number(input.leadDays),
    }),
  );
  if (!saved.ok || !input.enabled) return saved;

  // Switching on, or saving while on, runs the sweep straight away instead of
  // leaving the first reminders to the timer's next turn up to fifteen minutes
  // away. Same rules and limits as the timer, which is why it is safe to run.
  try {
    const sweep = await runReminderSweep(business.id);
    revalidatePath("/text-blast");
    return { ok: true, note: sweep.note };
  } catch {
    return { ok: true, note: "Saved. The next automatic run, within 15 minutes, will write any reminders due." };
  }
}

export async function setSmsOptOutAction(customerRef: string, optedOut: boolean): Promise<Result> {
  await requireModule("sms");
  const result = await attempt(() => setCustomerSmsOptOut(customerRef, optedOut));
  if (result.ok) revalidatePath("/crm");
  return result;
}

/** One reminder a person asked for, for a car the sweep leaves alone. */
export async function sendReminderAction(vehicleRef: string): Promise<Result> {
  const business = await requireModule("sms");
  const by = await textBlastSender();
  return attempt(() => queueManualReminder(business.id, String(vehicleRef), new Date(), by));
}

/** How often one car is serviced, which moves its due date and its reminder. */
export async function setVehicleScheduleAction(
  vehicleRef: string,
  input: { count: number; unit: IntervalUnit },
): Promise<Result> {
  const business = await requireModule("sms");
  const result = await attempt(() =>
    setVehicleSchedule(business.id, String(vehicleRef), {
      count: Number(input?.count),
      unit: String(input?.unit) as IntervalUnit,
    }),
  );
  if (result.ok) revalidatePath("/crm");
  return result;
}

/**
 * A message a person wrote, to the people they picked, now or at a set time.
 * Writing the texts is all this waits for. They go out after the answer is
 * sent, so a list of hundreds never holds the page; if the server stops
 * partway, its timer carries on from the first text not yet claimed.
 */
export async function sendCustomMessageAction(input: CustomMessageInput): Promise<Result> {
  const business = await requireModule("sms");
  const by = await textBlastSender();
  const people = Array.isArray(input.people) ? input.people : [];
  if (people.length > MAX_CUSTOM_RECIPIENTS) {
    return { ok: false, error: `One message can go to at most ${MAX_CUSTOM_RECIPIENTS} people. Send it in parts.` };
  }
  const result = await attempt(() =>
    sendCustomMessage(
      business.id,
      {
        body: String(input.body ?? ""),
        customerRefs: Array.isArray(input.customerRefs) ? input.customerRefs.map(String) : [],
        numbers: String(input.numbers ?? ""),
        people: people.map((person) => ({ to: String(person?.to ?? ""), name: String(person?.name ?? "") })),
        fileName: String(input.fileName ?? ""),
        sendAt: input.sendAt ? String(input.sendAt) : null,
        requestId: input.requestId ? String(input.requestId).slice(0, 64) : undefined,
      },
      new Date(),
      by,
    ),
  );
  if (result.ok && !input.sendAt) after(() => dispatchBusiness(business.id));
  return result;
}

/** Stops a timed message, or what is left of one going out. */
export async function cancelSendAction(sendRef: string): Promise<Result> {
  const business = await requireModule("sms");
  const by = await textBlastSender();
  return attempt(() => cancelSend(business.id, String(sendRef), by));
}

/** Sends again only those texts of a send that are known never to have gone out. */
export async function retrySendAction(sendRef: string): Promise<Result> {
  const business = await requireModule("sms");
  const result = await attempt(() => retrySend(business.id, String(sendRef)));
  if (result.ok) after(() => dispatchBusiness(business.id));
  return result;
}

/** Every text to one person, by part of their name or number. */
export async function findTextsAction(term: string): Promise<SmsFound[]> {
  const business = await requireModule("sms");
  return findTexts(business.id, String(term));
}

/**
 * Who one past send went to and what became of each text, read when History
 * opens that send rather than shipped with the page for every send.
 */
export async function listSendRecipientsAction(key: string): Promise<SmsSendRecipient[]> {
  const business = await requireModule("sms");
  return listSendRecipients(business.id, String(key));
}
