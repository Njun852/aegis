"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useTransition } from "react";
import { Modal, Notice } from "@/components/forms/form-kit";
import { Badge, Button, SearchInput } from "@/components/ui";
import { AR_AGING_BUCKETS, paperColumns } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { CollectModal } from "./collect-modal";
import { buildFolders, FolderBar, folderKey, FolderRow, LayoutToggle, recordMatches, useFolderToggle, type CompanyFolder, type FolderLayout } from "./company-folders";
import { InvoiceDrawer } from "./invoice-drawer";
import { InvoiceModal } from "./invoice-modal";
import { StateBadge } from "./bill-badges";
import { StatTiles, type StatTile } from "./stat-tiles";
import type { ArAgingBucket, CustomerOption, FeeRule, InvoiceSummary, MoneyAccountSummary, RecordTrail, UninvoicedJob } from "@/types";

type View = "outstanding" | "paid" | "void";

export interface ReceivablesPanelProps {
  invoices: InvoiceSummary[];
  accounts: MoneyAccountSummary[];
  customers: CustomerOption[];
  jobs: UninvoicedJob[];
  suggestedNumber: string;
  openRef: string | null;
  /** The open invoice's history and attachments. */
  trail: RecordTrail;
  feeRules: FeeRule[];
  isAdmin: boolean;
  today: string;
  userName: string;
}

const TH = {
  padding: "8px 10px",
  fontSize: "var(--text-overline-size)",
  letterSpacing: ".08em",
  textTransform: "uppercase" as const,
  color: "var(--text-muted)",
  fontWeight: 500,
  textAlign: "left" as const,
  whiteSpace: "nowrap" as const,
  borderBottom: "1px solid var(--border-subtle)",
};
const TD = { padding: "9px 10px", fontSize: "12.5px", borderBottom: "1px solid var(--gray-50)", verticalAlign: "top" as const };
const MONEY = { ...TD, textAlign: "right" as const, fontVariantNumeric: "tabular-nums" as const, whiteSpace: "nowrap" as const };

/** Oldest first: the money least likely to come in is what needs looking at. */
const BUCKET_ORDER: ArAgingBucket[] = ["90+", "61-90", "31-60", "0-30"];

const companyOf = (invoice: InvoiceSummary) => folderKey(invoice.customerRef, invoice.customerName);

/** What the search finds an invoice by: who, its numbers and job order, the follow-up, the dates and the amounts. */
const invoiceMatches = (invoice: InvoiceSummary, query: string) =>
  recordMatches(
    [
      invoice.customerName,
      invoice.number,
      invoice.ref,
      invoice.jobOrderRef,
      invoice.drNumber,
      invoice.poNumber,
      invoice.unit,
      ...invoice.payments.flatMap((payment) => [payment.checkNo, payment.orNo]),
      invoice.state === "Paid" ? "Collected" : invoice.state,
      invoice.followUp.responsiblePerson,
      invoice.followUp.remarks,
      invoice.followUp.reasonUnpaid,
      invoice.followUp.nextAction,
      formatQuoteDay(invoice.invoiceDate),
      formatQuoteDay(invoice.dueDate),
      formatMoney(invoice.amountCents),
      formatMoney(invoice.outstandingCents),
    ],
    query,
  );

/**
 * The Accounts Receivable screen: every invoice with money still owed, with
 * who is chasing it and when. A receivable over 90 days without the follow-up
 * the control requires is marked and counted. Invoices are filed in a
 * collapsible folder per customer, oldest first inside each; the List layout
 * groups them by age.
 */
export function ReceivablesPanel({
  invoices,
  accounts,
  customers,
  jobs,
  suggestedNumber,
  openRef,
  trail,
  feeRules,
  isAdmin,
  today,
  userName,
}: ReceivablesPanelProps) {
  const router = useRouter();
  const open = openRef ? invoices.find((invoice) => invoice.ref === openRef) ?? null : null;
  const [view, setView] = useState<View>("outstanding");
  const [layout, setLayout] = useState<FolderLayout>("folders");
  const [query, setQuery] = useState("");
  const expanded = useFolderToggle(open ? companyOf(open) : null);
  const [adding, setAdding] = useState(false);
  /** The company a new invoice was started for, from its folder. */
  const [addingFor, setAddingFor] = useState<{ name: string; ref: string | null } | null>(null);
  const [fromJob, setFromJob] = useState<UninvoicedJob | null>(null);
  const [choosingJob, setChoosingJob] = useState(false);
  const [editing, setEditing] = useState<InvoiceSummary | null>(null);
  const [collecting, setCollecting] = useState<InvoiceSummary | null>(null);
  const [, startNavigation] = useTransition();

  const active = accounts.filter((account) => account.active);
  const outstanding = invoices.filter((invoice) => invoice.outstandingCents > 0);
  const needFollowUp = outstanding.filter((invoice) => invoice.problems.length > 0);

  const select = (ref: string | null) => {
    startNavigation(() =>
      router.replace(ref ? `/finance?tab=receivables&invoice=${encodeURIComponent(ref)}` : "/finance?tab=receivables", { scroll: false }),
    );
  };

  const sum = (list: InvoiceSummary[]) => list.reduce((total, invoice) => total + invoice.outstandingCents, 0);
  const inBucket = (bucket: ArAgingBucket) => outstanding.filter((invoice) => invoice.bucket === bucket);
  const over90 = inBucket("90+");
  const late = inBucket("61-90");

  const tiles: StatTile[] = [
    { label: `Total receivable · ${outstanding.length} ${outstanding.length === 1 ? "invoice" : "invoices"}`, value: formatMoney(sum(outstanding)), icon: "inbox", tone: "accent" },
    { label: `61-90 days · ${late.length}`, value: formatMoney(sum(late)), icon: "clock" },
    { label: `90+ days · ${over90.length}`, value: formatMoney(sum(over90)), icon: "alert-triangle", tone: over90.length > 0 ? "alert" : "plain" },
    { label: "90+ without required follow-up", value: String(needFollowUp.length), icon: "circle-alert", tone: needFollowUp.length > 0 ? "alert" : "plain" },
  ];

  const searching = query.trim() !== "";
  /** The AR sheet's columns; the List layout adds the customer in front, since it mixes customers. */
  const columns = layout === "list" ? 15 : 14;
  const shown = useMemo(() => {
    const inView =
      view === "paid"
        ? invoices.filter((invoice) => invoice.state === "Paid")
        : view === "void"
          ? invoices.filter((invoice) => invoice.state === "Void")
          : outstanding;
    return inView.filter((invoice) => invoiceMatches(invoice, query));
  }, [invoices, outstanding, view, query]);
  /** While searching, every folder with a match is open, so the matches show. */
  const isOpen = (key: string) => searching || expanded.isOpen(key);

  const byAge =
    view === "outstanding"
      ? BUCKET_ORDER.map((bucket) => ({
          key: bucket,
          label: AR_AGING_BUCKETS.find((entry) => entry.key === bucket)?.label ?? bucket,
          invoices: shown.filter((invoice) => invoice.bucket === bucket),
        })).filter((group) => group.invoices.length > 0)
      : [{ key: view, label: "", invoices: shown }];

  const folders = buildFolders(shown, (invoice) => ({
    key: companyOf(invoice),
    name: invoice.customerName,
    outstandingCents: invoice.outstandingCents,
    alert: invoice.outstandingCents > 0 && invoice.bucket === "90+",
  }));
  /** Inside a folder, the oldest invoices first: the same order as the List. */
  const oldest = byAge.flatMap((group) => group.invoices);
  const groups: { key: string; label: string; folder?: CompanyFolder; invoices: InvoiceSummary[] }[] =
    layout === "folders"
      ? folders.map((folder) => ({
          key: folder.key,
          label: "",
          folder,
          invoices: oldest.filter((invoice) => companyOf(invoice) === folder.key),
        }))
      : byAge;

  const views: { id: View; label: string; count: number }[] = [
    { id: "outstanding", label: "Outstanding", count: outstanding.length },
    { id: "paid", label: "Collected", count: invoices.filter((invoice) => invoice.state === "Paid").length },
    { id: "void", label: "Void", count: invoices.filter((invoice) => invoice.state === "Void").length },
  ];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Which invoices">
            {views.map((entry) => {
              const on = view === entry.id;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="tab"
                  aria-selected={on}
                  onClick={() => setView(entry.id)}
                  style={{
                    height: 28,
                    padding: "0 11px",
                    border: `1px solid ${on ? "var(--accent-primary)" : "var(--border-default)"}`,
                    borderRadius: 999,
                    cursor: "pointer",
                    fontFamily: "var(--font-body)",
                    fontSize: "12px",
                    fontWeight: on ? 700 : 500,
                    color: on ? "var(--text-accent)" : "var(--text-secondary)",
                    background: on ? "var(--accent-soft)" : "var(--surface-card)",
                  }}
                >
                  {entry.label} {entry.count}
                </button>
              );
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput placeholder="Search customer, SI, DR, plate, PO, cheque, OR..." value={query} onChange={setQuery} width={260} />
            <LayoutToggle layout={layout} onChange={setLayout} />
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

        {needFollowUp.length > 0 && (
          <Notice tone="error">
            <strong>
              {needFollowUp.length === 1 ? "1 receivable over 90 days is" : `${needFollowUp.length} receivables over 90 days are`} missing the
              follow-up the control requires.
            </strong>{" "}
            Open {needFollowUp.length === 1 ? "it" : "each one"} and record the reason, remarks, who is responsible, the last and next action,
            and the next follow-up date.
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

        <section
          style={{
            background: "var(--surface-card)",
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-lg)",
            boxShadow: "var(--shadow-card)",
            padding: "6px 6px 4px",
            minWidth: 0,
          }}
        >
          {layout === "folders" && (
            <FolderBar
              total={folders.length}
              onExpandAll={() => expanded.setAll(folders.map((folder) => folder.key))}
              onCollapseAll={() => expanded.setAll([])}
            />
          )}
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", minWidth: layout === "list" ? 1440 : 1300, borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {layout === "list" && <th style={TH}>Customer</th>}
                  <th style={TH}>Date</th>
                  <th style={TH}>SI no.</th>
                  <th style={TH}>DR #</th>
                  <th style={TH}>Asset / unit</th>
                  <th style={TH}>P.O #</th>
                  <th style={{ ...TH, textAlign: "right" }}>Amount</th>
                  <th style={{ ...TH, textAlign: "right" }}>Payment</th>
                  <th style={TH}>OR date</th>
                  <th style={TH}>OR no.</th>
                  <th style={TH}>Check no.</th>
                  <th style={{ ...TH, textAlign: "right" }}>Balance</th>
                  <th style={TH}>Aging</th>
                  <th style={TH}>SOA date</th>
                  <th style={TH}>Remarks</th>
                </tr>
              </thead>
              <tbody>
                {groups.map((group) => (
                  <Fragment key={group.key}>
                    {group.folder && (
                      <FolderRow
                        folder={group.folder}
                        open={isOpen(group.key)}
                        noun="invoice"
                        alertLabel="over 90 days"
                        colSpan={columns}
                        onToggle={() => expanded.toggle(group.key)}
                        onAdd={() => setAddingFor({ name: group.folder!.name, ref: group.invoices[0]?.customerRef ?? null })}
                      />
                    )}
                    {group.label && (
                      <tr>
                        <td colSpan={columns} style={{ padding: "12px 10px 6px", background: "var(--gray-25)", borderBottom: "1px solid var(--border-subtle)" }}>
                          <span className="flex items-center gap-2">
                            <span
                              style={{
                                width: 8,
                                height: 8,
                                borderRadius: 999,
                                background: group.key === "90+" ? "var(--status-negative)" : group.key === "61-90" ? "var(--status-warning)" : "var(--text-muted)",
                              }}
                            />
                            <strong style={{ fontSize: "12.5px" }}>{group.label}</strong>
                            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                              {group.invoices.length} · {formatMoney(sum(group.invoices))}
                            </span>
                          </span>
                        </td>
                      </tr>
                    )}
                    {(!group.folder || isOpen(group.key)) &&
                      group.invoices.map((invoice) => {
                      const followUpDue = invoice.outstandingCents > 0 && invoice.followUp.nextFollowUpDate && invoice.followUp.nextFollowUpDate <= today;
                      const paper = paperColumns(invoice.payments);
                      return (
                        <tr
                          key={invoice.ref}
                          tabIndex={0}
                          onClick={() => select(invoice.ref)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") select(invoice.ref);
                          }}
                          style={{ cursor: "pointer", background: invoice.ref === openRef ? "var(--surface-active)" : "transparent" }}
                        >
                          {layout === "list" && (
                            <td style={TD}>
                              <span className="flex flex-col leading-tight">
                                <span style={{ fontWeight: 600 }}>{invoice.customerName}</span>
                                <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>{invoice.ref}</span>
                              </span>
                            </td>
                          )}
                          <td style={{ ...TD, whiteSpace: "nowrap" }}>{formatQuoteDay(invoice.invoiceDate)}</td>
                          <td style={TD}>
                            <span className="flex flex-col leading-tight">
                              <span style={{ whiteSpace: "nowrap" }}>{invoice.number}</span>
                              <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>
                                {layout === "folders" ? invoice.ref : ""}
                                {invoice.jobOrderRef ? `${layout === "folders" ? " · " : ""}${invoice.jobOrderRef}` : ""}
                              </span>
                            </span>
                          </td>
                          <td style={TD}>{invoice.drNumber || "—"}</td>
                          <td style={{ ...TD, maxWidth: 200 }}>{invoice.unit || "—"}</td>
                          <td style={{ ...TD, whiteSpace: "nowrap" }}>{invoice.poNumber || "—"}</td>
                          <td style={MONEY}>{formatMoney(invoice.amountCents)}</td>
                          <td style={MONEY}>{invoice.collectedCents > 0 ? formatMoney(invoice.collectedCents) : "—"}</td>
                          <td style={{ ...TD, whiteSpace: "nowrap" }}>{paper.orDate ? formatQuoteDay(paper.orDate) : "—"}</td>
                          <td style={TD}>{paper.orNo || "—"}</td>
                          <td style={TD}>{paper.checkNo || "—"}</td>
                          <td style={{ ...MONEY, fontWeight: 700 }}>{formatMoney(invoice.outstandingCents)}</td>
                          <td style={{ ...TD, whiteSpace: "nowrap" }}>
                            {invoice.bucket ? (
                              <span className="flex flex-col items-start gap-1 leading-tight">
                                <span style={{ fontVariantNumeric: "tabular-nums" }}>{invoice.daysOutstanding} days</span>
                                <Badge tone={invoice.bucket === "90+" ? "negative" : invoice.bucket === "61-90" ? "warning" : "neutral"}>
                                  {AR_AGING_BUCKETS.find((entry) => entry.key === invoice.bucket)?.label}
                                </Badge>
                              </span>
                            ) : (
                              <StateBadge state={invoice.state} />
                            )}
                          </td>
                          <td style={{ ...TD, whiteSpace: "nowrap" }}>{invoice.soaDate ? formatQuoteDay(invoice.soaDate) : "—"}</td>
                          <td style={{ ...TD, maxWidth: 240, color: "var(--text-secondary)" }}>
                            {invoice.problems.length > 0 && (
                              <span style={{ display: "block", marginBottom: 3 }}>
                                <Badge tone="negative">Needs follow-up</Badge>
                              </span>
                            )}
                            <span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                              {invoice.followUp.remarks || "—"}
                            </span>
                            {invoice.followUp.nextFollowUpDate && invoice.outstandingCents > 0 && (
                              <span style={{ display: "block", marginTop: 3, fontSize: "11px", color: followUpDue ? "var(--status-negative)" : "var(--text-muted)", fontWeight: followUpDue ? 600 : 400 }}>
                                Follow up {formatQuoteDay(invoice.followUp.nextFollowUpDate)}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </Fragment>
                ))}
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={columns} style={{ padding: "30px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)" }}>
                      {searching
                        ? `No ${view === "outstanding" ? "outstanding" : view === "paid" ? "collected" : "void"} invoices match “${query.trim()}”.`
                        : view === "outstanding"
                        ? invoices.length === 0
                          ? "No invoices yet. Every sale is an invoice: invoice completed job orders, and enter cash sales as invoices collected in full."
                          : "Nothing is owed. Every invoice is collected."
                        : view === "paid"
                          ? "No invoice has been collected in full yet."
                          : "No void invoices."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      {open && (
        <InvoiceDrawer
          key={open.ref}
          invoice={open}
          trail={trail}
          isAdmin={isAdmin}
          today={today}
          canCollect={active.length > 0}
          onCollect={() => setCollecting(open)}
          onEdit={() => setEditing(open)}
          onClose={() => select(null)}
        />
      )}
      {(adding || addingFor || fromJob || editing) && (
        <InvoiceModal
          invoice={editing}
          company={addingFor}
          job={fromJob}
          customers={customers}
          accounts={active}
          feeRules={feeRules}
          suggestedNumber={suggestedNumber}
          today={today}
          defaultPerson={userName}
          onClose={() => {
            setAdding(false);
            setAddingFor(null);
            setFromJob(null);
            setEditing(null);
          }}
          onSaved={(ref) => {
            setAdding(false);
            setAddingFor(null);
            setFromJob(null);
            setEditing(null);
            select(ref);
          }}
        />
      )}
      {collecting && <CollectModal invoice={collecting} accounts={active} feeRules={feeRules} today={today} onClose={() => setCollecting(null)} />}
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
