"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Badge } from "@/components/ui";
import type { BadgeTone } from "@/components/ui";
import { STATUS_LABEL, jobStage, monthLabel, type JobStage } from "@/lib/costing";
import { descriptionKey, formatAmount, formatPeso } from "@/lib/quotations";
import { CARD, Chip, Td, Th } from "./records-panel";
import type { CostingStatus, JobCosting, JobCostingRow } from "@/types";

const TONE: Record<CostingStatus, BadgeTone> = {
  matched: "positive",
  quantity: "warning",
  "no-purchase": "neutral",
  "not-on-dr": "warning",
};

const STAGES: { key: JobStage | "all"; label: string }[] = [
  { key: "all", label: "All jobs" },
  { key: "fill", label: "Not bought yet" },
  { key: "check", label: "Check" },
  { key: "done", label: "Done" },
];

function matchesSearch(job: JobCosting, text: string): boolean {
  const term = text.trim().toLowerCase();
  if (!term) return true;
  const key = term.replace(/[^a-z0-9]/g, "");
  return (
    (key !== "" && job.plate.toLowerCase().replace(/[^a-z0-9]/g, "").includes(key)) ||
    job.drNos.some((no) => no.toLowerCase().includes(term)) ||
    [job.jobOrderRef, job.customer, job.makeModel].some((value) => value.toLowerCase().includes(term)) ||
    job.rows.some(
      (row) =>
        row.description.toLowerCase().includes(term) ||
        row.purchases.some((purchase) =>
          [purchase.supplierName, purchase.poNumber, purchase.receiptNo].some((value) => value.toLowerCase().includes(term)),
        ),
    )
  );
}

/**
 * Every job order's parts, there from the moment it is made, newest first:
 * what each cost against what the DR charges for it.
 */
export function JobsPanel({
  jobs,
  search,
  month,
  quotesEnabled,
}: {
  jobs: JobCosting[];
  search: string;
  month: string;
  quotesEnabled: boolean;
}) {
  const [stage, setStage] = useState<JobStage | "all">("all");
  const found = useMemo(() => jobs.filter((job) => matchesSearch(job, search)), [jobs, search]);
  const visible = found.filter((job) => stage === "all" || jobStage(job) === stage);

  return (
    <>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Jobs shown">
        {STAGES.map(({ key, label }) => (
          <Chip
            key={key}
            label={label}
            count={key === "all" ? found.length : found.filter((job) => jobStage(job) === key).length}
            active={stage === key}
            onClick={() => setStage(key)}
          />
        ))}
      </div>

      {visible.map((job) => (
        <JobCard key={job.jobOrderRef} job={job} quotesEnabled={quotesEnabled} />
      ))}
      {visible.length === 0 && (
        <section style={{ ...CARD, padding: "30px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)" }}>
          {jobs.length === 0 ? `No job orders with parts in ${monthLabel(month)}.` : "No jobs match."}
        </section>
      )}
    </>
  );
}

function JobCard({ job, quotesEnabled }: { job: JobCosting; quotesEnabled: boolean }) {
  const vehicle = [job.makeModel, job.plate].filter(Boolean).join(" / ");
  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5">
          <span style={{ fontSize: "13px", fontWeight: 700, color: job.drNos.length ? undefined : "var(--status-warning)" }}>
            {job.drNos.length ? `DR ${job.drNos.join(", ")}` : "No DR yet"}
          </span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span style={{ fontSize: "13px", fontWeight: 700 }}>{[job.customer || "No name", vehicle].filter(Boolean).join(" · ")}</span>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              {quotesEnabled ? (
                <Link href={`/quotations/jobs/${encodeURIComponent(job.jobOrderRef)}`} style={{ color: "var(--text-accent)", textDecoration: "none" }}>
                  {job.jobOrderRef}
                </Link>
              ) : (
                job.jobOrderRef
              )}{" "}
              · {job.day}
            </span>
          </span>
          {job.cancelled && <Badge tone="negative">Job cancelled</Badge>}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1" style={{ fontVariantNumeric: "tabular-nums" }}>
          <Figure label={job.estimated ? "Cost (part quoted)" : "Cost"} value={formatPeso(job.costCents)} />
          <Figure label="Charged" value={formatPeso(job.chargedCents)} />
          <Figure
            label={job.discountCents > 0 ? `Profit before ${formatPeso(job.discountCents)} discount` : "Profit on parts"}
            value={job.profitCents === null ? "—" : `${job.estimated ? "about " : ""}${formatPeso(job.profitCents)}`}
            title={job.profitCents === null ? "A part here has no cost yet" : undefined}
            negative={(job.profitCents ?? 0) < 0}
          />
        </div>
      </div>

      <div className="overflow-x-auto">
        <table style={{ width: "100%", minWidth: 620, borderCollapse: "collapse", fontSize: "12.5px", fontVariantNumeric: "tabular-nums" }}>
          <thead>
            <tr style={{ color: "var(--text-muted)", fontSize: "11px" }}>
              <Th>Part</Th>
              <Th right>Bought</Th>
              <Th right>On DR</Th>
              <Th right>Cost</Th>
              <Th right>Charged</Th>
              <Th right>Status</Th>
            </tr>
          </thead>
          <tbody>
            {job.rows.map((row) => (
              <Row key={row.key} row={row} cancelled={job.cancelled} />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Row({ row, cancelled }: { row: JobCostingRow; cancelled: boolean }) {
  return (
    <tr style={{ borderTop: "1px solid var(--border-subtle)", verticalAlign: "top" }}>
      <Td>
        <span style={{ fontWeight: 600 }}>{row.description}</span>
        {row.stock && (
          <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>
            {[`${row.stock.qty} from stock`, row.stock.supplier, row.stock.poNumber && `PO ${row.stock.poNumber}`].filter(Boolean).join(" · ")}
          </span>
        )}
        {row.po && row.suppliedQty === 0 && (
          <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>
            {[`PO ${row.po}`, row.typedSupplier, "from the quotation"].filter(Boolean).join(" · ")}
          </span>
        )}
        {row.purchases.map((purchase) => (
          <span key={`${purchase.receiptRef}:${purchase.receiptLineId}`} style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>
            {[
              // Named only when the supplier's wording is not the DR's.
              row.lineId && descriptionKey(purchase.description) !== descriptionKey(row.description) ? `“${purchase.description}”` : null,
              `${purchase.qty} from ${purchase.supplierName}`,
              purchase.poNumber && `PO ${purchase.poNumber}`,
              purchase.receiptNo && `Inv. ${purchase.receiptNo}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        ))}
      </Td>
      <Td right muted={row.suppliedQty === 0}>
        {row.suppliedQty || "—"}
      </Td>
      <Td right muted={row.chargedQty === null}>
        {row.chargedQty ?? "—"}
      </Td>
      <Td right>
        {row.cost ? formatAmount(row.cost.cents) : "—"}
        {row.cost?.source === "quoted" && !row.po && <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>quoted</span>}
        {row.cost?.source === "bought" && row.purchases.length === 0 && (
          <span style={{ display: "block", fontSize: "11px", color: "var(--text-muted)" }}>job order</span>
        )}
      </Td>
      <Td right muted={row.chargedCents === null}>
        {row.chargedCents === null ? "—" : formatAmount(row.chargedCents)}
      </Td>
      <Td right>
        <Badge tone={cancelled ? "neutral" : TONE[row.status]}>{STATUS_LABEL[row.status]}</Badge>
      </Td>
    </tr>
  );
}

function Figure({ label, value, title, negative }: { label: string; value: string; title?: string; negative?: boolean }) {
  return (
    <span className="flex flex-col items-end leading-tight" title={title}>
      <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{label}</span>
      <span style={{ fontSize: "13px", fontWeight: 700, color: negative ? "var(--status-negative)" : undefined }}>{value}</span>
    </span>
  );
}
