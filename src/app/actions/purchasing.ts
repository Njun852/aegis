"use server";

import { revalidatePath } from "next/cache";
import { requireModule } from "@/lib/dal/businesses";
import {
  cancelOrder,
  closeOrderShort,
  createOrder,
  draftRestockOrders,
  findDuplicateReceipt,
  postReceipt,
  recordDelivery,
  updateOrder,
} from "@/lib/dal/purchasing";
import { InputError } from "@/lib/dal/refs";
import { purposeProblem } from "@/lib/costing";
import { cleanPoNumber, poNumberProblem } from "@/lib/inventory";
import { readPurpose } from "@/lib/purchase-purpose";
import { MAX_ORDER_LINES, MAX_UNITS, discountInput, netCost, readDiscount } from "@/lib/purchasing";
import { MAX_AMOUNT_CENTS, isDateKey, manilaDateKey, newLineId } from "@/lib/quotations";
import type { DeliveryInput, PurchaseOrderInput } from "@/types";

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

function refresh() {
  revalidatePath("/suppliers");
  // Receiving changes stock, costs and so quotation costing.
  revalidatePath("/inventory");
  revalidatePath("/quotations");
  revalidatePath("/costing");
  // What is bought is Finance's cost of sales.
  revalidatePath("/finance");
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function wholeUnits(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > MAX_UNITS) {
    throw new InputError(`${label}: the quantity must be a whole number of units, at least 1.`);
  }
  return value;
}

function cents(value: unknown, label: string, allowZero: boolean): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < (allowZero ? 0 : 1) || value > MAX_AMOUNT_CENTS) {
    throw new InputError(`${label}: the cost is not a valid amount${allowZero ? "" : " above zero"}.`);
  }
  return value;
}

async function guard<T>(work: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

function readOrder(raw: PurchaseOrderInput, inventory: boolean): PurchaseOrderInput {
  const supplierRef = text(raw.supplierRef, 20);
  if (!supplierRef) throw new InputError("Pick the supplier this order is with.");
  const today = manilaDateKey(new Date());
  const requestDate = text(raw.requestDate, 10);
  if (requestDate && !isDateKey(requestDate)) throw new InputError("The request date is not a date.");
  if (requestDate > today) throw new InputError("The request date cannot be in the future.");
  const deliveryDate = text(raw.deliveryDate, 10);
  if (deliveryDate && !isDateKey(deliveryDate)) throw new InputError("The delivery date is not a date.");
  if (deliveryDate > today) throw new InputError("The delivery date cannot be in the future.");
  if (requestDate && deliveryDate && deliveryDate < requestDate) {
    throw new InputError("The delivery date is before the request date.");
  }
  if (!Array.isArray(raw.lines)) throw new InputError("The order lines could not be read.");

  const lines = raw.lines
    .map((line) => {
      const purpose = readPurpose(line?.purpose);
      return {
        id: text(line?.id, 40) || newLineId(),
        description: text(line?.description, 160),
        // Only a part for the shelf names an Inventory item.
        sku: inventory && (!purpose || purpose.use === "stock") ? text(line?.sku, 40) || null : null,
        unit: text(line?.unit, 20),
        qtyOrdered: line?.qtyOrdered as number,
        expectedCostCents: line?.expectedCostCents as number,
        discount: line?.discount ?? null,
        purpose,
      };
    })
    .filter((line) => line.description || line.sku);
  if (lines.length === 0) throw new InputError("Add at least one part to the order.");
  if (lines.length > MAX_ORDER_LINES) throw new InputError(`An order holds ${MAX_ORDER_LINES} lines at most.`);
  for (const line of lines) {
    if (!line.description) throw new InputError("Every line needs a description.");
    line.qtyOrdered = wholeUnits(line.qtyOrdered, line.description);
    line.expectedCostCents = cents(line.expectedCostCents, line.description, true);
    if (line.discount) {
      // Worked out again here, so the net cost and its discount can never disagree.
      const listCents = cents(line.discount.listCents, line.description, false);
      const percent = line.discount.percent === null ? null : Number(line.discount.percent);
      const typed = discountInput({ listCents, percent, amountCents: Number(line.discount.amountCents) });
      const discount = readDiscount(listCents, typed);
      if (discount === undefined) throw new InputError(`${line.description}: the discount is not an amount or a percentage below the price.`);
      line.discount = discount;
      line.expectedCostCents = netCost(listCents, discount);
    }
  }
  return { supplierRef, notes: text(raw.notes, 600), requestDate, deliveryDate, lines };
}

/** Creates the order when `ref` is null, otherwise saves over it. */
export async function saveOrderAction(ref: string | null, raw: PurchaseOrderInput): Promise<Result<{ ref: string }>> {
  const business = await requireModule("suppliers");
  return guard(async () => {
    const input = readOrder(raw, business.modules.includes("inventory"));
    const saved = ref ? (await updateOrder(ref, input), ref) : await createOrder(input);
    refresh();
    return { ok: true, ref: saved };
  });
}

/**
 * Saves the order and records its delivery in one step: the parts go into
 * Inventory and the supplier's price book through a receipt made for it, and
 * the order ends Received. Orders are recorded once the goods have arrived,
 * so there is no separate ordering or receiving (28 Nov 2026).
 *
 * A supplier receipt number already recorded comes back as `duplicateOf` for
 * the person to confirm, as when receiving: some suppliers reuse numbers.
 */
export async function recordDeliveryAction(
  ref: string | null,
  raw: PurchaseOrderInput,
  paperwork: DeliveryInput,
): Promise<Result<{ ref: string; receiptRef: string }> | { ok: false; error: string; duplicateOf: string }> {
  const business = await requireModule("suppliers");
  const inventory = business.modules.includes("inventory");
  try {
    const input = readOrder(raw, inventory);
    if (!input.deliveryDate) throw new InputError("Enter the date the parts were delivered.");
    const unpriced = input.lines.find((line) => line.expectedCostCents <= 0);
    if (unpriced) throw new InputError(`${unpriced.description}: enter what it cost.`);
    for (const line of input.lines) {
      const problem = purposeProblem(line.purpose);
      if (problem) throw new InputError(`${line.description}: ${problem}`);
    }
    // Parts going into stock must name their PO, like a stock in typed on Inventory.
    const poNumber = cleanPoNumber(typeof paperwork?.poNumber === "string" ? paperwork.poNumber : "");
    const poProblem = poNumberProblem(poNumber);
    if (poProblem && (inventory || poNumber)) throw new InputError(poProblem);
    const receiptNo = text(paperwork?.receiptNo, 40);
    if (!paperwork?.confirmDuplicate) {
      const duplicate = await findDuplicateReceipt(input.supplierRef, receiptNo);
      if (duplicate) {
        return {
          ok: false,
          error: `Receipt No. ${receiptNo} from this supplier is already recorded as ${duplicate}.`,
          duplicateOf: duplicate,
        };
      }
    }

    const saved = ref ? (await updateOrder(ref, input), ref) : await createOrder(input);
    const receiptRef = await recordDelivery(
      saved,
      { deliveryDate: input.deliveryDate, poNumber, receiptNo, notes: input.notes },
      inventory,
    );
    refresh();
    return { ok: true, ref: saved, receiptRef };
  } catch (error) {
    if (error instanceof InputError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function cancelOrderAction(ref: string): Promise<Result> {
  await requireModule("suppliers");
  return guard(async () => {
    await cancelOrder(ref);
    refresh();
    return { ok: true };
  });
}

export async function closeOrderShortAction(ref: string): Promise<Result> {
  await requireModule("suppliers");
  return guard(async () => {
    await closeOrderShort(ref);
    refresh();
    return { ok: true };
  });
}

/** Finishes posting a receipt that was interrupted. Lines already in stock are skipped. */
export async function postReceiptAction(ref: string): Promise<Result> {
  await requireModule("suppliers");
  return guard(async () => {
    await postReceipt(ref);
    refresh();
    return { ok: true };
  });
}

export async function draftRestockOrdersAction(skus: string[]): Promise<Result<{ refs: string[] }>> {
  const business = await requireModule("suppliers");
  return guard(async () => {
    if (!business.modules.includes("inventory")) throw new InputError("Restocking needs the Inventory module.");
    if (!Array.isArray(skus) || skus.length === 0) throw new InputError("Pick at least one item to reorder.");
    const refs = await draftRestockOrders(skus.filter((sku): sku is string => typeof sku === "string").slice(0, 300));
    if (refs.length === 0) throw new InputError("None of those items can be ordered yet. Add a supplier for them first.");
    refresh();
    return { ok: true, refs };
  });
}
