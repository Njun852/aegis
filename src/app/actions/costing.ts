"use server";

import { revalidatePath } from "next/cache";
import { parseDrNos, purposeProblem } from "@/lib/costing";
import { cleanPoNumber, poNumberProblem } from "@/lib/inventory";
import { MAX_ORDER_LINES, MAX_UNITS } from "@/lib/purchasing";
import { MAX_AMOUNT_CENTS, isDateKey, manilaDateKey } from "@/lib/quotations";
import { requireModule } from "@/lib/dal/businesses";
import { assignPurchase, recordJobPurchase } from "@/lib/dal/costing";
import { saveJobLineCost, saveStockPapers, setJobDrNos } from "@/lib/dal/job-orders";
import { findDuplicateReceipt, removePurchase, savePurchaseCost, savePurchaseDetails } from "@/lib/dal/purchasing";
import { InputError } from "@/lib/dal/refs";
import { findSupplierByName } from "@/lib/dal/suppliers";
import { readPurpose } from "@/lib/purchase-purpose";
import type { JobPurchaseInput, PurchaseDetailsInput, PurchasePurpose } from "@/types";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function refresh(jobRefs: (string | null)[] = []) {
  revalidatePath("/costing");
  revalidatePath("/suppliers");
  // Finance lists the receipts still to bill; charged to something else, one can join or leave them.
  revalidatePath("/finance");
  for (const ref of jobRefs) if (ref) revalidatePath(`/quotations/jobs/${ref}`);
}

/**
 * Costing itself is only read; these are what a job order enters for it.
 * Writes the job order's DR numbers. A number already on another job order
 * comes back as `takenBy` to confirm.
 */
export async function setJobDrAction(
  ref: string,
  text: string,
  confirmed = false,
): Promise<Result<{ drNos: string[] }> | { ok: false; error: string; takenBy: string }> {
  await requireModule("quotes");
  try {
    const drNos = parseDrNos(String(text ?? "").slice(0, 200));
    const { takenBy } = await setJobDrNos(String(ref), drNos, confirmed === true);
    if (takenBy) {
      return { ok: false, error: `DR No. ${takenBy.drNo} is already on ${takenBy.jobRef}.`, takenBy: takenBy.jobRef };
    }
    refresh([ref]);
    return { ok: true, drNos };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.trim().slice(0, max) : "");

function readJobPurchase(raw: JobPurchaseInput): JobPurchaseInput {
  const supplierName = text(raw?.supplierName, 120);
  if (!supplierName) throw new InputError("Say which supplier it was bought from.");
  const date = text(raw.date, 10);
  if (!isDateKey(date)) throw new InputError("The date is not a date.");
  if (date > manilaDateKey(new Date())) throw new InputError("The date cannot be in the future.");
  const poNumber = cleanPoNumber(text(raw.poNumber, 200));
  // Cash purchases have no PO, so it may be blank here, unlike goods for the shelf.
  const poProblem = poNumber ? poNumberProblem(poNumber) : null;
  if (poProblem) throw new InputError(poProblem);
  if (!Array.isArray(raw.lines) || raw.lines.length === 0) throw new InputError("Type what at least one part cost.");
  if (raw.lines.length > MAX_ORDER_LINES) throw new InputError(`Save ${MAX_ORDER_LINES} parts at most at a time.`);

  const lines = raw.lines.map((line) => {
    const description = text(line?.description, 160);
    const jobLineId = text(line?.jobLineId, 40) || null;
    if (!description && !jobLineId) throw new InputError("Name the part that is not on the job order.");
    const qty = line?.qty;
    if (typeof qty !== "number" || !Number.isFinite(qty) || qty <= 0 || qty > MAX_UNITS || Math.abs(qty * 100 - Math.round(qty * 100)) > 1e-6) {
      throw new InputError(`${description}: the quantity is not a number above zero.`);
    }
    const listCents = line?.listCents;
    if (typeof listCents !== "number" || !Number.isInteger(listCents) || listCents < 1 || listCents > MAX_AMOUNT_CENTS) {
      throw new InputError(`${description}: the cost is not a valid amount above zero.`);
    }
    return { jobLineId, description, unit: text(line.unit, 20), qty, listCents, less: text(line.less, 12) };
  });
  return { supplierName, poNumber, receiptNo: text(raw.receiptNo, 40), date, lines };
}

/**
 * Enters what was bought for a job: the one entry a purchase for a car
 * needs. An invoice number already recorded for the supplier comes back as
 * `duplicateOf` to confirm, since one invoice often covers two cars.
 */
export async function recordJobPurchaseAction(
  jobRef: string,
  raw: JobPurchaseInput,
  confirmDuplicate = false,
): Promise<Result<{ receiptRef: string; addedSupplier: string | null }> | { ok: false; error: string; duplicateOf: string }> {
  await requireModule("quotes");
  try {
    const input = readJobPurchase(raw);
    if (confirmDuplicate !== true) {
      const supplier = await findSupplierByName(input.supplierName);
      const duplicate = supplier ? await findDuplicateReceipt(supplier.ref, input.receiptNo) : null;
      if (duplicate) {
        return {
          ok: false,
          error: `Invoice No. ${input.receiptNo} from ${supplier?.name} is already recorded as ${duplicate}.`,
          duplicateOf: duplicate,
        };
      }
    }
    const result = await recordJobPurchase(String(jobRef), input);
    refresh([String(jobRef)]);
    return { ok: true, ...result };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * Ticks a part taken from stock, with the supplier, PO and invoice it was
 * bought on. Nothing is recorded as bought again, and no supplier is added.
 */
export async function saveStockPapersAction(jobRef: string, lineId: string, raw: PurchaseDetailsInput): Promise<Result> {
  await requireModule("quotes");
  try {
    const supplierName = text(raw?.supplierName, 120);
    const poNumber = cleanPoNumber(text(raw?.poNumber, 200));
    const problem = poNumber ? poNumberProblem(poNumber) : null;
    if (problem) throw new InputError(problem);
    const supplier = supplierName ? await findSupplierByName(supplierName) : null;
    await saveStockPapers(String(jobRef), String(lineId), {
      supplierName: supplier?.name ?? supplierName,
      supplierRef: supplier?.ref ?? null,
      poNumber,
      receiptNo: text(raw?.receiptNo, 40),
    });
    refresh([String(jobRef)]);
    return { ok: true };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

function readCost(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_AMOUNT_CENTS) {
    throw new InputError("Write the cost as an amount above zero, like 1,250.00.");
  }
  return value;
}

/** Saves what a part with no invoice cost, typed on the job order. Null goes back to the quoted cost. */
export async function saveJobLineCostAction(jobRef: string, lineId: string, listCents: number | null, less: string): Promise<Result> {
  await requireModule("quotes");
  try {
    await saveJobLineCost(String(jobRef), String(lineId), listCents === null ? null : readCost(listCents), text(less, 12));
    refresh([String(jobRef)]);
    return { ok: true };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Corrects what a part on a supplier's invoice cost, from the job order. */
export async function savePurchaseCostAction(receiptRef: string, lineId: string, listCents: number | null, less: string): Promise<Result> {
  await requireModule("quotes");
  try {
    const jobRef = await savePurchaseCost(String(receiptRef), String(lineId), readCost(listCents), text(less, 12));
    refresh([jobRef]);
    return { ok: true };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

/**
 * Changes who a job's part was bought from and on what PO and invoice, as it
 * is ticked again, and ticks it. A repeated invoice number comes back as
 * `duplicateOf` to confirm.
 */
export async function savePurchaseDetailsAction(
  receiptRef: string,
  lineId: string,
  raw: PurchaseDetailsInput,
  confirmDuplicate = false,
): Promise<Result<{ addedSupplier: string | null }> | { ok: false; error: string; duplicateOf: string }> {
  await requireModule("quotes");
  try {
    const supplierName = text(raw?.supplierName, 120);
    if (!supplierName) throw new InputError("Say which supplier it was bought from.");
    const input = { supplierName, poNumber: cleanPoNumber(text(raw.poNumber, 200)), receiptNo: text(raw.receiptNo, 40) };
    const { jobRef, duplicateOf, addedSupplier } = await savePurchaseDetails(String(receiptRef), String(lineId), input, confirmDuplicate === true);
    if (duplicateOf) {
      return {
        ok: false,
        error: `Invoice No. ${input.receiptNo} from ${supplierName} is already recorded as ${duplicateOf}.`,
        duplicateOf,
      };
    }
    refresh([jobRef]);
    return { ok: true, addedSupplier };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Takes back an entry made by mistake, so it can be entered again. */
export async function removePurchaseAction(receiptRef: string, lineId: string): Promise<Result> {
  await requireModule("quotes");
  try {
    const jobRef = await removePurchase(String(receiptRef), String(lineId));
    refresh([jobRef]);
    return { ok: true };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

/** Says again what a recorded purchase was for, from the job order it is on. */
export async function assignPurchaseAction(receiptRef: string, lineId: string, raw: PurchasePurpose): Promise<Result> {
  await requireModule("quotes");
  try {
    const purpose = readPurpose(raw);
    const problem = purposeProblem(purpose);
    if (!purpose || problem) throw new InputError(`Not saved: ${problem}`);
    await assignPurchase(String(receiptRef), String(lineId), purpose);
    refresh([purpose.jobOrderRef]);
    return { ok: true };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}
