"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import {
  cancelOrderAction,
  closeOrderShortAction,
  recordDeliveryAction,
  saveOrderAction,
} from "@/app/actions/purchasing";
import { LessInput } from "@/components/costing/less-input";
import { UseSelect } from "@/components/costing/purpose-picker";
import { CELL, ColumnLabel, Field, INPUT, NUMBER_CELL, Notice, Panel, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Badge, Button, Icon } from "@/components/ui";
import { FOR_STOCK } from "@/lib/costing";
import { PO_NUMBER_MAX } from "@/lib/inventory";
import { discountInput, discountLabel, netCost, outstanding, readDiscount } from "@/lib/purchasing";
import { amountInput, descriptionKey, formatAmount, formatPeso, newLineId, parseAmount } from "@/lib/quotations";
import { ORDER_TONE } from "./orders-panel";
import type {
  InventoryOption,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchasePurpose,
  Supplier,
  SupplierItem,
} from "@/types";

export interface OrderEditorProps {
  order: PurchaseOrder | null;
  suppliers: Supplier[];
  supplierItems: SupplierItem[];
  inventory: InventoryOption[];
  inventoryEnabled: boolean;
  /** Parts for a job are entered in Costing, so the form says so. */
  costingEnabled: boolean;
  /** Pre-selected supplier for a new order, from `?supplier=`. */
  defaultSupplierRef: string | null;
  /** Today in Manila, "2026-10-04". */
  todayKey: string;
}

interface DraftLine {
  id: string;
  description: string;
  sku: string;
  unit: string;
  qtyText: string;
  /** The list price when there is a discount, else what it cost. */
  costText: string;
  /** "22.32" off each unit, or "5%". */
  lessText: string;
  qtyReceived: number;
  qtyOrdered: number;
  /** Stock, or the shop's own use. */
  purpose: PurchasePurpose;
}

/** Where the panel is narrow the description takes its own row, and the rest fit on the next two. */
const GRID =
  "grid items-center gap-2 grid-cols-3 @min-[700px]:grid-cols-[minmax(120px,1fr)_92px_56px_56px_88px_100px_88px_28px]";

/** What the line costs per unit after its discount. Undefined while the discount cannot be read. */
function lineCost(line: DraftLine) {
  const list = parseAmount(line.costText);
  if (typeof list !== "number") return { list, discount: null, net: list };
  const discount = readDiscount(list, line.lessText);
  return { list, discount, net: discount === undefined ? undefined : netCost(list, discount) };
}

/** A new line is usually for the same thing as the one above it. */
function blank(purpose: PurchasePurpose = FOR_STOCK): DraftLine {
  return {
    id: newLineId(),
    description: "",
    sku: "",
    unit: "",
    qtyText: "1",
    costText: "",
    lessText: "",
    qtyReceived: 0,
    qtyOrdered: 0,
    purpose,
  };
}

export function OrderEditor({
  order,
  suppliers,
  supplierItems,
  inventory,
  inventoryEnabled,
  costingEnabled,
  defaultSupplierRef,
  todayKey,
}: OrderEditorProps) {
  const router = useRouter();
  const toast = useToast();
  const [supplierRef, setSupplierRef] = useState(order?.supplierRef ?? defaultSupplierRef ?? "");
  const [notes, setNotes] = useState(order?.notes ?? "");
  const [requestDate, setRequestDate] = useState(order?.requestDate ?? "");
  // A new order is recorded once its parts arrive, so delivery defaults to today.
  const [deliveryDate, setDeliveryDate] = useState(order?.deliveryDate ?? (order ? "" : todayKey));
  const [poNumber, setPoNumber] = useState("");
  const [receiptNo, setReceiptNo] = useState("");
  const [lines, setLines] = useState<DraftLine[]>(() =>
    order
      ? order.lines.map((line) => ({
          id: line.id,
          description: line.description,
          sku: line.sku ?? "",
          unit: line.unit,
          qtyText: String(line.qtyOrdered),
          costText: amountInput(line.discount?.listCents ?? line.expectedCostCents),
          lessText: discountInput(line.discount),
          qtyReceived: line.qtyReceived,
          qtyOrdered: line.qtyOrdered,
          // Orders made before Costing were all for stock.
          purpose: line.purpose ?? FOR_STOCK,
        }))
      : [blank()],
  );
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const status = order?.status ?? "Draft";
  const received = (order?.lines ?? []).some((line) => line.qtyReceived > 0);
  const linesLocked = received || status === "Cancelled" || status === "Received";
  const finished = status === "Cancelled" || status === "Received";
  const supplier = suppliers.find((entry) => entry.ref === supplierRef) ?? null;
  const priceBook = useMemo(() => supplierItems.filter((item) => item.supplierRef === supplierRef), [supplierItems, supplierRef]);

  const change = (id: string, patch: Partial<DraftLine>) => {
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));
    setDirty(true);
  };

  /** Picking a part this supplier sells fills the item, unit and cost from their price book. */
  const setDescription = (line: DraftLine, description: string) => {
    const match = priceBook.find((item) => descriptionKey(item.description) === descriptionKey(description));
    change(line.id, {
      description,
      ...(match
        ? {
            sku: match.sku ?? line.sku,
            unit: line.unit || match.unit,
            costText: line.costText || amountInput(match.costCents),
          }
        : {}),
    });
  };

  const setItem = (line: DraftLine, sku: string) => {
    const item = inventory.find((entry) => entry.sku === sku);
    const book = priceBook.find((entry) => entry.sku === sku);
    change(line.id, {
      sku,
      description: line.description || book?.description || item?.name || "",
      unit: line.unit || book?.unit || item?.unit || "",
      costText: line.costText || (book ? amountInput(book.costCents) : ""),
    });
  };

  /** What a line is for; a part that is not for the shelf names no Inventory item. */
  const setPurpose = (line: DraftLine, purpose: PurchasePurpose) =>
    change(line.id, { purpose, ...(purpose.use !== "stock" ? { sku: "" } : {}) });

  const forStock = lines.some((line) => line.purpose.use === "stock");

  const total = lines.reduce((sum, line) => {
    const qty = Number(line.qtyText);
    const cost = lineCost(line).net;
    return Number.isInteger(qty) && typeof cost === "number" ? sum + qty * cost : sum;
  }, 0);

  /** The order as typed, or null (with the reason shown) when a quantity is not a whole number. */
  const readInput = (): PurchaseOrderInput | null => {
    setError(null);
    const parsed = lines
      .filter((line) => line.description.trim() || line.sku)
      .map((line) => ({
        id: line.id,
        description: line.description,
        sku: line.sku || null,
        unit: line.unit,
        qtyOrdered: Number(line.qtyText),
        expectedCostCents: lineCost(line).net ?? 0,
        discount: lineCost(line).discount ?? null,
        purpose: line.purpose,
      }));
    const unread = lines.find((line) => (line.description.trim() || line.sku) && lineCost(line).discount === undefined);
    if (unread) {
      setError(`${unread.description || "A line"}: write the discount as an amount off each unit, like 22.32, or a percentage, like 5%. It must be below the price.`);
      return null;
    }
    const bad = parsed.find((line) => !Number.isInteger(line.qtyOrdered) || line.qtyOrdered < 1);
    if (bad) {
      setError(`${bad.description || "A line"}: the quantity must be a whole number of units.`);
      return null;
    }
    return { supplierRef, notes, requestDate, deliveryDate, lines: parsed };
  };

  /**
   * Saves the order and records its delivery: the parts go into Inventory and
   * the supplier's costs, and the order is done. A receipt number already
   * recorded for this supplier is asked about before going ahead.
   */
  const recordDelivery = (confirmDuplicate = false) => {
    const input = readInput();
    if (!input) return;
    startTransition(async () => {
      const result = await recordDeliveryAction(order?.ref ?? null, input, { poNumber, receiptNo, confirmDuplicate });
      if (!result.ok) {
        if ("duplicateOf" in result) {
          if (window.confirm(`${result.error} Record it again anyway?`)) recordDelivery(true);
          return;
        }
        setError(result.error);
        toast({ tone: "error", title: "Delivery not recorded", description: result.error, key: "order-save" });
        return;
      }
      setDirty(false);
      toast({
        tone: "success",
        title: `${result.ref} delivered`,
        description:
          inventoryEnabled && forStock
            ? `Parts for stock are in Inventory as new batches, and the supplier's costs are updated (${result.receiptRef}).`
            : `The supplier's costs are updated (${result.receiptRef}).`,
        key: "order-save",
      });
      if (order) router.refresh();
      else router.replace(`/suppliers/orders/${result.ref}`);
    });
  };

  const save = (): Promise<string | null> =>
    new Promise((resolve) => {
      const input = readInput();
      if (!input) {
        resolve(null);
        return;
      }
      startTransition(async () => {
        const result = await saveOrderAction(order?.ref ?? null, input);
        if (!result.ok) {
          setError(result.error);
          toast({ tone: "error", title: "Order not saved", description: result.error, key: "order-save" });
          resolve(null);
          return;
        }
        setDirty(false);
        toast({ tone: "success", title: order ? `${result.ref} saved` : `${result.ref} created`, key: "order-save" });
        if (order) router.refresh();
        else router.replace(`/suppliers/orders/${result.ref}`);
        resolve(result.ref);
      });
    });

  const act = (work: () => Promise<{ ok: boolean; error?: string }>, success: string) =>
    startTransition(async () => {
      const result = await work();
      if (!result.ok) {
        toast({ tone: "error", title: "Not done", description: result.error, key: "order-act" });
        return;
      }
      toast({ tone: "success", title: success, key: "order-act" });
      router.refresh();
    });

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/suppliers?tab=orders" className="inline-flex items-center gap-1.5" style={{ fontSize: "12.5px", color: "var(--text-secondary)", textDecoration: "none" }}>
          <Icon name="arrow-left" size={14} />
          Purchase orders
        </Link>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
          {order ? order.ref : "New purchase order"}
        </h2>
        {order && <Badge tone={ORDER_TONE[status]}>{order.closedShort ? "Closed short" : status}</Badge>}
        {dirty && <span style={{ fontSize: "12px", color: "var(--status-warning)" }}>Unsaved changes</span>}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {order && status === "Draft" && (
            <Button variant="ghost" onClick={() => {
              if (window.confirm(`Cancel ${order.ref}?`)) act(() => cancelOrderAction(order.ref), `${order.ref} cancelled`);
            }} disabled={pending}>
              Cancel order
            </Button>
          )}
          {order && status === "Ordered" && !received && (
            <Button variant="ghost" onClick={() => {
              if (window.confirm(`Cancel ${order.ref}? Tell ${order.supplierName} too; AEGIS does not contact suppliers.`)) {
                act(() => cancelOrderAction(order.ref), `${order.ref} cancelled`);
              }
            }} disabled={pending}>
              Cancel order
            </Button>
          )}
          {order && status === "Partly received" && (
            <Button variant="ghost" onClick={() => {
              if (window.confirm(`Close ${order.ref} without the rest? What is still outstanding will not be expected any more.`)) {
                act(() => closeOrderShortAction(order.ref), `${order.ref} closed short`);
              }
            }} disabled={pending}>
              Close the rest
            </Button>
          )}
          {!finished && (order && !dirty && !pending ? (
            <Button variant="secondary" icon="check" disabled>
              Saved
            </Button>
          ) : (
            <Button variant="secondary" icon="check" onClick={() => void save()} disabled={pending}>
              {pending ? "Saving…" : "Save draft"}
            </Button>
          ))}
          {!finished && (
            <Button
              icon="package"
              onClick={() => recordDelivery()}
              disabled={pending || !supplierRef || !deliveryDate || (inventoryEnabled && !poNumber.trim())}
              title={
                !deliveryDate
                  ? "Enter the delivery date first"
                  : inventoryEnabled && !poNumber.trim()
                    ? "Enter the PO No. first"
                    : undefined
              }
            >
              {pending ? "Recording…" : "Record delivery"}
            </Button>
          )}
        </div>
      </div>

      {error && <Notice tone="error">{error}</Notice>}
      {!finished && (
        <Notice tone="info">
          Record the order once the parts have arrived. <strong>Record delivery</strong>{" "}
          {inventoryEnabled ? "puts parts for stock into Inventory as new batches and " : ""}updates the supplier&apos;s
          costs in one step.
          {costingEnabled && (
            <>
              {" "}
              Parts bought for a customer&apos;s job are entered on its{" "}
              <Link href="/quotations?tab=jobs" style={{ color: "var(--text-accent)" }}>
                job order
              </Link>
              , not here.
            </>
          )}
          {status === "Partly received" ? " Only the parts still to come are added." : ""}
        </Notice>
      )}

      <div className="grid gap-3.5 wide:grid-cols-[minmax(0,1fr)_300px]">
        <Panel title="Parts" icon="package" action={<span style={{ fontSize: "12.5px", fontWeight: 600 }}>{formatPeso(total)}</span>}>
          <datalist id="order-price-book">
            {priceBook.map((item) => (
              <option key={item.ref} value={item.description} label={formatAmount(item.costCents)} />
            ))}
          </datalist>
          {/* No scroll box here: it would cut off the list of jobs hanging under a line. */}
          <div className="@container">
            <div className="flex flex-col gap-1.5">
              <div className={`${GRID} @max-[700px]:!hidden`} style={{ padding: "0 2px 6px", borderBottom: "1px solid var(--border-subtle)" }}>
                <ColumnLabel>Description</ColumnLabel>
                <ColumnLabel>For</ColumnLabel>
                <ColumnLabel align="right">{received || status === "Received" ? "Got / Qty" : "Qty"}</ColumnLabel>
                <ColumnLabel>Unit</ColumnLabel>
                <ColumnLabel align="right">Cost</ColumnLabel>
                <ColumnLabel align="right">Less</ColumnLabel>
                <ColumnLabel align="right">Line total</ColumnLabel>
                <span />
              </div>
              {lines.map((line) => {
                const qty = Number(line.qtyText);
                const { net: cost, discount } = lineCost(line);
                const lineTotal = Number.isInteger(qty) && typeof cost === "number" ? qty * cost : null;
                const left = outstanding({ qtyOrdered: line.qtyOrdered, qtyReceived: line.qtyReceived });
                return (
                  <div key={line.id} className="flex flex-col gap-1.5" style={{ paddingBottom: 8, borderBottom: "1px solid var(--gray-50)" }}>
                  <div className={GRID} style={{ padding: "0 2px" }}>
                    <span className="@max-[700px]:col-span-full">
                    <input aria-label="Description" style={CELL} list="order-price-book" value={line.description} disabled={linesLocked} maxLength={160} placeholder="Part as the supplier sells it" onChange={(event) => setDescription(line, event.target.value)} />
                    </span>
                    <UseSelect value={line.purpose} uses={["stock", "shop"]} disabled={linesLocked} onChange={(purpose) => setPurpose(line, purpose)} />
                    {received || status === "Received" ? (
                      <span style={{ ...NUMBER_CELL, border: "1px solid transparent", color: left > 0 ? "var(--status-warning)" : "var(--status-positive)" }}>
                        {line.qtyReceived} / {line.qtyOrdered}
                      </span>
                    ) : (
                      <input aria-label="Quantity" style={NUMBER_CELL} inputMode="numeric" value={line.qtyText} disabled={linesLocked} onChange={(event) => change(line.id, { qtyText: event.target.value })} />
                    )}
                    <input aria-label="Unit" placeholder="PC" style={CELL} value={line.unit} disabled={linesLocked} maxLength={20} onChange={(event) => change(line.id, { unit: event.target.value })} />
                    <input aria-label="Cost" style={NUMBER_CELL} inputMode="decimal" value={line.costText} disabled={linesLocked} placeholder="0.00" onChange={(event) => change(line.id, { costText: event.target.value })} />
                    <LessInput value={line.lessText} label={line.description || "the part"} invalid={discount === undefined} disabled={linesLocked} onChange={(lessText) => change(line.id, { lessText })} />
                    <span className="@max-[700px]:!hidden" style={{ ...NUMBER_CELL, border: "1px solid transparent", background: "var(--surface-inset)" }}>
                      {lineTotal === null ? "-" : formatAmount(lineTotal)}
                    </span>
                    {linesLocked ? (
                      <span />
                    ) : (
                      <button type="button" aria-label="Remove line" onClick={() => {
                        setLines((current) => (current.length > 1 ? current.filter((entry) => entry.id !== line.id) : [blank()]));
                        setDirty(true);
                      }} style={{ width: 28, height: 31, border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer" }}>
                        <Icon name="x" size={14} />
                      </button>
                    )}
                  </div>
                  {discount && typeof cost === "number" && (
                    <span style={{ padding: "0 2px", fontSize: "11.5px", color: "var(--text-secondary)", fontVariantNumeric: "tabular-nums" }}>
                      {discountLabel(discount)} is <strong>{formatAmount(cost)}</strong> each
                    </span>
                  )}
                  {line.purpose.use === "stock" && inventoryEnabled && (
                    <div style={{ padding: "0 2px" }}>
                      <select aria-label="Inventory item" style={{ ...SELECT, ...CELL, width: "auto", maxWidth: "100%", paddingRight: 28 }} value={line.sku} disabled={linesLocked} onChange={(event) => setItem(line, event.target.value)}>
                        <option value="">New Inventory item, created on receipt</option>
                        {inventory.map((option) => (
                          <option key={option.sku} value={option.sku}>
                            {option.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                  </div>
                );
              })}
            </div>
          </div>
          {!linesLocked && (
            <div>
              <Button variant="secondary" size="sm" icon="plus" onClick={() => {
                setLines((current) => [...current, blank(current.at(-1)?.purpose)]);
                setDirty(true);
              }}>
                Add part
              </Button>
            </div>
          )}
          {linesLocked && !finished && (
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              Lines are fixed once goods arrive against the order, so it stays a true record of what was asked for.
            </span>
          )}
        </Panel>

        <div className="flex min-w-0 flex-col gap-3.5">
          <Panel title="Supplier" icon="truck">
            <select style={SELECT} value={supplierRef} disabled={linesLocked} onChange={(event) => {
              setSupplierRef(event.target.value);
              setDirty(true);
            }}>
              <option value="">Pick a supplier</option>
              {suppliers.map((entry) => (
                <option key={entry.ref} value={entry.ref} disabled={!entry.active}>
                  {entry.name}
                  {entry.active ? "" : " (no longer used)"}
                </option>
              ))}
            </select>
            {supplier && (
              <span style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
                {[supplier.contactPerson, supplier.phone, supplier.terms && `Terms: ${supplier.terms}`].filter(Boolean).join(" · ") || "No contact details yet."}
                {priceBook.length > 0 && ` · ${priceBook.length} parts in their price book`}
              </span>
            )}
          </Panel>
          <Panel title="Details" icon="calendar">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Request date" hint="When the parts were asked for.">
                <input style={INPUT} type="date" max={deliveryDate || todayKey} value={requestDate} disabled={finished} onChange={(event) => {
                  setRequestDate(event.target.value);
                  setDirty(true);
                }} />
              </Field>
              <Field label="Delivery date" required={!finished} hint="When the parts arrived.">
                {finished || received ? (
                  <span style={{ ...INPUT, display: "block", background: "var(--surface-inset)" }}>{order?.deliveryDay ?? "—"}</span>
                ) : (
                  <input style={INPUT} type="date" min={requestDate || undefined} max={todayKey} value={deliveryDate} onChange={(event) => {
                    setDeliveryDate(event.target.value);
                    setDirty(true);
                  }} />
                )}
              </Field>
            </div>
            {!finished && (
              <>
                <Field
                  label="PO No."
                  required={inventoryEnabled}
                  hint={inventoryEnabled ? "From the PO booklet. Costing and every batch these parts open carry it." : "From the PO booklet."}
                >
                  <input style={INPUT} value={poNumber} maxLength={PO_NUMBER_MAX} placeholder="37345" onChange={(event) => setPoNumber(event.target.value)} />
                </Field>
                <Field label="Their receipt or invoice No." hint="Used to warn if the same receipt is entered twice.">
                  <input style={INPUT} value={receiptNo} maxLength={40} onChange={(event) => setReceiptNo(event.target.value)} />
                </Field>
              </>
            )}
            <Field label="Notes">
              <textarea rows={3} maxLength={600} style={{ ...INPUT, resize: "vertical" }} value={notes} disabled={finished} onChange={(event) => {
                setNotes(event.target.value);
                setDirty(true);
              }} />
            </Field>
            {order && order.receipts.length > 0 && (
              <div className="flex flex-col gap-1">
                <span style={{ fontSize: "11.5px", fontWeight: 600 }}>Into stock on</span>
                {order.receipts.map((receipt) => (
                  <Link key={receipt.ref} href={`/suppliers/receipts/${receipt.ref}`} style={{ fontSize: "12px", color: "var(--text-accent)" }}>
                    {receipt.ref} · {receipt.day}
                    {receipt.receiptNo ? ` · No. ${receipt.receiptNo}` : ""}
                  </Link>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
