"use server";

import { revalidatePath } from "next/cache";
import { canStoreSecrets } from "@/lib/auth/secrets";
import { getBusinessForUser } from "@/lib/dal/businesses";
import { InputError } from "@/lib/dal/refs";
import { requireAdmin } from "@/lib/dal/session";
import { clearSmsSender, readSmsSenderStatus, saveSmsSender, testSmsSender } from "@/lib/dal/sms-sender";
import type { SmsSenderStatus } from "@/types";

/**
 * Connecting a business's own SMS account. Administrator-only, and each entry
 * point re-checks the business is one this account may administer, like the
 * mailbox. The API key travels one way: in, encrypted, stored. Nothing here
 * returns it, and `SmsSenderStatus` has no field that could carry it.
 */

export interface SmsSenderActionState {
  error: string | null;
  status: SmsSenderStatus | null;
  /** What Semaphore said about the account, for the toast. */
  note?: string;
}

function refresh(businessId: string) {
  revalidatePath(`/admin/businesses/${businessId}`);
  revalidatePath("/text-blast");
}

function describeAccount(check: { accountName: string; creditBalance: number | null; senderNames: string[] }): string {
  const credit = check.creditBalance === null ? "" : `, ${check.creditBalance.toLocaleString("en-US")} credits`;
  const names = check.senderNames.length ? ` Approved sender names: ${check.senderNames.join(", ")}.` : "";
  return `Semaphore account ${check.accountName || "found"}${credit}.${names}`;
}

export async function saveSmsSenderAction(
  businessId: string,
  apiKey: string,
  senderName: string,
): Promise<SmsSenderActionState> {
  await requireAdmin();
  if (!(await getBusinessForUser(businessId))) return { error: "That business could not be found.", status: null };
  if (!canStoreSecrets()) {
    return {
      error: "This server has no MAIL_CREDENTIAL_KEY set, so an API key cannot be stored securely. Generate one with: openssl rand -hex 32",
      status: null,
    };
  }
  try {
    const check = await saveSmsSender(businessId, { apiKey: String(apiKey ?? ""), senderName: String(senderName ?? "") });
    refresh(businessId);
    return { error: null, status: await readSmsSenderStatus(businessId), note: describeAccount(check) };
  } catch (error) {
    if (error instanceof InputError) return { error: error.message, status: null };
    throw error;
  }
}

export async function testSmsSenderAction(businessId: string): Promise<SmsSenderActionState> {
  await requireAdmin();
  if (!(await getBusinessForUser(businessId))) return { error: "That business could not be found.", status: null };
  const check = await testSmsSender(businessId);
  return check.ok
    ? { error: null, status: await readSmsSenderStatus(businessId), note: describeAccount(check) }
    : { error: check.error, status: await readSmsSenderStatus(businessId) };
}

export async function disconnectSmsSenderAction(businessId: string): Promise<SmsSenderActionState> {
  await requireAdmin();
  if (!(await getBusinessForUser(businessId))) return { error: "That business could not be found.", status: null };
  await clearSmsSender(businessId);
  refresh(businessId);
  return { error: null, status: await readSmsSenderStatus(businessId) };
}
