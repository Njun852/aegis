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

/**
 * What a bought part is for: the shelf, one customer's car, or the shop
 * itself (tools, cleaners, the shop motorcycle).
 */
export type PurchaseUse = "stock" | "job" | "shop";

/**
 * Who a bought part is for (30 Nov 2026, Costing). A part for a job never
 * goes on the shelf: it costs its job order directly. Parts for a job are
 * entered on the job in Costing; a purchase order is for stock or the shop.
 */
export interface PurchasePurpose {
  use: PurchaseUse;
  /** The job order it was bought for. Null for stock and for the shop. */
  jobOrderRef: string | null;
  /** The job order line (the DR's line) it was charged as. Null while it is not on the DR. */
  jobLineId: string | null;
}

/**
 * A supplier's discount on a line, per unit: "415.35 less 22.32 per litre",
 * "less 5%". The line's cost is always what is left after it.
 */
export interface LineDiscount {
  listCents: number;
  /** As given, when it was a percentage. Null when it was an amount. */
  percent: number | null;
  /** Off each unit. */
  amountCents: number;
}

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
  /** Absent on orders made before Costing, which were all for stock. Null while a draft has not said. */
  purpose?: PurchasePurpose | null;
  /** Absent or null when the supplier gave none. The expected cost is already net of it. */
  discount?: LineDiscount | null;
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
  /** Set once the line is posted: its movement into stock, or "cost-only" for one that never goes on the shelf. */
  moveRef: string | null;
  batchRef: string | null;
  /** Absent on receipts made before Costing, which were all for stock. */
  purpose?: PurchasePurpose | null;
  /** Absent or null when the supplier gave none. The unit cost is already net of it. */
  discount?: LineDiscount | null;
  /** Only on lines imported from the old COSTING RECORDS sheet, which have no job order. */
  sheet?: ReceiptLineSheet | null;
}

/**
 * What the old COSTING RECORDS sheet said about a line (imported 8 Dec 2026).
 * Costing shows it where a job order would give the car, customer and DR.
 */
export interface ReceiptLineSheet {
  /** The VEHICLE column as written, "HILUX / LAL-2615". */
  vehicle: string;
  chargeTo: string;
  drNos: string[];
  /** AUGUST2024's JO# column. */
  jobOrderNo?: string;
  /** The workbook, sheet and row it came from. */
  from: string;
  /** What the import had to assume: a missing date, quantity or price. */
  note?: string;
}

/**
 * Why a posted receipt needs no bill: it was paid when bought, it is billed on
 * another record, or it was settled before Payables was kept here. Set from
 * Finance; Payables then stops asking for a bill for it.
 */
export interface ReceiptNoBill {
  reason: string;
  by: string;
  at: Date;
  /** Set when marked in bulk, so that batch can be undone. */
  batch?: string;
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
  noBill?: ReceiptNoBill;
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
  /** Why it needs no bill, when someone has said so. */
  noBill: { reason: string; by: string; at: string } | null;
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
