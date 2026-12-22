import "server-only";

import { splitForSending } from "@/lib/text-blast";

/**
 * The one place an SMS provider plugs in.
 *
 * The provider is Semaphore (semaphore.co), switched on by putting its API key
 * in the environment. With no key, `getSmsProvider` returns null and Text Blast
 * leaves every message queued, marked as not sent. Nothing else in the app
 * names a provider or knows how a text is delivered.
 *
 * What an adapter must honour:
 *
 * - `send` reports the truth. Return `ok: true` only when the provider accepted
 *   the message; anything else is `ok: false` with a reason a person can read.
 *   The sweep records exactly what is returned and never assumes delivery.
 * - `send` must not throw for an ordinary refusal (bad number, no credit).
 *   Throw only for a fault; the sweep catches it and marks the text failed.
 * - `to` arrives in E.164 ("+639171234567"). Convert here if the provider
 *   wants another form.
 * - Credentials come from the environment, never from the database or a
 *   browser, and are never logged.
 */
export interface SmsProvider {
  /** Shown beside each sent message: "semaphore", "twilio". */
  name: string;
  send(to: string, body: string): Promise<SmsSendResult>;
}

export type SmsSendResult =
  /** `id` is the provider's message id; a long text sent in parts has theirs joined with commas. */
  | { ok: true; id: string }
  /**
   * `unsure` marks a failure after which some or all of the text may still have
   * reached the phone: only part of it was accepted, or the provider broke off
   * without a clear answer. Such a text is never offered to be tried again.
   */
  | { ok: false; error: string; unsure?: true };

/**
 * The server-wide account from the environment. A business with its own
 * account connected in Business Management sends through that one instead:
 * see `smsProviderFor` in `src/lib/dal/sms-sender.ts`, which every sender uses.
 */
export function getSmsProvider(): SmsProvider | null {
  const apiKey = process.env.SEMAPHORE_API_KEY?.trim();
  if (!apiKey) return null;
  return semaphoreProvider(apiKey, process.env.SEMAPHORE_SENDER_NAME?.trim() || null);
}

/** For the screen and System Status: is anything able to send? */
export function smsProviderName(): string | null {
  return getSmsProvider()?.name ?? null;
}

// ---- Semaphore -------------------------------------------------------------------

const SEMAPHORE_URL = "https://api.semaphore.co/api/v4/messages";

/**
 * Semaphore allows 120 send calls a minute. The sweep sends one text per call,
 * one after another, so spacing calls half a second apart keeps a large batch
 * under the limit instead of having its tail refused and marked failed.
 */
const MIN_GAP_MS = 500;
const store = globalThis as typeof globalThis & { aegisSemaphoreLastCall?: number };

async function waitForSlot(): Promise<void> {
  const wait = (store.aegisSemaphoreLastCall ?? 0) + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  store.aegisSemaphoreLastCall = Date.now();
}

/** "+639171234567" → "09171234567", the form Semaphore's own examples use. Null for anything that is not a Philippine mobile. */
export function toSemaphoreNumber(e164: string): string | null {
  const match = /^\+63(9\d{9})$/.exec(e164.replace(/[\s-]/g, ""));
  return match ? `0${match[1]}` : null;
}

/**
 * Semaphore's docs give no shape for a refusal, and in practice it answers with
 * either a list of strings or an object of field → messages. Every string in
 * whatever came back is collected, so the person reads Semaphore's own words.
 */
function errorText(payload: unknown): string {
  const found: string[] = [];
  const walk = (value: unknown) => {
    if (typeof value === "string") found.push(value);
    else if (Array.isArray(value)) value.forEach(walk);
    else if (value && typeof value === "object") Object.values(value).forEach(walk);
  };
  walk(payload);
  const text = [...new Set(found.map((line) => line.trim()).filter(Boolean))].join(" ");
  return text.slice(0, 300);
}

export type SemaphoreAccountCheck =
  | { ok: true; accountName: string; creditBalance: number | null; senderNames: string[] }
  | { ok: false; error: string };

/**
 * Signs in to Semaphore with a key and reads the account, its credit and its
 * approved sender names. Sends nothing and spends nothing: it is how a key is
 * tested when an admin connects it.
 */
export async function checkSemaphoreAccount(apiKey: string): Promise<SemaphoreAccountCheck> {
  const query = `apikey=${encodeURIComponent(apiKey)}`;
  let account: Response;
  try {
    account = await fetch(`${SEMAPHORE_ACCOUNT_URL}?${query}`, { signal: AbortSignal.timeout(15_000) });
  } catch {
    return { ok: false, error: "Could not reach Semaphore. Check the server's internet connection and try again." };
  }
  if (account.status === 401 || account.status === 403) return { ok: false, error: "Semaphore refused the API key." };
  const raw = await account.text();
  let payload: unknown = raw;
  try {
    payload = JSON.parse(raw);
  } catch {
    // Read as text below.
  }
  const record = (Array.isArray(payload) ? payload[0] : payload) as Record<string, unknown> | undefined;
  if (!account.ok || !record || typeof record !== "object" || !("account_name" in record || "account_id" in record)) {
    const reason = errorText(payload);
    return { ok: false, error: reason ? `Semaphore: ${reason}` : `Semaphore did not accept the key (HTTP ${account.status}).` };
  }

  let senderNames: string[] = [];
  try {
    const names = await fetch(`${SEMAPHORE_ACCOUNT_URL}/sendernames?${query}`, { signal: AbortSignal.timeout(15_000) });
    const list = (await names.json()) as unknown;
    if (Array.isArray(list)) {
      senderNames = list
        .filter((entry) => {
          const status = String((entry as Record<string, unknown>)?.status ?? "").toLowerCase();
          return !status || status === "active" || status === "approved";
        })
        .map((entry) => String((entry as Record<string, unknown>)?.name ?? "").trim())
        .filter(Boolean);
    }
  } catch {
    // The account answered; the list of names is a nicety.
  }

  const credit = Number(record.credit_balance);
  return {
    ok: true,
    accountName: String(record.account_name ?? ""),
    creditBalance: Number.isFinite(credit) ? credit : null,
    senderNames,
  };
}

const SEMAPHORE_ACCOUNT_URL = "https://api.semaphore.co/api/v4/account";

/** A Semaphore account to send through: the server's, or one business's own. */
export function semaphoreProvider(apiKey: string, senderName: string | null): SmsProvider {
  return {
    name: "semaphore",
    async send(to, body) {
      const number = toSemaphoreNumber(to);
      if (!number) return { ok: false, error: "Semaphore only sends to Philippine mobile numbers (09XX XXX XXXX)." };

      // Semaphore cuts a message at 1,024 characters, so a longer one goes as
      // several texts, in order. Checked whole before the first is sent.
      const parts = splitForSending(body);
      if (parts.length === 0) return { ok: false, error: "The text is empty." };

      // Semaphore silently drops any message that starts with "TEST" while still
      // answering as if it went out, so it is refused here rather than recorded as sent.
      if (parts.some((part) => /^\s*test/i.test(part))) {
        return {
          ok: false,
          error:
            parts.length > 1
              ? "Semaphore does not send texts that begin with \"TEST\", and one part of this long message would. Reword it."
              : "Semaphore does not send texts that begin with \"TEST\". Reword the start of the message.",
        };
      }

      const ids: string[] = [];
      for (const [index, part] of parts.entries()) {
        let result: SmsSendResult;
        try {
          result = await sendOne(number, part);
        } catch (error) {
          // Before anything went out, a fault is the sweep's to record; after, the parts sent must be said.
          if (index === 0) throw error;
          result = { ok: false, error: error instanceof Error ? error.message : "The connection failed." };
        }
        if (!result.ok) {
          if (index === 0) return result;
          // The earlier parts went out and cannot be called back: say so, so it is not sent again whole.
          return { ok: false, unsure: true, error: `Only ${index} of ${parts.length} parts went out. Part ${index + 1}: ${result.error}` };
        }
        ids.push(result.id);
      }
      return { ok: true, id: ids.join(",") };
    },
  };

  async function sendOne(number: string, body: string): Promise<SmsSendResult> {
    const form = new URLSearchParams({ apikey: apiKey, number, message: body });
    if (senderName) form.set("sendername", senderName);

    await waitForSlot();
    // A network fault or timeout throws, which the sweep records as failed.
    const response = await fetch(SEMAPHORE_URL, {
      method: "POST",
      body: form,
      signal: AbortSignal.timeout(20_000),
    });

    const raw = await response.text();
    let payload: unknown = raw;
    try {
      payload = JSON.parse(raw);
    } catch {
      // Not JSON: keep the text, which errorText reads as it is.
    }

    if (response.status === 401 || response.status === 403) {
      return { ok: false, error: "Semaphore refused the API key. Check SEMAPHORE_API_KEY." };
    }
    if (response.status === 429) {
      return { ok: false, error: "Semaphore's sending limit was reached. Send this one again in a minute." };
    }

    // Accepted: a list with one entry per recipient, carrying its message_id.
    const first = Array.isArray(payload) ? (payload[0] as Record<string, unknown> | undefined) : undefined;
    if (response.ok && first && first.message_id !== undefined && first.message_id !== null) {
      if (String(first.status).toLowerCase() === "failed") {
        return { ok: false, error: "Semaphore accepted the text, but the network rejected it. The credit is refunded." };
      }
      return { ok: true, id: String(first.message_id) };
    }

    const reason = errorText(payload);
    const error = reason ? `Semaphore: ${reason}` : `Semaphore did not accept the text (HTTP ${response.status}).`;
    // A server fault, or an answer that says nothing, leaves open whether the text was taken first.
    return response.status >= 500 || (response.ok && !reason) ? { ok: false, unsure: true, error } : { ok: false, error };
  }
}
