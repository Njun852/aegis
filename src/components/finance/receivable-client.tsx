"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition, type KeyboardEvent } from "react";
import { Modal, Notice } from "@/components/forms/form-kit";
import { Badge, Button, SearchInput } from "@/components/ui";
import { AR_AGING_BUCKETS, paperColumns } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { bareDocNumber, DOC_TYPE_LABEL, docTypeOf, type ClientDocType } from "@/lib/finance-clients";
import { StateBadge } from "./bill-badges";
import { Form2307Cell } from "./payment-papers-field";
import {
  ClientHeader,
  clientPath,
  DocTypePicker,
  rowStyle,
  SHEET_MONEY,
  SHEET_SUB,
  SHEET_TD,
  SHEET_TOTAL,
  SheetTable,
  Th,
  ViewChips,
} from "./client-sheet";
import { CollectModal } from "./lazy";
import { InvoiceDrawer } from "./lazy";
import { InvoiceModal } from "./lazy";
import { invoiceMatches } from "@/lib/finance-client-rows";
import { StatTiles, type StatTile } from "./stat-tiles";
import type { CustomerOption, FeeRule, InvoiceSummary, MoneyAccountSummary, RecordTrail, UninvoicedJob } from "@/types";

type View = "all" | "outstanding" | "paid" | "void";

/** Lines drawn on a client's sheet before "Show all". */
const SHEET_DRAWN = 200;

const COLUMNS = 14;

export interface ReceivableClientProps {
  clientKey: string;
  name: string;
  customerRef: string | null;
  /** Every invoice of this customer, void ones too. */
  invoices: InvoiceSummary[];
  /** This customer's completed job orders with no invoice. */
  jobs: UninvoicedJob[];
  accounts: MoneyAccountSummary[];
  customers: CustomerOption[];
  numbers: string[];
  /** Each customer's one document (DR, CSI or SI), by client key. */
  docTypes: Record<string, ClientDocType | null>;
  openRef: string | null;
  trail: RecordTrail;
  feeRules: FeeRule[];
  isAdmin: boolean;
  today: string;
  userName: string;
}

/**
 * One customer's page: every invoice billed to them, oldest first, with each
 * collection on it as its own line, and what they still owe. A row opens the
 * invoice, where it is collected, corrected or voided.
 */
export function ReceivableClient({
  clientKey,
  name,
  customerRef,
  invoices,
  jobs,
  accounts,
  customers,
  numbers,
  docTypes,
  openRef,
  trail,
  feeRules,
  isAdmin,
  today,
  userName,
}: ReceivableClientProps) {
  const router = useRouter();
  const open = openRef ? invoices.find((invoice) => invoice.ref === openRef) ?? null : null;
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [fromJob, setFromJob] = useState<UninvoicedJob | null>(null);
  const [choosingJob, setChoosingJob] = useState(false);
  const [editing, setEditing] = useState<InvoiceSummary | null>(null);
  const [collecting, setCollecting] = useState<InvoiceSummary | null>(null);
  const [, startNavigation] = useTransition();
  const [drawAll, setDrawAll] = useState(false);

  const docType = docTypes[clientKey] ?? null;
  const docLabel = docType ? `${DOC_TYPE_LABEL[docType]} no.` : "Document no.";
  /** The invoice's number in the customer's one document, without the kind written in front. */
  const docNo = (invoice: InvoiceSummary) =>
    docType === "dr" && !docTypeOf(invoice.number) && invoice.drNumber ? invoice.drNumber : bareDocNumber(invoice.number);
  const active = accounts.filter((account) => account.active);
  const live = invoices.filter((invoice) => invoice.state !== "Void");
  const outstanding = invoices.filter((invoice) => invoice.outstandingCents > 0);
  const needFollowUp = outstanding.filter((invoice) => invoice.problems.length > 0);
  const add = (list: InvoiceSummary[], pick: (invoice: InvoiceSummary) => number) => list.reduce((cents, invoice) => cents + pick(invoice), 0);
  const withheld = (invoice: InvoiceSummary) => paperColumns(invoice.payments).form2307Cents;

  const select = (ref: string | null) =>
    startNavigation(() =>
      router.replace(clientPath("receivables", clientKey, ref ? { param: "invoice", ref } : null), { scroll: false }),
    );

  const tiles: StatTile[] = [
    { label: `Billed · ${live.length} ${live.length === 1 ? "invoice" : "invoices"}`, value: formatMoney(add(live, (invoice) => invoice.amountCents)), icon: "file-text" },
    { label: "Collected", value: formatMoney(add(live, (invoice) => invoice.collectedCents)), icon: "wallet" },
    { label: "2307 tax withheld", value: formatMoney(add(live, withheld)), icon: "paperclip" },
    {
      label: `Balance · ${outstanding.length} unpaid`,
      value: formatMoney(add(outstanding, (invoice) => invoice.outstandingCents)),
      icon: "inbox",
      tone: outstanding.some((invoice) => invoice.bucket === "90+") ? "alert" : "accent",
    },
  ];

  const inView =
    view === "outstanding"
      ? outstanding
      : view === "paid"
        ? invoices.filter((invoice) => invoice.state === "Paid")
        : view === "void"
          ? invoices.filter((invoice) => invoice.state === "Void")
          : invoices;
  // Oldest first, as the sheet is written: the newest invoice at the bottom, above the totals.
  const shown = inView
    .filter((invoice) => invoiceMatches(invoice, query))
    .sort((a, b) => a.invoiceDate.localeCompare(b.invoiceDate) || a.number.localeCompare(b.number));
  const shownLive = shown.filter((invoice) => invoice.state !== "Void");
  // A regular client's sheet runs to hundreds of lines: the newest are drawn
  // and the earlier ones on request (a search draws every match). The totals
  // below always count every line in view.
  const hidden = drawAll || query.trim() ? 0 : Math.max(0, shown.length - SHEET_DRAWN);
  const drawn = hidden ? shown.slice(hidden) : shown;

  const views: { id: View; label: string; count: number }[] = [
    { id: "all", label: "All", count: invoices.length },
    { id: "outstanding", label: "Outstanding", count: outstanding.length },
    { id: "paid", label: "Collected", count: invoices.filter((invoice) => invoice.state === "Paid").length },
    { id: "void", label: "Void", count: invoices.filter((invoice) => invoice.state === "Void").length },
  ];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <ClientHeader
          side="receivables"
          name={name}
          detail={[customerRef ? `Customer ${customerRef}` : "Typed customer name", `${invoices.length} ${invoices.length === 1 ? "invoice" : "invoices"}`].join(" · ")}
          actions={
            <>
              <DocTypePicker side="receivables" clientKey={clientKey} value={docType} />
              {jobs.length > 0 && (
                <Button variant="secondary" icon="wrench" onClick={() => setChoosingJob(true)}>
                  From a job order ({jobs.length})
                </Button>
              )}
              <Button icon="plus" onClick={() => setAdding(true)}>
                New invoice
              </Button>
            </>
          }
        />

        <StatTiles tiles={tiles} />

        {needFollowUp.length > 0 && (
          <Notice tone="error">
            <strong>
              {needFollowUp.length === 1 ? "1 invoice over 90 days is" : `${needFollowUp.length} invoices over 90 days are`} missing the follow-up the
              control requires.
            </strong>{" "}
            Open {needFollowUp.length === 1 ? "it" : "each one"} and record the reason, remarks, who is responsible, the last and next action, and the
            next follow-up date.
          </Notice>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewChips label="Which invoices" views={views} value={view} onChange={setView} />
          <SearchInput placeholder={`Search ${docType ? DOC_TYPE_LABEL[docType] : "number"}, plate, PO, cheque, OR...`} value={query} onChange={setQuery} width={280} />
        </div>

        <SheetTable
          minWidth={1420}
          head={
            <tr>
              <Th>Date</Th>
              <Th>{docLabel}</Th>
              <Th>Asset / unit</Th>
              <Th>P.O #</Th>
              <Th right>Amount</Th>
              <Th right>Payment</Th>
              <Th>OR date</Th>
              <Th>OR no.</Th>
              <Th>Check no.</Th>
              <Th right>2307</Th>
              <Th right>Balance</Th>
              <Th>Aging</Th>
              <Th>SOA date</Th>
              <Th>Remarks</Th>
            </tr>
          }
        >
          {hidden > 0 && (
            <tr>
              <td colSpan={COLUMNS} style={{ ...SHEET_TD, textAlign: "center", color: "var(--text-muted)" }}>
                {hidden} earlier {hidden === 1 ? "invoice" : "invoices"} not shown{" "}
                <Button size="sm" variant="ghost" onClick={() => setDrawAll(true)}>
                  Show all
                </Button>
              </td>
            </tr>
          )}
          {drawn.map((invoice) => {
            const isOpen = invoice.ref === openRef;
            const isVoid = invoice.state === "Void";
            const followUpDue = invoice.outstandingCents > 0 && invoice.followUp.nextFollowUpDate && invoice.followUp.nextFollowUpDate <= today;
            const openIt = () => select(invoice.ref);
            const keys = (event: KeyboardEvent) => {
              if (event.key === "Enter") openIt();
            };
            // The recorded collections, oldest first, each with its own 2307; the row shows them together.
            const payments = invoice.payments
              .filter((payment) => payment.status === "recorded")
              .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.ref.localeCompare(b.ref));
            const paper = paperColumns(invoice.payments);
            return (
              <Fragment key={invoice.ref}>
                <tr tabIndex={0} onClick={openIt} onKeyDown={keys} style={rowStyle(isOpen, isVoid)}>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{formatQuoteDay(invoice.invoiceDate)}</td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>
                    <strong style={{ textDecoration: isVoid ? "line-through" : undefined }}>{docNo(invoice)}</strong>
                    <span style={{ ...SHEET_SUB, fontFamily: "var(--font-mono)" }}>
                      {invoice.ref}
                      {invoice.jobOrderRef ? ` · ${invoice.jobOrderRef}` : ""}
                    </span>
                  </td>
                  <td style={{ ...SHEET_TD, maxWidth: 200 }}>{invoice.unit || "—"}</td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{invoice.poNumber || "—"}</td>
                  <td style={SHEET_MONEY}>{formatMoney(invoice.amountCents)}</td>
                  <td style={SHEET_MONEY}>{invoice.collectedCents > 0 ? formatMoney(invoice.collectedCents) : "—"}</td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{paper.orDate ? formatQuoteDay(paper.orDate) : "—"}</td>
                  <td style={SHEET_TD}>{paper.orNo || "—"}</td>
                  <td style={SHEET_TD}>{paper.checkNo || "—"}</td>
                  <td style={SHEET_MONEY}>
                    {payments.length === 0
                      ? "—"
                      : payments.map((payment) => (
                          <span key={payment.ref} style={{ display: "block", marginBottom: payments.length > 1 ? 4 : 0 }}>
                            {payments.length > 1 && <span style={SHEET_SUB}>{formatQuoteDay(payment.paidOn)}</span>}
                            <Form2307Cell payment={payment} side="in" today={today} />
                          </span>
                        ))}
                  </td>
                  <td style={{ ...SHEET_MONEY, fontWeight: 700 }}>{isVoid ? "—" : formatMoney(invoice.outstandingCents)}</td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>
                    {invoice.bucket ? (
                      <span className="flex flex-col items-start gap-1 leading-tight">
                        <span>{invoice.daysOutstanding} days</span>
                        <Badge tone={invoice.bucket === "90+" ? "negative" : invoice.bucket === "61-90" ? "warning" : "neutral"}>
                          {AR_AGING_BUCKETS.find((entry) => entry.key === invoice.bucket)?.label}
                        </Badge>
                      </span>
                    ) : (
                      <StateBadge state={invoice.state} />
                    )}
                  </td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{invoice.soaDate ? formatQuoteDay(invoice.soaDate) : "—"}</td>
                  <td style={{ ...SHEET_TD, maxWidth: 240 }}>
                    {invoice.problems.length > 0 && (
                      <span style={{ display: "block", marginBottom: 3 }}>
                        <Badge tone="negative">Needs follow-up</Badge>
                      </span>
                    )}
                    <span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {isVoid ? invoice.voidReason || "Void" : invoice.followUp.remarks || "—"}
                    </span>
                    {invoice.followUp.nextFollowUpDate && invoice.outstandingCents > 0 && (
                      <span style={{ ...SHEET_SUB, color: followUpDue ? "#b91c1c" : "#6b6b6b", fontWeight: followUpDue ? 600 : 400 }}>
                        Follow up {formatQuoteDay(invoice.followUp.nextFollowUpDate)}
                      </span>
                    )}
                  </td>
                </tr>
              </Fragment>
            );
          })}
          {shown.length > 0 ? (
            <tr>
              <td colSpan={4} style={SHEET_TOTAL}>
                Total · {shownLive.length} {shownLive.length === 1 ? "invoice" : "invoices"}
              </td>
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, (invoice) => invoice.amountCents))}</td>
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, (invoice) => invoice.collectedCents))}</td>
              <td colSpan={3} style={SHEET_TOTAL} />
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, withheld))}</td>
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, (invoice) => invoice.outstandingCents))}</td>
              <td colSpan={3} style={SHEET_TOTAL} />
            </tr>
          ) : (
            <tr>
              <td colSpan={COLUMNS} style={{ ...SHEET_TD, padding: "26px 10px", textAlign: "center", color: "#666" }}>
                {query.trim() ? `No invoice matches “${query.trim()}”.` : view === "outstanding" ? "Nothing is owed." : "No invoices here."}
              </td>
            </tr>
          )}
        </SheetTable>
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
      {(adding || fromJob || editing) && (
        <InvoiceModal
          invoice={editing}
          company={adding ? { name, ref: customerRef } : null}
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
            setEditing(null);
          }}
          onSaved={(ref) => {
            setAdding(false);
            setFromJob(null);
            setEditing(null);
            // Saved under another customer's name? The Finance page opens it on that customer's page.
            startNavigation(() => router.push(`/finance?tab=receivables&invoice=${encodeURIComponent(ref)}`));
          }}
        />
      )}
      {collecting && <CollectModal invoice={collecting} accounts={active} feeRules={feeRules} today={today} onClose={() => setCollecting(null)} />}
      {choosingJob && (
        <Modal title={`Completed job orders for ${name}`} icon="wrench" width={620} onClose={() => setChoosingJob(false)}>
          <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
            Each is finished work at the price the customer approved. Invoice it to count it as a sale and track what is owed.
          </span>
          <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
            {jobs.map((job) => (
              <div key={job.ref} className="flex items-center gap-3" style={{ padding: "9px 12px", borderBottom: "1px solid var(--gray-50)" }}>
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span style={{ fontSize: "12.5px", fontWeight: 600 }}>{job.ref}</span>
                  <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                    {job.vehicle ? `${job.vehicle} · ` : ""}approved {formatQuoteDay(job.approvedDate)}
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
