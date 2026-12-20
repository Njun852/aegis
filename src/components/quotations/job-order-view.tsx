"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition, type ReactNode } from "react";
import {
  cancelJobOrderAction,
  returnJobStockAction,
  saveJobLineChecklistAction,
  takeJobStockAction,
} from "@/app/actions/quotations";
import { AssignModal, targetOfPurchase, type AssignTarget } from "@/components/costing/assign-modal";
import { CheckModal } from "@/components/costing/check-modal";
import { DrField } from "@/components/costing/dr-field";
import { useToast } from "@/components/layout/toast-provider";
import { Badge, Button, Icon } from "@/components/ui";
import { CELL, NUMBER_CELL, Notice } from "@/components/forms/form-kit";
import { MatchList, matchKeys, type MatchOption } from "@/components/forms/match-list";
import { finishProblem, jobOrderLabel, saleRecorded, uncheckedParts } from "@/lib/job-orders";
import { formatPeso } from "@/lib/quotations";
import { JobBills } from "./job-bills";
import { jobStatusTone } from "./job-orders-panel";
import { ScanBeside, ScanPane, SideBySideToggle, useSideBySide } from "./scan-beside";
import { purchasesCost } from "@/lib/job-orders";
import type {
  BookingStatus,
  FeeRule,
  JobBill,
  JobChoice,
  JobCosting,
  JobOrder,
  JobOrderEvent,
  JobOrderLineView,
  JobPayAccount,
  JobPurchase,
  QuotePhotoView,
  StockChoice,
  StockPick,
} from "@/types";

// Opened on demand: loaded the first time, not with the page.
const FinishModal = dynamic(() => import("./finish-modal").then((mod) => mod.FinishModal));
const TakeStockModal = dynamic(() => import("./take-stock-modal").then((mod) => mod.TakeStockModal));

const CARD = {
  background: "var(--surface-card)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-card)",
} as const;

export function JobOrderView({
  jobOrder,
  booking,
  inventoryEnabled,
  stockChoices,
  photo,
  events,
  suppliers,
  costing,
  costingLink,
  jobChoices,
  bills,
  finishing,
  todayKey,
}: {
  jobOrder: JobOrder;
  /** The linked booking and its status. Null with no booking or with Bookings off. */
  booking: { ref: string; status: BookingStatus } | null;
  /** The business keeps Inventory, so linked parts can be taken from stock. */
  inventoryEnabled: boolean;
  /** The batches on hand of the parts waiting for stock, by SKU. */
  stockChoices: Record<string, StockChoice[]>;
  /** The scanned paper job order (or photo) the work was read from. */
  photo: QuotePhotoView | null;
  /** The job order's history, newest first. */
  events: JobOrderEvent[];
  /** Active suppliers from Suppliers, suggested where each part was bought. Empty with Suppliers off. */
  suppliers: SupplierOption[];
  /** Its costing, for entering what was bought as each part is ticked. Null with Costing off: the checklist then takes a supplier and cost. */
  costing: JobCosting | null;
  /** The person may open Costing itself. */
  costingLink: boolean;
  /** Other job orders, for moving a purchase entered on the wrong one. */
  jobChoices: JobChoice[];
  /** The supplier invoices its parts were bought on, with their bills. Empty when the person has no Finance. */
  bills: JobBill[];
  /** Where a finished job can be paid. Null when it is finished or cancelled, or the person has no Finance. */
  finishing: { accounts: JobPayAccount[]; feeRules: FeeRule[] } | null;
  /** Today in Manila. */
  todayKey: string;
}) {
  const router = useRouter();
  const toast = useToast();
  // The part being ticked, while its supplier, PO and invoice are asked for.
  const [checkingId, setCheckingId] = useState<string | null>(null);
  const [target, setTarget] = useState<AssignTarget | null>(null);
  const costingEnabled = costing !== null;
  // Ticking one of these asks for its supplier, PO and invoice first, or shows what was entered to be changed. A part from stock is asked for too.
  const toAsk = costing?.rows.filter((row) => row.lineId && (row.outstandingQty > 0 || row.purchases.length > 0 || row.stock)) ?? [];
  const checking = toAsk.find((row) => row.lineId === checkingId);
  const unchecked = uncheckedParts(jobOrder.lines).length;
  const editPurchase = costingEnabled && jobOrder.status !== "Cancelled" ? (purchase: JobPurchase) => setTarget(targetOfPurchase(purchase)) : null;
  const [pending, startTransition] = useTransition();
  const [sideBySide, setSideBySide] = useSideBySide();
  const cancelled = jobOrder.status === "Cancelled";
  const finished = saleRecorded(jobOrder);
  const [finishOpen, setFinishOpen] = useState(false);
  const notReady = finishProblem(jobOrder);
  const holding = jobOrder.lines.filter((line) => line.stockState === "taken").length;

  const cancel = () => {
    const giveBack =
      holding === 1
        ? " The part taken from stock goes back to Inventory."
        : holding > 1
          ? ` The ${holding} parts taken from stock go back to Inventory.`
          : "";
    if (!window.confirm(`Cancel ${jobOrder.ref}? This cannot be undone.${giveBack}`)) return;
    startTransition(async () => {
      const result = await cancelJobOrderAction(jobOrder.ref);
      if (!result.ok) {
        toast({ tone: "error", title: "Not cancelled", description: result.error, key: "job-status" });
        return;
      }
      toast({
        tone: "success",
        title: `${jobOrder.ref} cancelled`,
        description: [result.stockNote, result.bookingNote].filter(Boolean).join(" ") || undefined,
        key: "job-status",
      });
      router.refresh();
    });
  };

  const [choosing, setChoosing] = useState(false);
  const waiting = jobOrder.lines.filter((line) => line.stockState === "waiting");
  // Stock from several deliveries, or the one chosen when quoted is used up: a person says which to use.
  const toChoose = waiting.some((line) => {
    const choices = (line.sku && stockChoices[line.sku]) || [];
    return choices.length > 1 || (choices.length === 1 && line.batchRef !== null && line.batchRef !== choices[0].batchRef);
  });

  const takeStock = (picks: Record<string, StockPick[]> = {}) => {
    startTransition(async () => {
      const result = await takeJobStockAction(jobOrder.ref, picks);
      if (!result.ok) {
        toast({ tone: "error", title: "No stock taken", description: result.error, key: "job-stock" });
        return;
      }
      toast({
        tone: result.taken ? "success" : "error",
        title: result.taken ? `Parts taken from Inventory` : "No stock taken",
        description: result.stockNote ?? "Nothing was waiting for stock.",
        key: "job-stock",
      });
      setChoosing(false);
      router.refresh();
    });
  };

  const giveBackStock = () => {
    startTransition(async () => {
      const result = await returnJobStockAction(jobOrder.ref);
      if (!result.ok) {
        toast({ tone: "error", title: "Nothing put back", description: result.error, key: "job-stock" });
        return;
      }
      toast({
        tone: result.failed.length ? "error" : "success",
        title: `${result.returned} ${result.returned === 1 ? "part" : "parts"} put back in Inventory`,
        description: result.failed.length ? `Not put back: ${result.failed.join(" ")}` : undefined,
        key: "job-stock",
      });
      router.refresh();
    });
  };

  const hasActual =
    jobOrder.stockLines > 0 ||
    jobOrder.costedLines > 0 ||
    jobOrder.unmatchedPurchases.length > 0 ||
    jobOrder.lines.some((line) => line.boughtCostCents !== null || line.purchases.length > 0);
  const subtotal = jobOrder.lines.reduce((sum, line) => sum + Math.round(line.qty * line.unitPriceCents), 0);
  const vehicle = [jobOrder.vehicle.plate, jobOrder.vehicle.makeModel].filter(Boolean).join(" · ");

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <Link
          href="/quotations?tab=jobs"
          className="inline-flex items-center gap-1.5"
          style={{ fontSize: "12.5px", color: "var(--text-secondary)", textDecoration: "none" }}
        >
          <Icon name="arrow-left" size={14} />
          Job orders
        </Link>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
          {jobOrder.ref}
        </h2>
        <Badge tone={jobStatusTone(jobOrder.status)}>{jobOrderLabel(jobOrder.status)}</Badge>
        {photo && <SideBySideToggle on={sideBySide} onChange={setSideBySide} />}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {!cancelled && !finished && (
            <Link
              href={`/quotations/${encodeURIComponent(jobOrder.quotationRef)}`}
              className="inline-flex items-center gap-1.5"
              style={{ fontSize: "12.5px", color: "var(--accent-primary)", textDecoration: "none", fontWeight: 600, marginRight: 4 }}
            >
              <Icon name="pen-line" size={14} />
              Change on {jobOrder.quotationRef}
            </Link>
          )}
          {costingLink && (
            <Button variant="ghost" icon="gauge" onClick={() => router.push(`/costing?job=${encodeURIComponent(jobOrder.ref)}`)}>
              Costing
            </Button>
          )}
          {!cancelled && !finished && (
            <Button variant="ghost" disabled={pending} onClick={cancel}>
              Cancel job
            </Button>
          )}
          {finished && jobOrder.invoiceRef && (
            <Link
              href={`/finance?tab=receivables&invoice=${encodeURIComponent(jobOrder.invoiceRef)}`}
              className="inline-flex items-center gap-1.5"
              style={{ fontSize: "12.5px", color: "var(--accent-primary)", textDecoration: "none", fontWeight: 600 }}
            >
              <Icon name="wallet" size={14} />
              Sale {jobOrder.invoiceRef}
            </Link>
          )}
          {finishing && (
            <span title={notReady ?? undefined}>
              <Button icon="check-circle-2" disabled={pending || notReady !== null} onClick={() => setFinishOpen(true)}>
                {jobOrder.status === "Completed" ? "Record its sale" : "Finish job order"}
              </Button>
            </span>
          )}
        </div>
      </div>

      {inventoryEnabled && !cancelled && jobOrder.waitingLines > 0 && (
        <Notice tone="warning">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span style={{ flex: "1 1 260px" }}>
              {jobOrder.waitingLines === 1 ? "1 part has" : `${jobOrder.waitingLines} parts have`} not been taken from
              Inventory yet, so {jobOrder.waitingLines === 1 ? "its" : "their"} quoted cost stands in for the actual
              one. {toChoose ? "Choose which stock to use." : "Take them once the stock is in."}
            </span>
            <Button variant="secondary" icon="package" disabled={pending} onClick={() => (toChoose ? setChoosing(true) : takeStock())}>
              {toChoose ? "Choose stock" : "Take from stock"}
            </Button>
          </span>
        </Notice>
      )}

      {cancelled && holding > 0 && (
        <Notice tone="warning">
          <span className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <span style={{ flex: "1 1 260px" }}>
              This job order was cancelled but still holds {holding === 1 ? "1 part" : `${holding} parts`} taken from
              Inventory.
            </span>
            <Button variant="secondary" icon="arrow-left" disabled={pending} onClick={giveBackStock}>
              Put back in stock
            </Button>
          </span>
        </Notice>
      )}

      <ScanBeside photoRef={photo?.ref ?? null} note={photo?.note} on={sideBySide}>
      <section
        className={photo && sideBySide ? "grid grid-cols-2 gap-x-6 gap-y-3" : "grid grid-cols-2 gap-x-6 gap-y-3 wide:grid-cols-5"}
        style={{ ...CARD, padding: "14px 16px" }}
      >
        <Fact label="Customer" value={jobOrder.billTo.name || jobOrder.billTo.company || "—"} sub={jobOrder.billTo.phone} />
        <Fact label="Vehicle" value={vehicle || "—"} />
        <Fact
          label="DR No."
          value={<DrField jobRef={jobOrder.ref} drNos={jobOrder.drNos} disabled={cancelled} unchecked={unchecked} finished={finished} />}
          sub={!cancelled && unchecked > 0 ? `Check every part first: ${unchecked} left` : undefined}
        />
        <Fact label="Approved" value={formatPeso(jobOrder.approvedTotalCents)} sub={`${jobOrder.poNumber ? `PO ${jobOrder.poNumber} · ` : ""}${jobOrder.approvedByCustomer} · ${jobOrder.approvedAt}`} />
        <Fact
          label="From"
          value={
            <Link href={`/quotations/${encodeURIComponent(jobOrder.quotationRef)}`} style={{ color: "var(--accent-primary)", textDecoration: "none" }}>
              {jobOrder.quotationRef} rev {jobOrder.quotationRevision}
            </Link>
          }
          sub={
            booking ? (
              <Link href={`/bookings?booking=${encodeURIComponent(booking.ref)}`} style={{ color: "var(--accent-primary)", textDecoration: "none" }}>
                {booking.ref} · {booking.status}
              </Link>
            ) : (
              (jobOrder.bookingRef ?? "No booking")
            )
          }
        />
      </section>

      <section style={{ ...CARD, padding: "6px 16px 14px" }}>
        <div>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12.5px", fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <tr style={{ color: "var(--text-muted)", fontSize: "11px", textAlign: "left" }}>
                <th style={{ padding: "8px 0", fontWeight: 600 }}>Work</th>
                <th style={{ padding: "8px 0", fontWeight: 600, textAlign: "right", width: 36 }}>Qty</th>
                <th style={{ padding: "8px 0 8px 8px", fontWeight: 600, textAlign: "right", width: 96 }} title="Internal, never printed">
                  Cost
                </th>
                {/* On a phone it is under the amount instead. */}
                <th className="hidden sm:table-cell" style={{ padding: "8px 0 8px 8px", fontWeight: 600, textAlign: "right", width: 96 }} title="Charged to the customer for each">
                  Unit price
                </th>
                <th style={{ padding: "8px 14px 8px 8px", fontWeight: 600, textAlign: "right", width: 106 }}>Amount</th>
                <th
                  style={{ padding: "8px 0", fontWeight: 600, textAlign: "center", width: 60, borderLeft: "1px solid var(--border-default)" }}
                  title="Tick a part once it is in hand"
                >
                  Check
                </th>
              </tr>
            </thead>
            {SECTIONS.map(({ key, label }) => {
              const lines = jobOrder.lines.filter((line) => line.section === key);
              if (lines.length === 0) return null;
              // Only parts are ticked off; labor carries no checkbox.
              const checkable = key === "parts";
              const done = lines.filter((line) => line.checked).length;
              return (
                <tbody key={key}>
                  <tr style={{ borderTop: "1px solid var(--border-default)" }}>
                    <td colSpan={4} style={{ padding: "10px 0 4px", fontSize: "11.5px", fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--text-secondary)" }}>
                      {label}
                    </td>
                    <td className="hidden sm:table-cell" />
                    <td style={{ padding: "10px 0 4px", textAlign: "center", fontSize: "11px", color: done === lines.length ? "var(--status-positive)" : "var(--text-muted)", fontWeight: 600, borderLeft: "1px solid var(--border-default)" }}>
                      {checkable ? `${done}/${lines.length}` : null}
                    </td>
                  </tr>
                  {lines.map((line) => (
                    <ChecklistRow
                      key={line.id}
                      jobRef={jobOrder.ref}
                      line={line}
                      locked={cancelled}
                      finished={finished}
                      suppliers={suppliers}
                      costingEnabled={costingEnabled}
                      onEditPurchase={editPurchase}
                      onAskPurchase={toAsk.some((row) => row.lineId === line.id) ? () => setCheckingId(line.id) : null}
                    />
                  ))}
                </tbody>
              );
            })}
            {jobOrder.unmatchedPurchases.length > 0 && (
              <tbody>
                <tr style={{ borderTop: "1px solid var(--border-default)" }}>
                  <td colSpan={5} style={{ padding: "10px 0 4px", fontSize: "11.5px", fontWeight: 700, letterSpacing: ".04em", textTransform: "uppercase", color: "var(--status-warning)" }}>
                    Bought, not on the DR
                  </td>
                  <td className="hidden sm:table-cell" />
                </tr>
                {jobOrder.unmatchedPurchases.map((purchase) => (
                  <tr key={`${purchase.receiptRef}:${purchase.receiptLineId}`} style={{ borderTop: "1px solid var(--border-subtle)", verticalAlign: "top" }}>
                    <td style={{ padding: "8px 16px 8px 0" }}>
                      {purchase.description}
                      <PurchaseLine purchase={purchase} onEdit={editPurchase} />
                    </td>
                    <td style={{ padding: "8px 0", textAlign: "right" }}>{purchase.qty}</td>
                    <td style={{ padding: "8px 0 8px 8px", textAlign: "right", fontWeight: 600 }}>{formatPeso(purchase.costCents)}</td>
                    <td className="hidden sm:table-cell" style={{ padding: "8px 0 8px 8px", textAlign: "right", color: "var(--text-muted)" }}>—</td>
                    <td style={{ padding: "8px 14px 8px 8px", textAlign: "right", color: "var(--text-muted)" }}>—</td>
                    <td style={{ borderLeft: "1px solid var(--border-default)" }} />
                  </tr>
                ))}
              </tbody>
            )}
          </table>
        </div>

        <div className="ml-auto flex flex-col gap-1" style={{ maxWidth: 320, paddingTop: 10, borderTop: "1px solid var(--border-default)" }}>
          {jobOrder.discountCents > 0 && (
            <>
              <Total label="Subtotal" value={formatPeso(subtotal)} />
              <Total label="Discount" value={`− ${formatPeso(jobOrder.discountCents)}`} />
            </>
          )}
          <Total label="Total" value={formatPeso(jobOrder.approvedTotalCents)} strong />
        </div>

        <div
          className="ml-auto flex flex-col gap-1"
          style={{
            maxWidth: 320,
            marginTop: 10,
            padding: "8px 10px",
            borderRadius: "var(--radius-md)",
            background: "var(--surface-inset)",
            fontSize: "11.5px",
          }}
        >
          <CostRow
            label="Quoted"
            cost={jobOrder.costedLines ? jobOrder.quotedCostCents : null}
            profit={jobOrder.costedLines ? jobOrder.quotedMarginCents : null}
            percent={jobOrder.quotedMarginPercent}
          />
          <CostRow
            label="Actual"
            cost={hasActual ? jobOrder.actualCostCents : null}
            profit={hasActual ? jobOrder.actualMarginCents : null}
            percent={jobOrder.actualMarginPercent}
            strong
          />
        </div>
      </section>

      <JobBills jobRef={jobOrder.ref} bills={bills} />

      {booking && (
        <span style={{ fontSize: "11.5px", color: "var(--text-muted)", textWrap: "pretty" }}>
          Booking {booking.ref} follows this job order: In progress while the work is open, Completed once it is finished. Its sale is
          counted once, at the approved amount.
        </span>
      )}
      <JobHistory events={events} created={`${jobOrder.created} · ${jobOrder.createdBy}`} quotationRef={jobOrder.quotationRef} />
      </ScanBeside>

      {photo && !sideBySide && <ScanPane photoRef={photo.ref} note={photo.note} />}

      {checking && !cancelled && (
        <CheckModal
          key={checking.key}
          jobRef={jobOrder.ref}
          quotationRef={jobOrder.quotationRef}
          row={checking}
          purchase={checking.outstandingQty > 0 ? null : (checking.purchases.at(-1) ?? null)}
          suppliers={suppliers.map((supplier) => supplier.name)}
          todayKey={todayKey}
          finishedOn={costing?.finishedOn ?? null}
          onClose={() => setCheckingId(null)}
        />
      )}
      {finishing && finishOpen && (
        <FinishModal
          jobOrder={jobOrder}
          accounts={finishing.accounts}
          feeRules={finishing.feeRules}
          today={todayKey}
          costingEnabled={costingEnabled}
          onClose={() => setFinishOpen(false)}
        />
      )}
      {choosing && (
        <TakeStockModal lines={waiting} choices={stockChoices} pending={pending} onTake={takeStock} onClose={() => setChoosing(false)} />
      )}
      {target && <AssignModal target={target} jobs={jobChoices} onClose={() => setTarget(null)} />}
    </div>
  );
}

/** A supplier on file, as the job order's supplier box suggests it. */
export interface SupplierOption {
  ref: string;
  name: string;
  /** "Ana Reyes · 0917 555 0101 · 30 days" */
  detail: string;
}

/** The most suppliers the box lists at once, as the quotation's customer box does. */
const MAX_SUPPLIER_MATCHES = 6;

const SECTIONS = [
  { key: "parts", label: "Parts" },
  { key: "labor", label: "Labor" },
] as const;

/** Cents as typed into the cost box: "1250.00", no peso sign or commas. */
function costText(cents: number | null): string {
  return cents === null ? "" : (cents / 100).toFixed(2);
}

/**
 * One line of the job order. A part is a checklist item: tick it when it is
 * in hand, and write who it was bought from (with Suppliers suggested) and
 * what it cost. With Costing on, ticking asks for the supplier, PO and
 * invoice first. Labor is listed only. Saves on tick and when a box is left.
 */
function ChecklistRow({
  jobRef,
  line,
  locked,
  finished,
  suppliers,
  costingEnabled,
  onEditPurchase,
  onAskPurchase,
}: {
  jobRef: string;
  line: JobOrderLineView;
  locked: boolean;
  /** Its parts stay checked; what they cost can still be corrected. */
  finished: boolean;
  suppliers: SupplierOption[];
  costingEnabled: boolean;
  onEditPurchase: ((purchase: JobPurchase) => void) | null;
  /** Asks where the part was bought, which ticks it. Null when there is nothing to enter or change for it. */
  onAskPurchase: (() => void) | null;
}) {
  const router = useRouter();
  const toast = useToast();
  const [saving, startTransition] = useTransition();
  const [checked, setChecked] = useState(line.checked);
  // Entering or removing a purchase ticks or unticks the part on the server.
  const [seenChecked, setSeenChecked] = useState(line.checked);
  if (seenChecked !== line.checked) {
    setSeenChecked(line.checked);
    setChecked(line.checked);
  }
  const [supplier, setSupplier] = useState(line.supplierName);
  const [cost, setCost] = useState(costText(line.boughtCostCents));
  const part = line.section === "parts";
  // A part taken from Inventory has its cost from the batches it drew.
  const costFromStock = line.stockState === "taken";
  const po = (costFromStock && line.stockPo) || line.po;
  const papers = [
    po && `PO ${po}`,
    line.supplierName || line.quotedSupplier,
    costFromStock && line.stockReceiptNo && `invoice ${line.stockReceiptNo}`,
  ].filter(Boolean);

  const save = (typed: { checked: boolean; supplierName: string; cost: string }) => {
    // With Costing on the cost comes from the quotation and the supplier from its purchase, never from these boxes.
    const next = costingEnabled ? { ...typed, cost: costText(line.boughtCostCents), supplierName: line.supplierName } : typed;
    const unchanged =
      next.checked === line.checked &&
      next.supplierName.trim() === line.supplierName &&
      next.cost.trim() === costText(line.boughtCostCents);
    if (unchanged) return;
    startTransition(async () => {
      const result = await saveJobLineChecklistAction(jobRef, line.id, next);
      if (!result.ok) {
        toast({ tone: "error", title: "Not saved", description: result.error, key: `job-line-${line.id}` });
        setChecked(line.checked);
        setSupplier(line.supplierName);
        setCost(costText(line.boughtCostCents));
        return;
      }
      router.refresh();
    });
  };

  const quoted = line.quotedCostCents === null ? null : Math.round(line.qty * line.quotedCostCents);

  // Suppliers on file matching what is typed, hung under the box as on the
  // quotation's customer and plate boxes. All of them show on an empty box.
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => {
    if (!open) return [];
    const typed = supplier.trim().toLowerCase();
    const found = typed ? suppliers.filter((entry) => entry.name.toLowerCase().includes(typed)) : suppliers;
    // Nothing to offer once the box already holds exactly that supplier.
    if (found.length === 1 && found[0].name.toLowerCase() === typed) return [];
    return found.slice(0, MAX_SUPPLIER_MATCHES);
  }, [open, supplier, suppliers]);
  const options: MatchOption[] = matches.map((entry) => ({
    key: entry.ref,
    icon: "truck",
    title: entry.name,
    detail: entry.detail || undefined,
    tag: entry.ref,
  }));
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pickSupplier = (index: number) => {
    const name = matches[index].name;
    setSupplier(name);
    close();
    save({ checked, supplierName: name, cost });
  };
  const supplierKeys = matchKeys({ count: options.length, active, setActive, onPick: pickSupplier, onClose: close });

  return (
    <tr style={{ borderTop: "1px solid var(--border-subtle)", verticalAlign: "top", opacity: saving ? 0.7 : 1 }}>
      <td style={{ padding: part ? "10px 16px 10px 0" : "8px 16px 8px 0" }}>
        <span style={{ textDecoration: part && checked ? "line-through" : undefined, color: part && checked ? "var(--text-secondary)" : undefined }}>
          {line.description}
        </span>
        <StockLine line={line} />
        {line.purchases.map((purchase) => (
          <PurchaseLine key={`${purchase.receiptRef}:${purchase.receiptLineId}`} purchase={purchase} onEdit={onEditPurchase} />
        ))}
        {costingEnabled && line.purchases.length === 0 && papers.length > 0 && (
          <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)", marginTop: 2 }}>{papers.join(" · ")}</span>
        )}
        {/* Ticked with no supplier: its invoice can still come, even once the job is finished. */}
        {part && costingEnabled && !locked && line.checked && line.purchases.length === 0 && !costFromStock && onAskPurchase && (
          <button type="button" onClick={onAskPurchase} style={{ ...ENTRY, border: "none", background: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", color: "var(--text-accent)" }}>
            Add supplier invoice
          </button>
        )}
        {/* A part on a supplier's receipt has its supplier and cost from there; with Costing on, all are entered together. */}
        {part && !costingEnabled && line.purchases.length === 0 && (
          <span className="flex flex-wrap items-center" style={{ gap: 6, marginTop: 6 }}>
            <span className="relative" style={{ flex: "1 1 150px", minWidth: 0 }}>
              <input
                style={CELL}
                value={supplier}
                maxLength={120}
                autoComplete="off"
                disabled={locked}
                placeholder="Supplier"
                aria-label={`Supplier for ${line.description}`}
                role="combobox"
                aria-expanded={options.length > 0}
                aria-controls={listId}
                onChange={(event) => {
                  setSupplier(event.target.value);
                  setOpen(true);
                  setActive(-1);
                }}
                onFocus={() => setOpen(true)}
                onBlur={() => {
                  close();
                  save({ checked, supplierName: supplier, cost });
                }}
                onKeyDown={(event) => {
                  supplierKeys(event);
                  if (event.key === "Enter" && !event.defaultPrevented) event.currentTarget.blur();
                }}
              />
              <MatchList
                id={listId}
                label="Suppliers on file"
                options={options}
                active={active}
                onHover={setActive}
                onPick={pickSupplier}
              />
            </span>
            {/* A part taken from Inventory has its cost from the batches it drew. */}
            {!costFromStock && (
              <input
                style={{ ...NUMBER_CELL, flex: "0 1 110px", width: "auto" }}
                value={cost}
                inputMode="decimal"
                disabled={locked}
                placeholder={quoted === null ? "Cost" : `Cost ${costText(quoted)}`}
                title="What the part was bought for, for the whole line"
                aria-label={`Cost of ${line.description}`}
                onChange={(event) => setCost(event.target.value)}
                onBlur={() => save({ checked, supplierName: supplier, cost })}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
            )}
          </span>
        )}
      </td>
      <td style={{ padding: part ? "10px 0" : "8px 0", textAlign: "right" }}>{line.qty}</td>
      <td style={{ padding: part ? "10px 0 10px 8px" : "8px 0 8px 8px", textAlign: "right" }}>
        <LineCost line={line} />
      </td>
      <td className="hidden sm:table-cell" style={{ padding: part ? "10px 0 10px 8px" : "8px 0 8px 8px", textAlign: "right", color: "var(--text-secondary)" }}>
        {formatPeso(line.unitPriceCents)}
      </td>
      <td style={{ padding: part ? "10px 14px 10px 8px" : "8px 14px 8px 8px", textAlign: "right" }}>
        {formatPeso(Math.round(line.qty * line.unitPriceCents))}
        {line.qty !== 1 && (
          <span className="block sm:hidden" style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            {formatPeso(line.unitPriceCents)} each
          </span>
        )}
      </td>
      <td style={{ padding: part ? "10px 0" : "8px 0", textAlign: "center", borderLeft: "1px solid var(--border-default)" }}>
        {part && (
          <input
            type="checkbox"
            checked={checked}
            disabled={locked || saving || (finished && checked)}
            aria-label={`Part in hand: ${line.description}`}
            style={{ display: "block", margin: "1px auto 0", width: 16, height: 16, cursor: locked ? "default" : "pointer", accentColor: "var(--accent-primary)" }}
            onChange={(event) => {
              if (event.target.checked && onAskPurchase) {
                onAskPurchase();
                return;
              }
              setChecked(event.target.checked);
              save({ checked: event.target.checked, supplierName: supplier, cost });
            }}
          />
        )}
      </td>
    </tr>
  );
}

/** The small line under a part saying where it was bought. */
const ENTRY = { display: "block", fontSize: "11px", marginTop: 2, textAlign: "left" } as const;

/** "Bought 2 from Sanden · PO 37247 · invoice 4642 · GR-1003", under the part it was for. Clicked to correct it. */
function PurchaseLine({ purchase, onEdit }: { purchase: JobPurchase; onEdit: ((purchase: JobPurchase) => void) | null }) {
  const text = [
    `Bought ${purchase.qty} from ${purchase.supplierName}`,
    purchase.poNumber && `PO ${purchase.poNumber}`,
    purchase.receiptNo && `invoice ${purchase.receiptNo}`,
    purchase.receiptRef,
  ]
    .filter(Boolean)
    .join(" · ");
  if (!onEdit) return <span style={{ ...ENTRY, color: "var(--text-muted)" }}>{text}</span>;
  return (
    <button
      type="button"
      title="Correct its cost or job, or remove this entry"
      onClick={() => onEdit(purchase)}
      style={{ ...ENTRY, border: "none", background: "none", padding: 0, cursor: "pointer", fontFamily: "var(--font-body)", color: "var(--text-accent)" }}
    >
      {text}
    </button>
  );
}

/** Where a line stands with Inventory, under its description. */
function StockLine({ line }: { line: JobOrderLineView }) {
  if (line.stockState === "none") return null;
  const tone = {
    taken: { text: `From stock · ${line.stockNote}`, color: "var(--text-muted)" },
    returned: { text: line.stockNote ?? "Put back in stock", color: "var(--text-muted)" },
    waiting: { text: "Not taken from stock yet", color: "var(--text-secondary)" },
  }[line.stockState];
  return (
    <span
      style={{
        display: "block",
        fontSize: "11px",
        color: tone.color,
        fontWeight: line.stockState === "waiting" ? 600 : 400,
        marginTop: 2,
      }}
    >
      {tone.text}
    </span>
  );
}

/**
 * The line's cost: what its stock cost when taken and its purchases cost, or
 * what it was bought for as written on the checklist, otherwise the quoted cost, labelled so the
 * two are never mistaken for each other.
 */
function LineCost({ line }: { line: JobOrderLineView }) {
  const quoted = line.quotedCostCents === null ? null : Math.round(line.qty * line.quotedCostCents);
  const bought = line.purchases.length ? purchasesCost(line.purchases) : null;
  const actual =
    line.actualCostCents !== null ? line.actualCostCents + (bought ?? 0) : (bought ?? line.boughtCostCents);
  if (actual !== null) {
    const diff = quoted === null ? 0 : actual - quoted;
    return (
      <span className="flex flex-col items-end" style={{ gap: 1 }}>
        <span style={{ fontWeight: 600 }}>{formatPeso(actual)}</span>
        {quoted !== null && diff !== 0 && (
          <span style={{ fontSize: "11px", color: diff > 0 ? "var(--status-negative-ink)" : "var(--text-muted)" }}>
            {diff > 0 ? "+" : "−"}
            {formatPeso(Math.abs(diff))} vs quoted
          </span>
        )}
      </span>
    );
  }
  if (quoted === null) return <span style={{ color: "var(--text-muted)" }}>—</span>;
  return (
    <span className="flex flex-col items-end" style={{ gap: 1, color: "var(--text-secondary)" }}>
      {formatPeso(quoted)}
      <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>quoted</span>
    </span>
  );
}

function CostRow({
  label,
  cost,
  profit,
  percent,
  strong,
}: {
  label: string;
  cost: number | null;
  profit: number | null;
  percent: number | null;
  strong?: boolean;
}) {
  return (
    <div className="flex items-baseline justify-between gap-3" style={{ fontVariantNumeric: "tabular-nums" }}>
      <span style={{ color: strong ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: strong ? 600 : 400 }}>{label}</span>
      <span style={{ fontWeight: strong ? 600 : 400, textAlign: "right" }}>
        cost {cost === null ? "—" : formatPeso(cost)} · profit {profit === null ? "—" : formatPeso(profit)}
        {percent === null ? "" : ` (${percent.toFixed(1)}%)`}
      </span>
    </div>
  );
}

/**
 * What happened to the job order since it was made, newest first: changes
 * made on its quotation, stock taken and put back, cancelling. Job orders
 * made before the history was kept show only when they were made.
 */
function JobHistory({ events, created, quotationRef }: { events: JobOrderEvent[]; created: string; quotationRef: string }) {
  // Job orders made before the history was kept still show where they began.
  const made = { kind: "created" as const, detail: `Made from ${quotationRef}.`, by: created.split(" · ").pop() ?? "", at: created.split(" · ").slice(0, 2).join(" · ") };
  const rows = events.some((event) => event.kind === "created") ? events : [...events, made];
  return (
    <section style={{ ...CARD, padding: "12px 16px" }}>
      <h3 className="flex items-center gap-2" style={{ margin: "0 0 10px", fontSize: "13px", fontWeight: 700 }}>
        <Icon name="clock" size={14} />
        History
      </h3>
      <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 9 }}>
        {rows.map((event, index) => (
          <li key={index} className="flex gap-2.5" style={{ fontSize: "12.5px" }}>
            <span aria-hidden style={{ width: 7, height: 7, marginTop: 6, flex: "0 0 auto", borderRadius: "var(--radius-pill)", background: "var(--gray-400)" }} />
            <span className="flex min-w-0 flex-col">
              <span style={{ textWrap: "pretty" }}>{event.detail}</span>
              <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {event.at} · {event.by}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Fact({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col" style={{ gap: 2 }}>
      <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{label}</span>
      <span style={{ fontSize: "13px", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis" }}>{value}</span>
      {sub ? <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>{sub}</span> : null}
    </div>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span style={{ fontSize: "12.5px", color: strong ? "var(--text-primary)" : "var(--text-secondary)", fontWeight: strong ? 700 : 400 }}>
        {label}
      </span>
      <span style={{ fontSize: strong ? "16px" : "12.5px", fontWeight: strong ? 700 : 500, fontVariantNumeric: "tabular-nums" }}>
        {value}
      </span>
    </div>
  );
}
