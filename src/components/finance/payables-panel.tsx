"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Modal, Notice } from "@/components/forms/form-kit";
import { Button, SearchInput } from "@/components/ui";
import { dueLabel } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { BillModal } from "./lazy";
import { NoBillForm } from "./no-bill";
import { clientPath, recordMatches, type ClientDocType } from "@/lib/finance-clients";
import type { PayablesTotals, SupplierRow } from "@/lib/finance-client-rows";
import { DocTag, LIST_MONEY, LIST_SUB, LIST_TD, LIST_TH, LIST_TOTAL, ListTable, ViewChips } from "./client-sheet";
import { StatTiles, type StatTile } from "./stat-tiles";
import { useClientSearch } from "./use-client-search";
import type { FeeRule, MoneyAccountSummary, PayeeOption, UnbilledReceipt } from "@/types";

type View = "owing" | "all";

export interface PayablesPanelProps {
  /** One line per supplier, worked out on the server from every bill. */
  rows: SupplierRow[];
  totals: PayablesTotals;
  accounts: MoneyAccountSummary[];
  payees: PayeeOption[];
  receipts: UnbilledReceipt[];
  /** Each supplier's one document (DR, CSI or SI), by client key; null where never set. */
  docTypes: Record<string, ClientDocType | null>;
  feeRules: FeeRule[];
  today: string;
  userName: string;
  /** May say a receipt needs no bill (keeps the books). */
  canWaive: boolean;
}

/**
 * The Accounts Payable tab: every supplier with what they billed, what was
 * paid and what is still owed. Each supplier opens their own page with every
 * bill and every payment on it. The bills themselves are not sent here: a
 * search through them runs on the server.
 */
export function PayablesPanel({ rows: all, totals, accounts, payees, receipts, docTypes, feeRules, today, userName, canWaive }: PayablesPanelProps) {
  const router = useRouter();
  const [view, setView] = useState<View>("owing");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [fromReceipt, setFromReceipt] = useState<UnbilledReceipt | null>(null);
  const [choosingReceipt, setChoosingReceipt] = useState(false);
  const [opening, startNavigation] = useTransition();
  const search = useClientSearch("payables", query);

  const active = accounts.filter((account) => account.active);
  const { outstanding, overdue, dueSoon, notDue } = totals;
  const tiles: StatTile[] = [
    { label: `Total payable · ${outstanding.count} ${outstanding.count === 1 ? "bill" : "bills"}`, value: formatMoney(outstanding.cents), icon: "file-text", tone: "accent" },
    { label: `Overdue · ${overdue.count}`, value: formatMoney(overdue.cents), icon: "alert-triangle", tone: overdue.count > 0 ? "alert" : "plain" },
    { label: `Due within 7 days · ${dueSoon.count}`, value: formatMoney(dueSoon.cents), icon: "clock" },
    { label: `Not yet due · ${notDue.count}`, value: formatMoney(notDue.cents), icon: "calendar" },
  ];

  const owing = all.filter((row) => row.outstandingCents > 0);
  const searching = query.trim() !== "";
  const shown = (view === "owing" ? owing : all).filter(
    (row) => recordMatches([row.name, row.ref], query) || (search.keys?.has(row.key) ?? false),
  );
  const total = (pick: (row: SupplierRow) => number) => shown.reduce((cents, row) => cents + pick(row), 0);

  const openClient = (key: string) => startNavigation(() => router.push(clientPath("payables", key)));
  /** A saved bill opens on its supplier's page; the Finance page sends it there. */
  const openBill = (ref: string) => startNavigation(() => router.push(`/finance?tab=payables&bill=${encodeURIComponent(ref)}`));

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewChips
            label="Which suppliers"
            value={view}
            onChange={setView}
            views={[
              { id: "owing", label: "With balance", count: owing.length },
              { id: "all", label: "All suppliers", count: all.length },
            ]}
          />
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput placeholder="Search supplier, CSI/DR, PO, cheque, OR..." value={query} onChange={setQuery} width={280} />
            {receipts.length > 0 && (
              <Button variant="secondary" icon="truck" onClick={() => setChoosingReceipt(true)}>
                From a receipt ({receipts.length})
              </Button>
            )}
            <Button icon="plus" onClick={() => setAdding(true)}>
              New bill
            </Button>
          </div>
        </div>

        <StatTiles tiles={tiles} />

        {receipts.length > 0 && (
          <Notice tone="warning">
            <strong>
              {receipts.length === 1 ? "1 supplier receipt has" : `${receipts.length} supplier receipts have`} no bill yet.
            </strong>{" "}
            Goods received on credit are not in Accounts Payable until a bill is made.{" "}
            <button
              type="button"
              onClick={() => setChoosingReceipt(true)}
              style={{ border: "none", background: "none", padding: 0, font: "inherit", color: "inherit", textDecoration: "underline", cursor: "pointer" }}
            >
              Make the bills
            </button>
          </Notice>
        )}

        <ListTable
          minWidth={1140}
          head={
            <tr>
              <th style={LIST_TH}>Supplier</th>
              <th style={LIST_TH}>Document</th>
              <th style={LIST_TH}>Bills</th>
              <th style={LIST_TH}>Last bill</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Billed</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Paid</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>2307</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Balance</th>
              <th style={{ ...LIST_TH, textAlign: "right" }}>Overdue</th>
              <th style={LIST_TH}>Next due</th>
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
              <td style={LIST_MONEY}>{formatMoney(row.paidCents)}</td>
              <td style={LIST_MONEY}>{row.form2307Cents ? formatMoney(row.form2307Cents) : "—"}</td>
              <td style={{ ...LIST_MONEY, fontWeight: 700 }}>{formatMoney(row.outstandingCents)}</td>
              <td style={{ ...LIST_MONEY, color: row.overdueCents ? "var(--status-negative)" : undefined, fontWeight: row.overdueCents ? 700 : 400 }}>
                {row.overdueCents ? formatMoney(row.overdueCents) : "—"}
                {row.overdueCount > 0 && (
                  <span style={{ ...LIST_SUB, color: "var(--status-negative)" }}>
                    {row.overdueCount} {row.overdueCount === 1 ? "bill" : "bills"}
                  </span>
                )}
              </td>
              <td style={{ ...LIST_TD, whiteSpace: "nowrap" }}>
                {row.nextDue ? (
                  <>
                    {formatQuoteDay(row.nextDue)}
                    <span style={LIST_SUB}>{dueLabel(row.nextDue, today)}</span>
                  </>
                ) : (
                  "—"
                )}
              </td>
            </tr>
          ))}
          {shown.length > 0 ? (
            <tr>
              <td colSpan={2} style={LIST_TOTAL}>Total · {shown.length} {shown.length === 1 ? "supplier" : "suppliers"}</td>
              <td style={LIST_TOTAL}>{total((row) => row.count)}</td>
              <td style={LIST_TOTAL} />
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.billedCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.paidCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.form2307Cents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.outstandingCents))}</td>
              <td style={{ ...LIST_TOTAL, textAlign: "right" }}>{formatMoney(total((row) => row.overdueCents))}</td>
              <td style={LIST_TOTAL} />
            </tr>
          ) : (
            <tr>
              <td colSpan={10} style={{ ...LIST_TD, padding: "26px 10px", textAlign: "center", color: "var(--text-muted)" }}>
                {search.searching
                  ? "Searching the bills…"
                  : searching
                  ? `No supplier or bill matches “${query.trim()}”.`
                  : !totals.any
                    ? "No bills yet. Enter each supplier invoice, utility bill, rent and payroll as a bill: that is how costs and payables are recorded."
                    : "Nothing is owed. Every bill is paid."}
              </td>
            </tr>
          )}
        </ListTable>
      </div>

      {(adding || fromReceipt) && (
        <BillModal
          bill={null}
          receipt={fromReceipt}
          payees={payees}
          accounts={active}
          feeRules={feeRules}
          docTypes={docTypes}
          today={today}
          defaultPerson={userName}
          onClose={() => {
            setAdding(false);
            setFromReceipt(null);
          }}
          onSaved={(ref) => {
            setAdding(false);
            setFromReceipt(null);
            openBill(ref);
          }}
        />
      )}
      {choosingReceipt && <ReceiptChooser receipts={receipts} canWaive={canWaive} onPick={(receipt) => {
        setChoosingReceipt(false);
        setFromReceipt(receipt);
      }} onClose={() => setChoosingReceipt(false)} />}
    </>
  );
}

/**
 * The posted supplier receipts with no bill, to make one from. Someone who
 * keeps the books can also say a receipt needs no bill (paid in cash, billed
 * elsewhere), which takes it off this list.
 */
export function ReceiptChooser({
  receipts,
  canWaive,
  onPick,
  onClose,
}: {
  receipts: UnbilledReceipt[];
  canWaive: boolean;
  onPick: (receipt: UnbilledReceipt) => void;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [waiving, setWaiving] = useState<string | null>(null);
  const shown = receipts.filter((receipt) =>
    recordMatches([receipt.supplierName, receipt.ref, receipt.receiptNo, receipt.poNumber], query),
  );

  return (
    <Modal title="Supplier receipts with no bill" icon="truck" width={680} onClose={onClose}>
      <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
        Each posted receipt is goods received. Make a bill for each one so what is owed for it shows in Payables.
        {canWaive ? " If a receipt was paid in cash or billed elsewhere, mark it as needing no bill." : ""}
      </span>
      {receipts.length > 8 && (
        <SearchInput placeholder="Search supplier, receipt, PO..." value={query} onChange={setQuery} width="100%" />
      )}
      <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
        {shown.length === 0 && (
          <div style={{ padding: "18px 12px", textAlign: "center", fontSize: "12px", color: "var(--text-muted)" }}>
            {receipts.length === 0 ? "Every posted receipt has a bill." : `No receipt matches “${query.trim()}”.`}
          </div>
        )}
        {shown.map((receipt) => (
          <div key={receipt.ref}>
            <div className="flex items-center gap-3" style={{ padding: "9px 12px", borderBottom: "1px solid var(--gray-50)" }}>
              <span className="flex min-w-0 flex-1 flex-col leading-tight">
                <span style={{ fontSize: "12.5px", fontWeight: 600 }}>{receipt.supplierName}</span>
                <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  {receipt.ref}
                  {receipt.receiptNo ? ` · No. ${receipt.receiptNo}` : ""} · {formatQuoteDay(receipt.receivedDate)}
                  {receipt.terms ? ` · terms: ${receipt.terms}` : ""}
                </span>
              </span>
              <span style={{ fontSize: "12.5px", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{formatMoney(receipt.totalCents)}</span>
              {canWaive && (
                <Button size="sm" variant="ghost" onClick={() => setWaiving(waiving === receipt.ref ? null : receipt.ref)}>
                  No bill needed
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => onPick(receipt)}>
                Make bill
              </Button>
            </div>
            {waiving === receipt.ref && (
              <NoBillForm receiptRef={receipt.ref} onDone={() => setWaiving(null)} onCancel={() => setWaiving(null)} />
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}
