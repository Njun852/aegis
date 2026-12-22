import "server-only";

import { dispatchDueTexts, listDispatchBusinessIds, listSweepBusinessIds, runReminderSweep } from "@/lib/dal/text-blast";

/**
 * Text Blast's two background jobs. Every fifteen minutes, the reminder sweep
 * for each business that has switched automatic reminders on. Every minute, the
 * messages people wrote whose time has come.
 *
 * It lives in the server process, so it runs wherever AEGIS runs as a
 * long-lived server (`next dev`, `next start`). A host that suspends idle
 * servers would stop it; `npm run sms:run` does the same pass for an external
 * scheduler in that case.
 *
 * Both are safe to repeat: every text is claimed in the database before it is
 * sent, so a timer that fires twice, or two servers running one each, cannot
 * text anyone twice.
 */

const EVERY_MS = 15 * 60_000;
/** Long enough after boot for the database connection to be up. */
const FIRST_RUN_MS = 60_000;
/** How close to its chosen time a message goes out. */
const DISPATCH_EVERY_MS = 60_000;

const store = globalThis as typeof globalThis & {
  aegisTextBlastTimer?: NodeJS.Timeout;
  aegisDispatchTimer?: NodeJS.Timeout;
  /** Businesses whose texts are going out now, and whether more were added since. */
  aegisDispatching?: Map<string, { again: boolean }>;
};

/** One pass over every business. A failure in one never stops the others. */
export async function sweepAllBusinesses(now = new Date()): Promise<void> {
  let ids: string[];
  try {
    ids = await listSweepBusinessIds();
  } catch (error) {
    console.error("[text-blast] could not list businesses:", error instanceof Error ? error.message : error);
    return;
  }

  for (const businessId of ids) {
    try {
      const result = await runReminderSweep(businessId, now);
      if (result.created || result.sent || result.failed || result.expired) {
        console.log(`[text-blast] ${businessId}: ${result.note}`);
      }
    } catch (error) {
      // The message only: a provider error could carry a phone number.
      console.error(`[text-blast] ${businessId} failed:`, error instanceof Error ? error.message : "unknown error");
    }
  }
}

/**
 * Sends one business's due texts, now. One run at a time per business: a long
 * list takes minutes, and a second run beside it would only double the pace
 * the provider allows. A call that finds one running has it look again.
 */
export async function dispatchBusiness(businessId: string): Promise<void> {
  const running = (store.aegisDispatching ??= new Map());
  const current = running.get(businessId);
  if (current) {
    current.again = true;
    return;
  }
  const state = { again: true };
  running.set(businessId, state);
  try {
    while (state.again) {
      state.again = false;
      const { sent, failed, dropped } = await dispatchDueTexts(businessId);
      if (sent || failed || dropped) console.log(`[text-blast] ${businessId}: ${sent} sent, ${failed} failed, ${dropped} dropped`);
    }
  } catch (error) {
    // The message only: a provider error could carry a phone number. What was not sent is picked up by the next turn.
    console.error(`[text-blast] ${businessId} sending failed:`, error instanceof Error ? error.message : "unknown error");
  } finally {
    running.delete(businessId);
  }
}

/** Sends what is due for every business. One with a long list never holds up the others. */
export async function dispatchAllBusinesses(): Promise<void> {
  try {
    await Promise.all((await listDispatchBusinessIds()).map(dispatchBusiness));
  } catch (error) {
    console.error("[text-blast] could not list due texts:", error instanceof Error ? error.message : error);
  }
}

export function startTextBlastTimer(): void {
  if (!store.aegisDispatchTimer) {
    store.aegisDispatchTimer = setInterval(() => void dispatchAllBusinesses(), DISPATCH_EVERY_MS);
    store.aegisDispatchTimer.unref();
  }

  // Hot reload re-runs this module; one timer is enough.
  if (store.aegisTextBlastTimer) return;

  const first = setTimeout(() => void sweepAllBusinesses(), FIRST_RUN_MS);
  first.unref();
  store.aegisTextBlastTimer = setInterval(() => void sweepAllBusinesses(), EVERY_MS);
  // Never the reason the process stays alive.
  store.aegisTextBlastTimer.unref();
  console.log("[text-blast] reminder timer started (every 15 minutes); timed messages checked every minute");
}
