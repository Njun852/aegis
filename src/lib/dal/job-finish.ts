import "server-only";

import { drNosProblem, parseDrNos } from "@/lib/costing";
import { formatMoney } from "@/lib/format";
import { finishProblem, saleNumber } from "@/lib/job-orders";
import { paymentTypeProblem, tidyPaymentType } from "@/lib/payment-types";
import { formatQuoteDay } from "@/lib/quotations";
import { invoices } from "./finance";
import { assertCanPayIn } from "./finance-accounts";
import { checkFee } from "./finance-fees";
import { createInvoice, jobUnit, listInvoiceNumbers } from "./finance-invoices";
import { chargeTo } from "@/lib/purchase-records";
import { STALE_CLAIM_MS, findJobOrder, logJobEvent, setJobDrNos } from "./job-orders";
import { InputError } from "./refs";
import { tenantScope } from "./tenant";
import type { FinanceActor, FinishJobInput, JobOrderDocument } from "@/types";

/**
 * Finishing a job order: the work is done, so its sale goes into Finance once,
 * as an invoice for the approved total: collected the same day, or charged and
 * left in Receivables.
 * The whole sale is recorded, never the profit: Finance works that out from
 * the cost. Most of that is there already (supplier receipts, and the stock's
 * own bills, and the parts ticked); with Costing on, `costedOn` adds any part
 * used that is not counted yet (`countedRows`).
 */
const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");

export interface FinishedJob {
  invoiceRef: string;
  number: string;
  amountCents: number;
  /** Null when it was charged. */
  accountName: string | null;
}

export async function finishJobOrder(
  ref: string,
  input: FinishJobInput,
  drConfirmed: boolean,
  actor: FinanceActor,
  costingEnabled: boolean,
): Promise<{ takenBy: { drNo: string; jobRef: string } } | { takenBy: null; finished: FinishedJob }> {
  const job = await findJobOrder(ref);
  if (!job) throw new InputError(`${ref} is no longer on file.`);
  const drNos = parseDrNos(input.drNo);
  const problem =
    finishProblem(job) ?? (drNos.length ? drNosProblem(drNos) : "Enter the DR No.") ?? (input.paid ? paymentTypeProblem(input.paid.paymentType) : null);
  if (problem) throw new InputError(problem);
  // Checked again as the sale is made; here so that nothing is written before a payment that would be refused.
  if (input.paid) await checkFee(input.paid.fee, job.approvedTotalCents, "in");
  const account = input.paid ? await assertCanPayIn(input.paid.accountRef, input.saleDate) : null;

  // Changed while finishing, it is the job order's from here on. Left as it was, nothing is written.
  const { takenBy } = await setJobDrNos(ref, drNos, drConfirmed);
  if (takenBy) return { takenBy };

  const collection = await jobOrders();
  const now = new Date();
  const claimed = await collection.updateOne(
    {
      ref,
      status: job.status,
      invoiceRef: null,
      approvedTotalCents: job.approvedTotalCents,
      $or: [{ finishClaimAt: null }, { finishClaimAt: { $lt: new Date(now.getTime() - STALE_CLAIM_MS) } }],
    },
    { $set: { status: "Completed", finishClaimAt: now, costedOn: costingEnabled ? input.saleDate : null, updatedAt: now } },
  );
  if (claimed.matchedCount === 0) throw new InputError(`${ref} was changed or finished just now. Reload and look again.`);

  const number = saleNumber(drNos, ref, await listInvoiceNumbers());
  const vehicle = [job.vehicle.makeModel, job.vehicle.plate].filter(Boolean).join(" ");
  let invoiceRef: string;
  try {
    invoiceRef = await createInvoice(
      {
        customerName: chargeTo(job.billTo) || "Walk-in customer",
        customerRef: job.billTo.customerRef,
        jobOrderRef: ref,
        number,
        invoiceDate: input.saleDate,
        dueDate: input.paid ? input.saleDate : input.dueDate,
        amountCents: job.approvedTotalCents,
        responsiblePerson: actor.name,
        remarks: [ref, vehicle].filter(Boolean).join(" · "),
        nextFollowUpDate: null,
        salesNote: input.remarks,
        drNumber: drNos.join(", "),
        poNumber: job.poNumber ?? "",
        unit: jobUnit(job),
        collectedInto: input.paid ? { ...input.paid, paidOn: input.saleDate } : null,
        confirmedDuplicates: input.confirmedDuplicates,
      },
      actor,
    );
  } catch (error) {
    // Made before it failed: the job order stays finished, and only the collection is left to enter.
    const made = await (await invoices()).findOne({ jobOrderRef: ref });
    await collection.updateOne(
      { ref },
      { $set: made ? { invoiceRef: made.ref, finishClaimAt: null } : { status: job.status, finishClaimAt: null } },
    );
    if (made) {
      console.error(`[job-finish] ${ref}: sale ${made.ref} made, collection not recorded`, error);
      throw new InputError(`The sale is in Finance as ${made.ref}. Open it there and check that its payment is recorded.`);
    }
    throw error;
  }
  await collection.updateOne({ ref }, { $set: { finishClaimAt: null } });

  const cost = job.actualCostCents;
  const how = input.paid ? `by ${tidyPaymentType(input.paid.paymentType)} into ${account?.name}` : `on A/R, due ${formatQuoteDay(input.dueDate)}`;
  await logJobEvent(
    ref,
    "finished",
    `Finished. DR No. ${drNos.join(", ")}, ${formatMoney(job.approvedTotalCents)} ${how} (${invoiceRef}). Cost ${formatMoney(cost)}, profit ${formatMoney(job.approvedTotalCents - cost)}.`,
  );
  return { takenBy: null, finished: { invoiceRef, number, amountCents: job.approvedTotalCents, accountName: account?.name ?? null } };
}
