import "server-only";
import { listEventsFor } from "@/lib/dal/finance";
import { listAttachmentsFor } from "@/lib/dal/finance-attachments";
import type { RecordTrail } from "@/types";

/**
 * The history and attachments of an open bill or invoice, its payments'
 * included: a bill payment is logged under its own ref, and a deposit slip
 * may be attached to the payment rather than the record it settles.
 */
export async function loadTrail(record: { ref: string; payments: { ref: string }[] } | null): Promise<RecordTrail> {
  if (!record) return { history: [], attachments: [] };
  const refs = [record.ref, ...record.payments.map((payment) => payment.ref)];
  const [history, attachments] = await Promise.all([listEventsFor(refs), listAttachmentsFor(refs)]);
  return { history, attachments };
}
