"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal, Notice } from "@/components/forms/form-kit";
import { Button, SearchInput } from "@/components/ui";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { clientPath, recordMatches, type ClientDocType } from "@/lib/finance-clients";
import type { CustomerRow, ReceivablesTotals } from "@/lib/finance-client-rows";
import { DocTag, LIST_MONEY, LIST_SUB, LIST_TD, LIST_TH, LIST_TOTAL, ListTable, ViewChips } from "./client-sheet";
import { InvoiceModal } from "./lazy";
import { StatTiles, type StatTile } from "./stat-tiles";
import { useClientSearch } from "./use-client-search";
import type { CustomerOption, FeeRule, MoneyAccountSummary, UninvoicedJob } from "@/types";

type View = "owing" | "all";

export interface ReceivablesPanelProps {
  /** One line per customer, worked out on the server from every invoice. */
  rows: CustomerRow[];
  totals: ReceivablesTotals;
  accounts: MoneyAccountSummary[];
  customers: CustomerOption[];
  jobs: UninvoicedJob[];
  numbers: string[];
  /** Each customer's one document (DR, CSI or SI), by client key. */
  docTypes: Record<string, ClientDocType | null>;
  feeRules: FeeRule[];
  today: string;
  userName: string;
}

/**
 * The Accounts Receivable tab: every customer with what was billed, what came
 * in and what is still owed. Each customer opens their own page with every
 * invoice and every collection on it. The invoices themselves are not sent
 * here: a search through them runs on the server.
 */
export function ReceivablesPanel({ rows: all, totals, accounts, customers, jobs, numbers, docTypes, feeRules, today, userName }: ReceivablesPanelProps) {
  const router = useRouter();
  const [view, setView] = useState<View>("owing");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [fromJob, setFromJob] = useState<UninvoicedJob | null>(null);
  const [choosingJob, setChoosingJob] = useState(false);
  const [opening, startNavigation] = useTransition();
  const search = useClientSearch("receivables", query);

  const active = accounts.filter((account) => account.active);
  const { outstanding, late, over90, needFollowUp } = totals;
  const tiles: StatTile[] = [
    { label: `Total receivable · ${outstanding.count} ${outstanding.count === 1 ? "invoice" : "invoices"}`, value: formatMoney(outstanding.cents), icon: "inbox", tone: "accent" },
    { label: `61-90 days · ${late.count}`, value: formatMoney(late.cents), icon: "clock" },
    { label: `90+ days · ${over90.count}`, value: formatMoney(over90.cents), icon: "alert-triangle", tone: over90.count > 0 ? "alert" : "plain" },
    { label: "90+ without required follow-up", value: String(needFollowUp), icon: "circle-alert", tone: needFollowUp > 0 ? "alert" : "plain" },
  ];

  const owing = all.filter((row) => row.outstandingCents > 0);
  const searching = query.trim() !== "";
  const shown = (view === "owing" ? owing : all).filter(
    (row) => recordMatches([row.name, row.ref], query) || (search.keys?.has(row.key) ?? false),
  );
  const total = (pick: (row: CustomerRow) => number) => shown.reduce((cents, row) => cents + pick(row), 0);

  const openClient = (key: string) => startNavigation(() => router.push(clientPath("receivables", key)));
  /** A saved invoice opens on its customer's page; the Finance page sends it there. */
  const openInvoice = (ref: string) =>
    startNavigation(() => router.push(`/finance?tab=receivables&invoice=${encodeURIComponent(ref)}`));

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewChips
            label="Which customers"
            value={view}
            onChange={setView}
            views={[
              { id: "owing", label: "With balance", count: owing.length },
              { id: "all", label: "All customers", count: all.length },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput placeholder="Search customer, SI, DR, plate, PO, cheque, OR..." value={query} onChange={setQuery} width={280} />
            {jobs.length > 0 && (
              <Button variant="secondary" icon="wrench" onClick={() => setChoosingJob(true)}>
                From a job order ({jobs.length})
              </Button>
            )}
            <Button icon="plus" onClick={() => setAdding(true)}>
              New invoice
            </Button>
          </div>
        </div>

        <StatTiles tiles={tiles} />

        {needFollowUp > 0 && (
          <Notice tone="error">
            <strong>
              {needFollowUp === 1 ? "1 receivable over 90 days is" : `${needFollowUp} receivables over 90 days are`} missing the
              follow-up the control requires.
            </strong>{" "}
            Open the customer, then each marked invoice, and record the reason, remarks, who is responsible, the last and next action, and the
            next follow-up date.
          </Notice>
        )}
        {jobs.length > 0 && (
          <Notice tone="warning">
            <strong>
              {jobs.length === 1 ? "1 completed job order has" : `${jobs.length} completed job orders have`} no invoice yet.
            </strong>{" "}
            Finished work is not a sale or a receivable until it is invoiced.{" "}
            <button
              type="button"
              onClick={() => setChoosingJob(true)}
              style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}
            >
              Invoice them
            </button>
          </Notice>
        )}

        <ListTable
          minWidth={1180}
          head={
            <tr>
              <th style={LIST_TH}>Customer</th>
              <th style={LIST_TH}>Document</th>
              <th style={LIST_TH}>Invoices</th>
              <th style={LIST_TH}>Last invoice</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Billed</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Collected</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>2307</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Balance</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>61-90 days</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>90+ days</th>
              <th style={LIST_TH}>Follow-up</th>
            </tr>
          }
        >
          {shown.map((row) => (
            <tr
              key={row.key}
              tabIndex={0}
              aria-busy={opening}
              onClick={() => openClient(row.key)}
              onKeyDown={(event) => {
                if (event.key === "Enter") openClient(row.key);
              }}
              style={{ cursor: "pointer" }}
              className="hover:bg-[var(--surface-active)]"
              title={`Open ${row.name}`}
            >
              <td style={LIST_TD}>
                <strong>{row.name}</strong>
                {row.ref && <span style={{ ...LIST_SUB, fontFamily: "var(--font-mono)" }}>{row.ref}</span>}
              </td>
              <td style={LIST_TD}>
                <DocTag type={docTypes[row.key] ?? null} />
              </td>
              <td style={LIST_TD}>{row.count}</td>
              <td style={{ ...LIST_TD, whiteSpace: "nowrap" }}>{row.lastDate ? formatQuoteDay(row.lastDate) : "—"}</td>
              <td style={LIST_MONEY}>{formatMoney(row.billedCents)}</td>
              <td style={LIST_MONEY}>{formatMoney(row.collectedCents)}</td>
              <td style={LIST_MONEY}>{row.form2307Cents ? formatMoney(row.form2307Cents) : "—"}</td>
              <td style={{ ...LIST_MONEY, fontWeight: 700 }}>{formatMoney(row.outstandingCents)}</td>
              <td style={{ ...LIST_MONEY, color: row.lateCents ? "var(--status-warning)" : undefined }}>{row.lateCents ? formatMoney(row.lateCents) : "—"}</td>
              <td style={{ ...LIST_MONEY, color: row.over90Cents ? "var(--status-negative)" : undefined, fontWeight: row.over90Cents ? 700 : 400 }}>
                {row.over90Cents ? formatMoney(row.over90Cents) : "—"}
              </td>
              <td style={{ ...LIST_TD, color: row.needFollowUp ? "var(--status-negative)" : "var(--text-muted)", fontWeight: row.needFollowUp ? 700 : 400 }}>
                {row.needFollowUp ? `${row.needFollowUp} needed` : "—"}
              </td>
            </tr>
          ))}
          {shown.length > 0 ? (
            <tr>
              <td colSpan={2} style={LIST_TOTAL}>Total · {shown.length} {shown.length === 1 ? "customer" : "customers"}</td>
              <td style={LIST_TOTAL}>{total((row) => row.count)}</td>
              <td style={LIST_TOTAL} />
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.billedCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.collectedCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.form2307Cents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.outstandingCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.lateCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.over90Cents))}</td>
              <td style={LIST_TOTAL} />
            </tr>
          ) : (
            <tr>
              <td colSpan={11} style={{ ...LIST_TD, padding: "26px 10px", textAlign: "center", color: "var(--text-muted)" }}>
                {search.searching
                  ? "Searching the invoices…"
                  : searching
                  ? `No customer or invoice matches “${query.trim()}”.`
                  : !totals.any
                    ? "No invoices yet. Every sale is an invoice: invoice completed job orders, and enter cash sales as invoices collected in full."
                    : "Nothing is owed. Every invoice is collected."}
              </td>
            </tr>
          )}
        </ListTable>
      </div>

      {(adding || fromJob) && (
        <InvoiceModal
          invoice={null}
          job={fromJob}
          customers={customers}
          accounts={active}
          feeRules={feeRules}
          numbers={numbers}
          docTypes={docTypes}
          today={today}
          defaultPerson={userName}
          onClose={() => {
            setAdding(false);
            setFromJob(null);
          }}
          onSaved={(ref) => {
            setAdding(false);
            setFromJob(null);
            openInvoice(ref);
          }}
        />
      )}
      {choosingJob && (
        <Modal title="Completed job orders with no invoice" icon="wrench" width={620} onClose={() => setChoosingJob(false)}>
          <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
            Each is finished work at the price the customer approved. Invoice it to count it as a sale and track what is owed.
          </span>
          <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
            {jobs.map((job) => (
              <div key={job.ref} className="flex items-center gap-3" style={{ padding: "9px 12px", borderBottom: "1px solid var(--gray-50)" }}>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span style={{ fontSize: "12.5px", fontWeight: 600 }}>{job.customerName}</span>
                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    {job.ref}
                    {job.vehicle ? ` · ${job.vehicle}` : ""} · approved {formatQuoteDay(job.approvedDate)}
                  </span>
                </span>
                <span style={{ fontSize: "12.5px", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{formatMoney(job.approvedTotalCents)}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setChoosingJob(false);
                    setFromJob(job);
                  }}
                >
                  Invoice
                </Button>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
