/**
 * Stock is either healthy, running down, or gone. The three states are derived
 * from `onHand` against the item's reorder point rather than stored, so a stock
 * movement can never leave the badge disagreeing with the number beside it.
 */
export type InventoryStatus = "In stock" | "Low stock" | "Out of stock";

export type InventoryStatusFilter = "All" | InventoryStatus;

/** The movement window the toolbar's period picker offers, in display order. */
export type InventoryPeriod = "Today" | "Last 7 days" | "This month" | "Last 90 days";

/** Which way stock moved. Everything else about a move follows from this. */
export type StockMoveKind = "in" | "out";

export type StockMoveReason =
  | "Goods received"
  | "Customer return"
  | "Transfer in"
  | "Cycle count correction"
  | "Returned from job order"
  | "Picked for booking"
  | "Used on job order"
  | "Returned to supplier"
  | "Damaged / write-off"
  | "Transfer out";

/**
 * What a reason means for the books. `transaction: false` is an internal move —
 * stock changes, no money changes hands, nothing is posted.
 *
 * `side` says which price the money is: `price` is what a customer was charged
 * (revenue), `cost` is what the stock was worth to us (a purchase, a credit or
 * a write-off). Only the revenue side reaches the ledger — see
 * `src/lib/dal/inventory.ts`.
 */
export interface StockMoveReasonMeta {
  kind: StockMoveKind;
  transaction: boolean;
  side?: "price" | "cost";
  /**
   * Written only by job orders (`src/lib/dal/job-orders.ts`), which keep the
   * movement and the line it costs in step. The stock dialog cannot record it.
   */
  jobOnly?: boolean;
  /** Short tag shown against the money block, e.g. "Revenue". */
  ledger?: string;
  moneyTitle?: string;
  priceLabel?: string;
  totalLabel?: string;
  note: string;
}

export interface InventoryStatusStyle {
  tone: "positive" | "warning" | "negative";
  dot: string;
  /** The stock-level bar's fill, which reads lighter than the dot. */
  bar: string;
}

/**
 * An item as the screens receive it. `status`, `valueCents` and the display
 * stamp are derived on the server so every surface agrees on them.
 */
export interface InventoryItem {
  sku: string;
  businessId: string;
  name: string;
  category: string;
  icon: string;
  onHand: number;
  /** The level the item is stocked back up to. Drives the progress bar. */
  target: number;
  /** At or below this, the item counts as low. */
  reorder: number;
  /** "units", "rolls", "sets" — plural, shown beside the count. */
  unit: string;
  location: string;
  supplier: string;
  /**
   * Average cost of the stock on hand, weighted over its open batches. When
   * nothing is on hand it is the cost of the last batch, so the item still
   * reads at a sensible price.
   */
  unitCostCents: number;
  /** What the open batches cost, summed batch by batch: exact, not on hand × average. */
  valueCents: number;
  /** Batches with stock left. */
  openBatches: number;
  /** Where the stock on hand was bought: units left per PO No., oldest first. */
  poStock: PoStock[];
  status: InventoryStatus;
  /** "Aug 28 · 07:15" */
  updated: string;
  /** ISO 8601, so the client can re-derive without re-formatting. */
  updatedAt: string;
}

/** Units on hand from one PO. An empty `poNumber` is stock bought without one (opening stock, older batches). */
export interface PoStock {
  poNumber: string;
  remaining: number;
}

/** Stored shape. `businessId` is stamped on by `tenantScope`. */
export interface InventoryItemDocument {
  businessId: string;
  sku: string;
  name: string;
  category: string;
  icon: string;
  onHand: number;
  target: number;
  reorder: number;
  unit: string;
  location: string;
  supplier: string;
  unitCostCents: number;
  createdAt: Date;
  updatedAt: Date;
}

/** One line of an item's movement history, as the screens receive it. */
export interface StockMove {
  ref: string;
  sku: string;
  kind: StockMoveKind;
  quantity: number;
  reason: StockMoveReason;
  /** Delivery note or booking reference, as typed. May be empty. */
  documentRef: string;
  /** The shop's purchase order No., from the PO booklet. Required on goods received; empty otherwise. */
  poNumber: string;
  /** Supplier or customer. Empty on internal moves. */
  party: string;
  unitAmountCents: number;
  amountCents: number;
  /** True when this move is what brought the item into existence. */
  createdItem: boolean;
  /** For a stock out, the batches it was taken from. For a stock in, the batch it opened. */
  batches: BatchDraw[];
  /** What the units moved cost the business, from their batches. */
  costCents: number;
  occurredAt: string;
  /** "Aug 28 · 16:40" */
  when: string;
}

export interface StockMoveDocument {
  businessId: string;
  ref: string;
  sku: string;
  kind: StockMoveKind;
  quantity: number;
  reason: StockMoveReason;
  documentRef: string;
  /** Absent on movements recorded before PO numbers were asked for. */
  poNumber?: string;
  party: string;
  unitAmountCents: number;
  amountCents: number;
  createdItem: boolean;
  /** Absent on movements recorded before batches existed. */
  batches?: BatchDraw[];
  costCents?: number;
  occurredAt: Date;
  createdAt: Date;
}

/** What the stock-move form submits. The ref and the SKU are server-assigned. */
export interface StockMoveInput {
  /** An item name or SKU as typed. A stock in may name an item that is new. */
  name: string;
  kind: StockMoveKind;
  quantity: number;
  reason: StockMoveReason;
  documentRef: string;
  /** The PO booklet number. Required when the reason is goods received. */
  poNumber: string;
  party: string;
  unitAmountCents: number;
  /** For a stock out: which batches the units come from. Needed when the item has more than one on hand. */
  picks?: StockPick[];
}

/** Units to take from one batch, as a person chose. */
export interface StockPick {
  batchRef: string;
  quantity: number;
}

/** One batch with stock left, as the pickers offer it. */
export interface StockChoice {
  batchRef: string;
  /** "PO 37321 · Sanden · Oct 02, 2026" */
  label: string;
  /** Who it was bought from. Empty when not recorded. */
  supplier: string;
  left: number;
  unitCostCents: number;
}

/**
 * Where a batch came from. Every stock in opens one; "opening" is the stock
 * that was already on the shelf when batches were introduced.
 */
export type BatchSource =
  | "opening"
  | "goods-received"
  | "customer-return"
  | "transfer-in"
  | "count-correction"
  /** Units a cancelled job order gave back whose own batch was no longer on file. */
  | "job-return";

/** Units taken from, or put into, one batch by one movement. */
export interface BatchDraw {
  batchRef: string;
  quantity: number;
  unitCostCents: number;
}

/**
 * One delivery of one item: what arrived, what is left of it and what each
 * unit cost. Whoever takes stock chooses the batch (20 Dec 2026), so a job is
 * charged the cost of the units it actually took.
 */
export interface StockBatchDocument {
  businessId: string;
  ref: string;
  sku: string;
  source: BatchSource;
  receivedAt: Date;
  quantityReceived: number;
  remaining: number;
  unitCostCents: number;
  /** As recorded on the movement. Becomes a supplier record link with the Suppliers module. */
  supplier: string;
  /** Delivery note or receipt number, as typed. */
  documentRef: string;
  /** The PO No. the goods were bought on. Absent on opening stock, internal moves and older batches. */
  poNumber?: string;
  /** The movement that opened it. Null for opening stock. */
  moveRef: string | null;
  createdAt: Date;
}

export interface StockBatch {
  ref: string;
  sku: string;
  source: BatchSource;
  /** "Sep 02, 2026" */
  receivedDay: string;
  receivedAt: string;
  quantityReceived: number;
  remaining: number;
  unitCostCents: number;
  supplier: string;
  documentRef: string;
  /** Empty when the batch has none. */
  poNumber: string;
}
