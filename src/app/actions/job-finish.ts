"use server";

import { revalidatePath } from "next/cache";
import { keepsCosting } from "@/lib/businesses";
import { requireModule } from "@/lib/dal/businesses";
import { DuplicateError, financeActor } from "@/lib/dal/finance";
import { finishJobOrder, type FinishedJob } from "@/lib/dal/job-finish";
import { findJobOrder } from "@/lib/dal/job-orders";
import { recordJobService } from "@/lib/dal/job-service";
import { notifyOwner } from "@/lib/dal/owner-alerts";
import { InputError } from "@/lib/dal/refs";
import { jobText } from "@/lib/owner-alerts";
import { PAYMENT_TYPE_MAX_LENGTH } from "@/lib/payment-types";
import { readFee } from "@/lib/read-fee";
import { isDateKey } from "@/lib/quotations";
import type { DuplicateMatch, FinishJobInput } from "@/types";

type FinishResult =
  | ({ ok: true; serviceNote: string | null } & FinishedJob)
  | { ok: false; error: string; duplicates?: DuplicateMatch[]; takenBy?: string };

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

/**
 * Finishes a job order and puts its sale in Finance, so it needs both. A DR
 * No. already on another job order comes back as `takenBy` to confirm, and a
 * sale that looks like one on record as `duplicates`.
 */
export async function finishJobOrderAction(rawRef: string, raw: FinishJobInput, drConfirmed = false): Promise<FinishResult> {
  const business = await requireModule("quotes");
  await requireModule("finance");
  const ref = text(rawRef, 20);
  try {
    const saleDate = text(raw?.saleDate, 10);
    if (!isDateKey(saleDate)) throw new InputError("Choose the day of the sale.");
    const result = await finishJobOrder(
      ref,
      {
        drNo: text(raw.drNo, 200),
        saleDate,
        // Anything but an explicit null is a payment, so a malformed one is refused rather than charged.
        paid:
          raw.paid === null
            ? null
            : {
                accountRef: text(raw.paid?.accountRef, 20),
                fee: readFee(raw.paid?.fee),
                paymentType: text(raw.paid?.paymentType, PAYMENT_TYPE_MAX_LENGTH),
              },
        dueDate: text(raw.dueDate, 10),
        remarks: text(raw.remarks, 80),
        confirmedDuplicates: Array.isArray(raw.confirmedDuplicates)
          ? raw.confirmedDuplicates.slice(0, 20).map((entry) => text(entry, 20)).filter(Boolean)
          : [],
      },
      drConfirmed === true,
      await financeActor(),
      keepsCosting(business),
    );
    if (result.takenBy) {
      const { drNo, jobRef } = result.takenBy;
      return { ok: false, error: `DR No. ${drNo} is already on ${jobRef}.`, takenBy: jobRef };
    }
    // The car's history, and so its next Text Blast reminder, start again from this job.
    const serviceNote = business.modules.includes("crm")
      ? await recordJobService(ref, saleDate, { businessId: business.id, reminders: business.modules.includes("sms") })
      : null;
    if (serviceNote) {
      revalidatePath("/crm");
      revalidatePath("/text-blast");
    }
    const job = await findJobOrder(ref);
    await notifyOwner(
      "jobs",
      `job:${ref}:Completed`,
      jobText(business.name, ref, "Completed", job ? job.billTo.name || job.billTo.company : ""),
    );
    return { ok: true, ...result.finished, serviceNote };
  } catch (error) {
    if (error instanceof DuplicateError) return { ok: false, error: error.message, duplicates: error.matches };
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  } finally {
    // Also after a refusal: the DR No. may have been written, or the sale made.
    revalidatePath("/quotations");
    revalidatePath(`/quotations/jobs/${ref}`);
    revalidatePath("/costing");
    revalidatePath("/finance");
    revalidatePath("/dashboard");
  }
}
