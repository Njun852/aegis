"use client";

import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition } from "react";
import { recordJobPurchaseAction } from "@/app/actions/costing";
import { LessInput } from "@/components/costing/less-input";
import { CELL, ColumnLabel, Field, INPUT, Modal, NUMBER_CELL, Notice } from "@/components/forms/form-kit";
import { MatchList, matchKeys } from "@/components/forms/match-list";
import { useToast } from "@/components/layout/toast-provider";
import { Button, Icon } from "@/components/ui";
import { PO_NUMBER_MAX } from "@/lib/inventory";
import { discountInput, lineTotal, netCost, readDiscount } from "@/lib/purchasing";
import { amountInput, formatAmount, formatPeso, newLineId, parseAmount } from "@/lib/quotations";
import type { JobCosting, JobPurchaseInput } from "@/types";

interface FillLine {
  id: string;
  /** Null for a part the job order does not list. */
  jobLineId: string | null;
  description: string;
  unit: string;
  qtyText: string;
  costText: string;
  lessText: string;
  /** "quoted 1,000.00", for comparing with what it really cost. */
  quoted: string;
}

const GRID =
  "grid items-center gap-2 grid-cols-3 sm:grid-cols-[minmax(0,1fr)_60px_100px_104px_96px_24px]";

const MAX_SUPPLIER_MATCHES = 6;

/** Quantity as typed: whole or up to two decimals, as a job order counts. Null when it is not one. */
function parseQty(text: string): number | null {
  const value = text.trim();
  return /^\d+(\.\d{1,2})?$/.test(value) && Number(value) > 0 ? Number(value) : null;
}

/**
 * What was bought for a job, one supplier invoice at a time. The parts are
 * already there from the job order: give the supplier and paper numbers once,
 * type what each cost, and leave blank the ones from another supplier.
 */
export function FillModal({
  job,
  suppliers,
  todayKey,
  onClose,
}: {
  job: JobCosting;
  /** Names of the suppliers on file. A new name is added when saved. */
  suppliers: string[];
  todayKey: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [lines, setLines] = useState<FillLine[]>(() =>
    job.rows
      .filter((row) => row.lineId && row.outstandingQty > 0)
      .map((row) => ({
        id: row.key,
        jobLineId: row.lineId,
        description: row.description,
        unit: row.unit,
        qtyText: String(row.outstandingQty),
        // What was typed on the job order before is kept; a quoted cost is only a hint.
        costText: amountInput(row.typedListCents),
        lessText: discountInput(row.typedDiscount),
        quoted: row.quotedUnitCents === null ? "" : `quoted ${formatAmount(row.quotedUnitCents)}`,
      })),
  );
  const typed = [...new Set(job.rows.filter((row) => row.outstandingQty > 0).map((row) => row.typedSupplier).filter(Boolean))];
  const [supplier, setSupplier] = useState(typed.length === 1 ? typed[0] : "");
  const quotedPos = [...new Set(job.rows.filter((row) => row.outstandingQty > 0).map((row) => row.po).filter(Boolean))];
  const [poNumber, setPoNumber] = useState(quotedPos.length === 1 ? quotedPos[0] : "");
  const [receiptNo, setReceiptNo] = useState("");
  const [date, setDate] = useState(todayKey);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => {
    const term = supplier.trim().toLowerCase();
    if (!open || suppliers.some((name) => name.toLowerCase() === term)) return [];
    return suppliers.filter((name) => name.toLowerCase().includes(term)).slice(0, MAX_SUPPLIER_MATCHES);
  }, [open, supplier, suppliers]);
  const isNew = supplier.trim() !== "" && !suppliers.some((name) => name.toLowerCase() === supplier.trim().toLowerCase());
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (index: number) => {
    setSupplier(matches[index]);
    close();
  };
  const keys = matchKeys({ count: matches.length, active, setActive, onPick: pick, onClose: close });

  const change = (id: string, patch: Partial<FillLine>) =>
    setLines((current) => current.map((line) => (line.id === id ? { ...line, ...patch } : line)));

  /** A line with no cost typed is left for another supplier. */
  const used = lines.filter((line) => line.costText.trim() !== "");
  const totalOf = (line: FillLine): number | null => {
    const qty = parseQty(line.qtyText);
    const list = parseAmount(line.costText);
    if (qty === null || typeof list !== "number") return null;
    const discount = readDiscount(list, line.lessText);
    return discount === undefined ? null : lineTotal({ qty, unitCostCents: netCost(list, discount) });
  };
  const total = used.reduce((sum, line) => sum + (totalOf(line) ?? 0), 0);

  const readInput = (): JobPurchaseInput | string => {
    if (!supplier.trim()) return "Say which supplier it was bought from.";
    if (used.length === 0) return "Type what at least one part cost.";
    const out: JobPurchaseInput["lines"] = [];
    for (const line of used) {
      const name = line.description.trim();
      if (!name) return "Name the part that is not on the job order.";
      const qty = parseQty(line.qtyText);
      if (qty === null) return `${name}: the quantity is not a number above zero.`;
      const listCents = parseAmount(line.costText);
      if (typeof listCents !== "number" || listCents <= 0) return `${name}: write the cost as an amount, like 1,250.00.`;
      if (readDiscount(listCents, line.lessText) === undefined) {
        return `${name}: write the discount as an amount off each, like 22.32, or a percentage, like 5%. It must be below the price.`;
      }
      out.push({ jobLineId: line.jobLineId, description: name, unit: line.unit, qty, listCents, less: line.lessText });
    }
    return { supplierName: supplier, poNumber, receiptNo, date, lines: out };
  };

  const save = (confirmDuplicate = false) => {
    const input = readInput();
    if (typeof input === "string") {
      setError(input);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await recordJobPurchaseAction(job.jobOrderRef, input, confirmDuplicate);
      if (!result.ok) {
        if ("duplicateOf" in result) {
          if (window.confirm(`${result.error} Is this more from the same invoice?`)) save(true);
          return;
        }
        setError(result.error);
        return;
      }
      toast({
        tone: "success",
        title: `${input.lines.length} ${input.lines.length === 1 ? "part" : "parts"} saved`,
        description: result.addedSupplier ? `${result.addedSupplier} was added to Suppliers.` : undefined,
        key: "costing-fill",
      });
      router.refresh();
      onClose();
    });
  };

  return (
    <Modal
      title={["Parts bought", job.jobOrderRef, [job.makeModel, job.plate].filter(Boolean).join(" / ")].filter(Boolean).join(" · ")}
      icon="package"
      width={760}
      onClose={onClose}
      footer={
        <>
          <span style={{ marginRight: "auto", fontSize: "12.5px", fontVariantNumeric: "tabular-nums" }}>
            <span style={{ color: "var(--text-muted)" }}>
              {used.length} of {lines.length} parts ·{" "}
            </span>
            <strong>{formatPeso(total)}</strong>
          </span>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Close
          </Button>
          <Button icon="check" onClick={() => save()} disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[minmax(0,1.6fr)_1fr_1fr_1fr]">
        <Field label="Supplier" required hint={isNew ? "New: added to Suppliers when saved." : undefined} className="relative max-sm:col-span-2">
          <input
            style={INPUT}
            value={supplier}
            maxLength={120}
            autoComplete="off"
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={listId}
            onChange={(event) => {
              setSupplier(event.target.value);
              setOpen(true);
              setActive(-1);
            }}
            onFocus={() => setOpen(true)}
            onBlur={close}
            onKeyDown={keys}
          />
          <MatchList
            id={listId}
            label="Suppliers on file"
            options={matches.map((name) => ({ key: name, icon: "truck", title: name }))}
            active={active}
            onHover={setActive}
            onPick={pick}
          />
        </Field>
        <Field label="PO No.">
          <input style={INPUT} value={poNumber} maxLength={PO_NUMBER_MAX} placeholder="37345" onChange={(event) => setPoNumber(event.target.value)} />
        </Field>
        <Field label="Invoice No.">
          <input style={INPUT} value={receiptNo} maxLength={40} onChange={(event) => setReceiptNo(event.target.value)} />
        </Field>
        <Field label="Date">
          <input style={INPUT} type="date" max={todayKey} value={date} onChange={(event) => setDate(event.target.value)} />
        </Field>
      </div>

      <div className="flex flex-col gap-2">
        <div className={`${GRID} max-sm:!hidden`} style={{ paddingBottom: 6, borderBottom: "1px solid var(--border-subtle)" }}>
          <ColumnLabel>Part</ColumnLabel>
          <ColumnLabel align="right">Qty</ColumnLabel>
          <ColumnLabel align="right">Cost each</ColumnLabel>
          <ColumnLabel align="right">Less each</ColumnLabel>
          <ColumnLabel align="right">Total</ColumnLabel>
          <span />
        </div>
        {lines.map((line) => {
          const sum = totalOf(line);
          return (
            <div key={line.id} className={GRID}>
              <span className="flex min-w-0 items-center gap-1.5 max-sm:col-span-full">
                {line.jobLineId ? (
                  <span style={{ fontSize: "12.5px", fontWeight: 600, overflowWrap: "anywhere" }}>{line.description}</span>
                ) : (
                  <input style={CELL} value={line.description} maxLength={160} placeholder="Part not on the job order" aria-label="Part not on the job order" onChange={(event) => change(line.id, { description: event.target.value })} />
                )}
                {line.jobLineId ? (
                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{[line.unit, line.quoted].filter(Boolean).join(" · ")}</span>
                ) : (
                  <input style={{ ...CELL, width: 56, flex: "0 0 auto" }} value={line.unit} maxLength={20} placeholder="PC" aria-label="Unit" onChange={(event) => change(line.id, { unit: event.target.value })} />
                )}
              </span>
              <input style={NUMBER_CELL} inputMode="decimal" value={line.qtyText} aria-label={`Quantity of ${line.description || "the part"}`} onChange={(event) => change(line.id, { qtyText: event.target.value })} />
              <input style={NUMBER_CELL} inputMode="decimal" value={line.costText} placeholder="0.00" aria-label={`Cost of each ${line.description || "part"}`} onChange={(event) => change(line.id, { costText: event.target.value })} />
              <LessInput value={line.lessText} label={line.description || "the part"} onChange={(lessText) => change(line.id, { lessText })} />
              <span className="max-sm:!hidden" style={{ fontSize: "12.5px", textAlign: "right", fontVariantNumeric: "tabular-nums", color: sum === null ? "var(--text-muted)" : undefined }}>
                {sum === null ? "—" : formatAmount(sum)}
              </span>
              {line.jobLineId ? (
                <span className="max-sm:!hidden" />
              ) : (
                <button type="button" aria-label="Remove" onClick={() => setLines((current) => current.filter((entry) => entry.id !== line.id))} style={{ border: "none", background: "none", padding: 0, cursor: "pointer", color: "var(--text-muted)" }}>
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          );
        })}
        {lines.length === 0 && (
          <span style={{ fontSize: "12.5px", color: "var(--text-muted)" }}>Every part on this job order has its purchase entered.</span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="secondary"
          size="sm"
          icon="plus"
          onClick={() =>
            setLines((current) => [
              ...current,
              { id: newLineId(), jobLineId: null, description: "", unit: "", qtyText: "1", costText: "", lessText: "", quoted: "" },
            ])
          }
        >
          Add a part not listed
        </Button>
        <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>Leave the cost blank for parts bought from another supplier, then enter those next.</span>
      </div>
    </Modal>
  );
}
