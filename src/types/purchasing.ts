/**
 * A purchase order is recorded once the goods have arrived (since 28 Nov
 * 2026): what was asked for, from whom, when it was requested and when it was
 * delivered. Recording the delivery puts the parts into Inventory and the
 * supplier's price book in the same step, through a receipt made for it.
 * Draft, Ordered and Partly received remain for orders made before then and
 * for low-stock drafts. Nothing here sends anything to a supplier.
 */
export type PurchaseOrderStatus = "Draft" | "Ordered" | "Partly received" | "Received" | "Cancelled";

export type PurchaseOrderStatusFilter = "All" | "Open" | PurchaseOrderStatus;

export type OrderChannel = "Phone" | "Messenger" | "In person" | "Email" | "Other";

export interface PurchaseOrderLine {
  /** Stable within the order, so receipts can point at it. */
  id: string;
  description: string;
  /** The Inventory item it restocks. Null for a new item, created on receipt. */
  sku: string | null;
  unit: string;
  /** Whole units: Inventory counts in whole units. */
  qtyOrdered: number;
  qtyReceived: number;
  /** What the supplier was expected to charge per unit, from the price book or as typed. */
  expectedCostCents: number;
}

export interface PurchaseOrderDocument {
  businessId: string;
  ref: string;
  supplierRef: string;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  notes: string;
  orderedAt?: Date;
  orderedVia?: OrderChannel;
  /** "2026-10-02", when the parts were asked for. Absent on orders made before 28 Nov 2026, which have `orderedAt`. */
  requestDate?: string | null;
  /** "2026-10-04", when the parts arrived. Absent on orders made before 28 Nov 2026, which have their receipts' dates. */
  deliveryDate?: string | null;
  /** Retired 28 Nov 2026: when the supplier said it would arrive. Kept on old orders, no longer shown. */
  expectedDate?: string | null;
  /** True when the rest was given up on after a partial delivery. */
  closedShort?: boolean;
  /** How the order was started, for the audit trail. */
  origin: "typed" | "low-stock";
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface PurchaseOrder {
  ref: string;
  supplierRef: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  lines: PurchaseOrderLine[];
  notes: string;
  /** "Oct 04, 2026" */
  orderedDay: string | null;
  orderedVia: OrderChannel | null;
  /** "2026-10-02"; on older orders, the day it was marked ordered. */
  requestDate: string | null;
  /** "Oct 02, 2026" */
  requestDay: string | null;
  /** "2026-10-04"; on older orders, the day of its latest receipt. */
  deliveryDate: string | null;
  /** "Oct 04, 2026" */
  deliveryDay: string | null;
  closedShort: boolean;
  origin: "typed" | "low-stock";
  /** Ordered quantity × expected cost, all lines. */
  expectedTotalCents: number;
  /** Lines still waiting on at least one unit. */
  openLines: number;
  receipts: { ref: string; day: string; receiptNo: string }[];
  /** "Oct 04, 2026" */
  createdDay: string;
  updatedAt: string;
}

export interface PurchaseOrderInput {
  supplierRef: string;
  notes: string;
  /** "2026-10-02", or empty. */
  requestDate: string;
  /** "2026-10-04", or empty on a draft. */
  deliveryDate: string;
  lines: Omit<PurchaseOrderLine, "qtyReceived">[];
}

/** What recording a delivery needs beyond the order itself: the numbers on the paperwork. */
export interface DeliveryInput {
  /** The shop's PO No. from the PO booklet. Required when the parts go into Inventory. */
  poNumber: string;
  /** The supplier's own invoice or delivery receipt number. */
  receiptNo: string;
  /** The person saw the warning that this receipt number was already recorded, and went ahead. */
  confirmDuplicate?: boolean;
}

/**
 * Goods received from a supplier, with or without a purchase order. Posting a
 * receipt puts each line into Inventory as a batch and updates the supplier's
 * price book; each line records its stock movement once posted, so posting
 * again after an interruption never adds stock twice.
 */
export type ReceiptStatus = "Posting" | "Posted";

export interface ReceiptLine {
  id: string;
  /** The order line this delivers against. */
  orderLineId: string | null;
  description: string;
  sku: string | null;
  unit: string;
  qty: number;
  unitCostCents: number;
  /** From the order line, to show what the supplier was expected to charge. */
  expectedCostCents: number | null;
  /** Set once the line is in stock. */
  moveRef: string | null;
  batchRef: string | null;
}

export interface ReceiptDocument {
  businessId: string;
  ref: string;
  supplierRef: string;
  purchaseOrderRef: string | null;
  /** The supplier's own invoice or delivery receipt number. */
  receiptNo: string;
  /** The shop's PO No. from the PO booklet. Absent on receipts recorded before it was asked for. */
  poNumber?: string;
  /** "2026-10-04" */
  receivedDate: string;
  lines: ReceiptLine[];
  status: ReceiptStatus;
  /** False when the business has no Inventory: the receipt then records costs only. */
  stocked: boolean;
  notes: string;
  photoRef?: string;
  createdBy: string;
  createdAt: Date;
  postedAt?: Date;
  /** Held while one request posts the receipt, so a second cannot post it at the same time. */
  lockedUntil?: Date;
}

export interface Receipt {
  ref: string;
  supplierRef: string;
  supplierName: string;
  purchaseOrderRef: string | null;
  receiptNo: string;
  /** Empty on receipts recorded before it was asked for. */
  poNumber: string;
  receivedDate: string;
  receivedDay: string;
  lines: ReceiptLine[];
  status: ReceiptStatus;
  stocked: boolean;
  notes: string;
  totalCents: number;
  /** Actual minus expected, over lines that had an expected cost. */
  varianceCents: number;
}

export interface ReceiptInput {
  supplierRef: string;
  purchaseOrderRef: string | null;
  receiptNo: string;
  /** The PO booklet number. Required when the goods go into Inventory. */
  poNumber: string;
  receivedDate: string;
  notes: string;
  lines: Omit<ReceiptLine, "moveRef" | "batchRef">[];
  /** The person saw the warning that this receipt number was already recorded, and went ahead. */
  confirmDuplicate?: boolean;
}

/** A low-stock item and where it would be ordered from, for drafting orders. */
export interface RestockSuggestion {
  sku: string;
  name: string;
  unit: string;
  onHand: number;
  target: number;
  reorder: number;
  /** Up to the target, less what is already on open orders. */
  qty: number;
  supplierRef: string | null;
  supplierName: string | null;
  description: string;
  costCents: number | null;
  /** Why it is not offered, when it is not. */
  skipped: string | null;
}
