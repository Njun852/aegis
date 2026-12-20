import type { MoneyAccount, PaymentFeeInput } from "./finance";
import type { StockMoveKind } from "./inventory";
import type { LineDiscount, PurchaseUse } from "./purchasing";
import type { JobPurchase, QuoteSection } from "./quotations";

/** A job order as a purchase is matched to it: who, which car, and the lines charged. */
export interface JobChoice {
  ref: string;
  drNos: string[];
  customer: string;
  plate: string;
  makeModel: string;
  lines: { id: string; section: QuoteSection; description: string; qty: number; unit: string }[];
}

/** Where a record's cost comes from. */
export type CostSourceKind =
  /** A supplier's invoice, entered on the job order or a purchase order. */
  | "invoice"
  /** Taken from the shelf: what its batches cost. */
  | "stock"
  /** Typed on the job order, with no invoice entered. */
  | "typed"
  /** Bought on the PO written on the quotation, at the quotation's cost. */
  | "quotation"
  /** Ticked on a job order with no supplier entered: in hand, at the quotation's cost. */
  | "checked"
  /** Used on a finished job order with no supplier entered, at the cost written as it was ticked, else the quotation's. */
  | "used"
  /** Not bought yet: the cost on the quotation. */
  | "quoted"
  /** Not bought yet, and quoted without a cost. */
  | "none"
  /** A cost of sales entered in Finance as an expense, such as work sent out. Only on Finance's sheet. */
  | "expense";

/** One part: a row of the Records tab, with the columns of the old costing sheet. */
export interface CostingRecord {
  /** Unique on the screen. */
  key: string;
  /** Empty for a part with no purchase of its own: from stock, or not bought yet. */
  receiptRef: string;
  source: CostSourceKind;
  /** "2026-11-30" */
  date: string;
  /** "Nov 30, 2026" */
  day: string;
  poNumber: string;
  supplierRef: string;
  supplierName: string;
  /** The supplier's own invoice number. */
  receiptNo: string;
  description: string;
  qty: number;
  unit: string;
  /** What each cost, after any discount. Null while no cost is known. */
  unitCostCents: number | null;
  discount: LineDiscount | null;
  totalCents: number | null;
  use: PurchaseUse;
  jobOrderRef: string | null;
  /** The job order line it was charged as. Null while it is not on the DR. */
  jobLineId: string | null;
  /** The job order it was bought for was cancelled afterwards. */
  jobCancelled: boolean;
  plate: string;
  makeModel: string;
  chargeTo: string;
  drNos: string[];
  /** It went into Inventory, so in Finance it is no cost yet: each unit counts as it is used on a job order. */
  onShelf?: boolean;
}

/** Where a part stands between what was bought and what the DR charges. */
export type CostingStatus =
  /** As many bought or taken from stock as were charged. */
  | "matched"
  /** A different quantity bought than charged. */
  | "quantity"
  /** Charged, with no purchase or stock behind it. */
  | "no-purchase"
  /** Bought for the job, charged on no line. */
  | "not-on-dr";

export interface JobCostingRow {
  key: string;
  /** Null for a part bought but charged on no line. */
  lineId: string | null;
  description: string;
  unit: string;
  chargedQty: number | null;
  chargedCents: number | null;
  suppliedQty: number;
  cost: { cents: number; source: "stock" | "bought" | "quoted" } | null;
  purchases: JobPurchase[];
  /** Still to be filled in: charged and neither bought nor taken from stock. */
  outstandingQty: number;
  /** Each, before any discount, as typed on the job order. Offered as the cost when its invoice is entered. */
  typedListCents: number | null;
  typedDiscount: LineDiscount | null;
  /** Each, as quoted: what its purchase is entered at when no cost was typed. */
  quotedUnitCents: number | null;
  /** The supplier's discount already taken off that. */
  quotedDiscount: LineDiscount | null;
  /** Who it is bought from, as typed on the checklist or the quotation. */
  typedSupplier: string;
  /** The PO No. written on the quotation's line: the part is bought, at the quotation's cost. */
  po: string;
  /** The shelf stock it took, with the papers it was bought on. Null when none. */
  stock: { qty: number; cents: number; poNumber: string; supplier: string; receiptNo: string } | null;
  status: CostingStatus;
  /** Its cost is known and no purchase is entered, so it counts once it is ticked or the job order is finished. */
  uncounted: boolean;
  /** The day it was ticked on the job order. Null while it is not, and on parts ticked before that day was kept. */
  checkedOn: string | null;
  /** The day such a part counts on, and what made it count. Null while it does not. */
  counted: { on: string; by: "checked" | "used" } | null;
}

/** One job order's parts: what was bought against what the DR charges. */
export interface JobCosting {
  jobOrderRef: string;
  cancelled: boolean;
  drNos: string[];
  customer: string;
  plate: string;
  makeModel: string;
  /** When the job order was made: "2026-11-30", "Nov 30, 2026". */
  madeOn: string;
  day: string;
  /** The day of its sale, once finished with Costing on. Null before that, and when the sale was voided. */
  finishedOn: string | null;
  rows: JobCostingRow[];
  costCents: number;
  chargedCents: number;
  /** Charged less cost, before any discount. Null while a part has no cost at all. */
  profitCents: number | null;
  /** Some of the cost is still the quoted cost, so the profit is an estimate. */
  estimated: boolean;
  /** Given on the whole job, so it is shown beside the parts rather than taken off them. */
  discountCents: number;
}

/** A part being filled in on a job: one line of its supplier's invoice. */
export interface JobPurchaseLineInput {
  /** The job order line it is. Null for a part the job order does not list. */
  jobLineId: string | null;
  /** For a part the job order does not list; otherwise the job order's own wording is used. */
  description: string;
  unit: string;
  qty: number;
  /** Each, before any discount. */
  listCents: number;
  /** Off each: "22.32" or "5%". */
  less: string;
}

/** Who a part was bought from and the papers it was bought on, as changed when it is ticked again. */
export type PurchaseDetailsInput = Pick<JobPurchaseInput, "supplierName" | "poNumber" | "receiptNo">;

/** How a finished job order was paid or charged, entered as it is finished. */
export interface FinishJobInput {
  /** The job order's, as it may be changed while finishing; it is saved on the job order. */
  drNo: string;
  /** The day of the sale: "2026-12-01". */
  saleDate: string;
  /** Paid in full that day, or null when it is charged and owed until `dueDate`. */
  paid: { accountRef: string; fee: PaymentFeeInput | null; paymentType: string } | null;
  dueDate: string;
  /** For the daily sales sheet. */
  remarks: string;
  /** Possible duplicate sales the person saved past. */
  confirmedDuplicates: string[];
}

/** An account a finished job can be paid into: only what the form needs of it. */
export type JobPayAccount = Pick<MoneyAccount, "ref" | "type" | "name" | "institution">;

/** What was bought for one job from one supplier, on one invoice. */
export interface JobPurchaseInput {
  supplierName: string;
  poNumber: string;
  receiptNo: string;
  /** "2026-11-30" */
  date: string;
  lines: JobPurchaseLineInput[];
}

/** One movement in or out of stock, as the shop's Inventory sheet lists it. */
export interface StockSheetRow {
  /** The movement's own number. */
  ref: string;
  kind: StockMoveKind;
  /** "2026-11-30", the Manila day it was recorded. */
  date: string;
  part: string;
  qty: number;
  unit: string;
  /** The car's plate; who it was billed to when no car is on record. Empty when neither is. */
  chargeTo: string;
  /** The technician assigned to its job order. Empty when there is none: who took a part is not recorded. */
  inCharge: string;
  /** The job order, booking or delivery it was recorded against. */
  documentRef: string;
}

/** The shop's Inventory form over a range of days. */
export interface InventorySheet {
  from: string;
  to: string;
  stock: StockSheetRow[];
}

/** Everything the Costing screen shows for one month. */
export interface CostingData {
  /** "2026-11" */
  month: string;
  /** Months with a purchase or a job order, newest first, and always this one. */
  months: string[];
  records: CostingRecord[];
  jobs: JobCosting[];
}
