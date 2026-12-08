import "server-only";

import { decryptSecret, encryptSecret } from "@/lib/auth/secrets";
import {
  checkSemaphoreAccount,
  getSmsProvider,
  semaphoreProvider,
  type SemaphoreAccountCheck,
  type SmsProvider,
} from "@/lib/sms/provider";
import { businessesCollection } from "./db";
import { InputError } from "./refs";
import type { SmsSenderStatus } from "@/types";

/**
 * Each business's own SMS account (8 Dec 2026). Texts a business sends go out
 * through its own Semaphore account and sender name, so its credit pays for
 * them and customers see its name. A business without one falls back to the
 * server-wide account in the environment, which is how every business sent
 * before this existed.
 *
 * Like the mailbox password, the key is encrypted before it is stored and is
 * decrypted only here, at the moment a text is sent or the key is tested.
 * Nothing this file returns to a screen can carry it.
 */

/** Semaphore sender names: up to 11 letters, digits or spaces. */
const SENDER_NAME = /^[A-Za-z0-9 ]{1,11}$/;

/**
 * Who a business's texts go out through, or null when nothing can send.
 * A business key that cannot be decrypted gives null rather than the server's
 * account: its texts must not go out under another name without anyone saying so.
 */
export async function smsProviderFor(businessId: string): Promise<SmsProvider | null> {
  const businesses = await businessesCollection();
  const business = await businesses.findOne({ businessId }, { projection: { smsSender: 1 } });
  const own = business?.smsSender;
  if (!own) return getSmsProvider();
  const apiKey = decryptSecret(own.apiKeyCipher);
  return apiKey ? semaphoreProvider(apiKey, own.senderName) : null;
}

/** "semaphore (AUTOBLITZ)", for the Text Blast screen. Null when nothing can send. */
export async function smsProviderLabelFor(businessId: string): Promise<string | null> {
  const status = await readSmsSenderStatus(businessId);
  if (status.source === "none" || status.unreadable) return null;
  return status.senderName ? `${status.provider} as ${status.senderName}` : status.provider;
}

export async function readSmsSenderStatus(businessId: string): Promise<SmsSenderStatus> {
  const businesses = await businessesCollection();
  const business = await businesses.findOne({ businessId }, { projection: { smsSender: 1 } });
  const own = business?.smsSender;
  if (own) {
    return {
      source: "business",
      provider: own.provider,
      keyHint: own.keyHint,
      senderName: own.senderName,
      updatedAt: own.updatedAt.toISOString(),
      unreadable: decryptSecret(own.apiKeyCipher) === null,
    };
  }
  const server = getSmsProvider();
  return {
    source: server ? "server" : "none",
    provider: server?.name ?? null,
    keyHint: null,
    senderName: server ? process.env.SEMAPHORE_SENDER_NAME?.trim() || null : null,
    updatedAt: null,
    unreadable: false,
  };
}

/**
 * Stores the business's account. With no new key, the stored one is kept and
 * only the sender name changes. The key is tested against Semaphore first, so
 * a mistyped one is refused rather than discovered when the first text fails.
 */
export async function saveSmsSender(
  businessId: string,
  input: { apiKey: string; senderName: string },
): Promise<SemaphoreAccountCheck & { ok: true }> {
  const apiKey = input.apiKey.replace(/\s+/g, "");
  const senderName = input.senderName.trim();
  if (senderName && !SENDER_NAME.test(senderName)) {
    throw new InputError("A sender name is up to 11 letters, digits or spaces, exactly as Semaphore approved it.");
  }

  const businesses = await businessesCollection();
  const business = await businesses.findOne({ businessId }, { projection: { smsSender: 1 } });
  const stored = business?.smsSender ? decryptSecret(business.smsSender.apiKeyCipher) : null;
  const key = apiKey || stored;
  if (!key) throw new InputError("Paste the API key from Semaphore's Account Settings page.");
  if (apiKey && !/^[A-Za-z0-9]{20,64}$/.test(apiKey)) {
    throw new InputError("That does not look like a Semaphore API key. Copy it from Account Settings → Your API Key.");
  }

  const check = await checkSemaphoreAccount(key);
  if (!check.ok) throw new InputError(check.error);
  if (senderName && check.senderNames.length > 0 && !check.senderNames.some((name) => name.toLowerCase() === senderName.toLowerCase())) {
    throw new InputError(
      `"${senderName}" is not an approved sender name on this Semaphore account. Approved: ${check.senderNames.join(", ")}.`,
    );
  }

  await businesses.updateOne(
    { businessId },
    {
      $set: {
        smsSender: {
          provider: "semaphore",
          apiKeyCipher: encryptSecret(key),
          keyHint: key.slice(-4),
          senderName: senderName || null,
          updatedAt: new Date(),
        },
      },
    },
  );
  return check;
}

/** Reads the stored account again: credit, and that the key still works. */
export async function testSmsSender(businessId: string): Promise<SemaphoreAccountCheck> {
  const businesses = await businessesCollection();
  const business = await businesses.findOne({ businessId }, { projection: { smsSender: 1 } });
  if (!business?.smsSender) return { ok: false, error: "This business has no SMS account of its own yet." };
  const key = decryptSecret(business.smsSender.apiKeyCipher);
  if (!key) return { ok: false, error: "The stored key cannot be read on this server. Paste it again." };
  return checkSemaphoreAccount(key);
}

export async function clearSmsSender(businessId: string): Promise<void> {
  const businesses = await businessesCollection();
  await businesses.updateOne({ businessId }, { $unset: { smsSender: "" } });
}
