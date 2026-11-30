"use client";

import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import { SOURCE_LABEL, USE_LABEL, monthLabel, vehicleLabel, waitsForDr, type UseFilter } from "@/lib/costing";
import { discountLabel } from "@/lib/purchasing";
import { formatAmount, formatPeso } from "@/lib/quotations";
import type { CostingRecord } from "@/types";

export const CARD: CSSProperties = {
  background: "var(--surface-card)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-card)",
  padding: 12,
  display: "flex",
  flexDirection: "column",
  gap: 10,
  minWidth: 0,
};

export function Chip({ label, count, active, onClick }: { label: string; count?: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "7px",
        height: 30,
        padding: "0 12px",
        borderRadius: "var(--radius-pill)",
        border: `1px solid ${active ? "var(--blue-200)" : "var(--border-default)"}`,
        cursor: "pointer",
        fontFamily: "var(--font-body)",
        fontSize: "12px",
        fontWeight: active ? 700 : 500,
        color: active ? "var(--blue-600)" : "var(--text-primary)",
        background: active ? "var(--accent-soft)" : "var(--surface-card)",
      }}
    >
      {label}
      {count !== undefined && <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--text-muted)" }}>{count}</span>}
    </button>
  );
}

const USES: UseFilter[] = ["all", "job", "stock", "shop", "no-dr"];

/** The old costing sheet, one row per part, in its own columns. */
export function RecordsPanel({
  records,
  total,
  noDr,
  use,
  onUse,
  month,
  suppliersEnabled,
  quotesEnabled,
}: {
  records: CostingRecord[];
  /** All of the month's parts, before the filters. */
  total: number;
  noDr: number;
  use: UseFilter;
  onUse: (use: UseFilter) => void;
  month: string;
  suppliersEnabled: boolean;
  quotesEnabled: boolean;
}) {
  // Not over everything: a part bought for stock and later used on a job would count twice.
  const sum = use === "all" ? null : records.reduce((cents, record) => cents + (record.totalCents ?? 0), 0);
  const link = { color: "var(--text-accent)", textDecoration: "none" } as const;

  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="What it was for">
        {USES.map((entry) => (
          <Chip
            key={entry}
            label={entry === "all" ? "All" : entry === "no-dr" ? "No DR yet" : USE_LABEL[entry]}
            count={entry === "all" ? total : entry === "no-dr" ? noDr : undefined}
            active={use === entry}
            onClick={() => onUse(entry)}
          />
        ))}
        <span className="ml-auto" style={{ fontSize: "12px", fontVariantNumeric: "tabular-nums" }}>
          <span style={{ color: "var(--text-muted)" }}>
            {records.length} of {total} parts{sum === null ? "" : " · "}
          </span>
          {sum !== null && <span style={{ fontWeight: 700 }}>{formatPeso(sum)}</span>}
        </span>
      </div>

      {records.length === 0 ? (
        <div style={{ padding: "30px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)", textWrap: "pretty" }}>
          {total === 0 ? `Nothing in ${monthLabel(month)} yet. Make a job order and its parts show here.` : "No parts match."}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table style={{ width: "100%", minWidth: 1120, borderCollapse: "collapse", fontSize: "12px", fontVariantNumeric: "tabular-nums" }}>
            <thead>
              <tr style={{ color: "var(--text-muted)", fontSize: "11px" }}>
                <Th>Date</Th>
                <Th>PO No.</Th>
                <Th>Supplier</Th>
                <Th>Inv. No.</Th>
                <Th>Description</Th>
                <Th right>Qty</Th>
                <Th>Unit</Th>
                <Th right>Cost</Th>
                <Th right>Total</Th>
                <Th>Vehicle</Th>
                <Th>Charge to</Th>
                <Th>DR No.</Th>
              </tr>
            </thead>
            <tbody>
              {records.map((record) => (
                <tr key={record.key} style={{ borderTop: "1px solid var(--border-subtle)", verticalAlign: "top" }}>
                  <Td nowrap>{record.day}</Td>
                  <Td nowrap>
                    {suppliersEnabled && record.receiptRef ? (
                      <Link href={`/suppliers/receipts/${encodeURIComponent(record.receiptRef)}`} title={`Open ${record.receiptRef}`} style={link}>
                        {record.poNumber || record.receiptRef}
                      </Link>
                    ) : (
                      record.poNumber || record.receiptRef
                    )}
                  </Td>
                  <Td>
                    {record.supplierName}
                    {record.source !== "invoice" && record.source !== "quotation" && record.source !== "typed" && (
                      <span style={{ display: "block", fontSize: "11px", color: record.source === "stock" ? "var(--text-muted)" : "var(--status-warning)" }}>
                        {record.source === "stock" ? "From stock" : record.poNumber ? "No cost yet" : "Not bought yet"}
                      </span>
                    )}
                  </Td>
                  <Td nowrap>{record.receiptNo}</Td>
                  <Td strong>{record.description}</Td>
                  <Td right>{record.qty}</Td>
                  <Td>{record.unit}</Td>
                  <Td right>
                    {record.unitCostCents === null ? "—" : formatAmount(record.unitCostCents)}
                    {record.source === "quoted" && (
                      <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>{SOURCE_LABEL[record.source].toLowerCase()}</span>
                    )}
                    {record.discount && <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>{discountLabel(record.discount)}</span>}
                  </Td>
                  <Td right strong>
                    {record.totalCents === null ? "—" : formatAmount(record.totalCents)}
                  </Td>
                  <Td muted={record.use !== "job"}>{vehicleLabel(record)}</Td>
                  <Td>
                    {record.chargeTo}
                    {record.jobCancelled && <span style={{ display: "block", fontSize: "11px", color: "var(--status-negative)" }}>Job cancelled</span>}
                  </Td>
                  <Td nowrap>
                    {record.drNos.length > 0 ? record.drNos.join(", ") : waitsForDr(record) && <span style={{ color: "var(--status-warning)" }}>No DR yet</span>}
                    {record.jobOrderRef && (
                      <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>
                        {quotesEnabled ? (
                          <Link href={`/quotations/jobs/${encodeURIComponent(record.jobOrderRef)}`} style={link}>
                            {record.jobOrderRef}
                          </Link>
                        ) : (
                          record.jobOrderRef
                        )}
                        {!record.jobLineId && " · not on DR"}
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return <th style={{ padding: "6px 10px 8px 0", fontWeight: 600, textAlign: right ? "right" : "left", whiteSpace: "nowrap" }}>{children}</th>;
}

export function Td({
  children,
  right,
  strong,
  muted,
  nowrap,
}: {
  children?: ReactNode;
  right?: boolean;
  strong?: boolean;
  muted?: boolean;
  nowrap?: boolean;
}) {
  return (
    <td
      style={{
        padding: "8px 10px 8px 0",
        textAlign: right ? "right" : "left",
        fontWeight: strong ? 600 : 400,
        color: muted ? "var(--text-muted)" : "var(--text-primary)",
        whiteSpace: nowrap || right ? "nowrap" : undefined,
        overflowWrap: "anywhere",
      }}
    >
      {children}
    </td>
  );
}
