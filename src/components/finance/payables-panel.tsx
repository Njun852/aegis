"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { Modal, Notice } from "@/components/forms/form-kit";
import { Button, SearchInput } from "@/components/ui";
import { dueLabel, expenseCategoryLabel, paperColumns } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { BillModal } from "./bill-modal";
import { clientKey, clientPath, recordMatches, type ClientDocType } from "@/lib/finance-clients";
import { DocTag, LIST_MONEY, LIST_SUB, LIST_TD, LIST_TH, LIST_TOTAL, ListTable, ViewChips } from "./client-sheet";
import { StatTiles, type StatTile } from "./stat-tiles";
import type { BillSummary, FeeRule, MoneyAccountSummary, PayeeOption, UnbilledReceipt } from "@/types";

type View = "owing" | "all";

export interface PayablesPanelProps {
  bills: BillSummary[];
  accounts: MoneyAccountSummary[];
  payees: PayeeOption[];
  receipts: UnbilledReceipt[];
  /** Each supplier's one document (DR, CSI or SI), by client key; null where never set. */
  docTypes: Record<string, ClientDocType | null>;
  feeRules: FeeRule[];
  today: string;
  userName: string;
}

export const supplierOf = (bill: BillSummary) => clientKey(bill.supplierRef, bill.payee);

/** What the search finds a bill by: who, its numbers, what it is for, who handles it, the dates and the amounts. */
export const billMatches = (bill: BillSummary, query: string) =>
  recordMatches(
    [
      bill.payee,
      bill.ref,
      bill.reference,
      bill.poNumber,
      bill.receiptRef,
      ...bill.payments.flatMap((payment) => [payment.ref, payment.checkNo, payment.orNo]),
      expenseCategoryLabel(bill.category),
      bill.responsiblePerson,
      bill.remarks,
      bill.state,
      formatQuoteDay(bill.billDate),
      formatQuoteDay(bill.dueDate),
      formatMoney(bill.amountCents),
      formatMoney(bill.outstandingCents),
    ],
    query,
  );

/** One supplier's line on the Payables tab. */
interface SupplierRow {
  key: string;
  name: string;
  ref: string | null;
  bills: BillSummary[];
  /** Bills that are not void. */
  count: number;
  lastDate: string;
  billedCents: number;
  paidCents: number;
  form2307Cents: number;
  outstandingCents: number;
  overdueCents: number;
  overdueCount: number;
  /** The soonest due date of a bill still owed. */
  nextDue: string;
}

function supplierRows(bills: BillSummary[]): SupplierRow[] {
  const rows = new Map<string, SupplierRow>();
  for (const bill of bills) {
    const key = supplierOf(bill);
    const row =
      rows.get(key) ??
      ({
        key,
        name: bill.payee,
        ref: bill.supplierRef,
        bills: [],
        count: 0,
        lastDate: "",
        billedCents: 0,
        paidCents: 0,
        form2307Cents: 0,
        outstandingCents: 0,
        overdueCents: 0,
        overdueCount: 0,
        nextDue: "",
      } satisfies SupplierRow);
    row.bills.push(bill);
    if (bill.state !== "Void") {
      row.count += 1;
      row.billedCents += bill.amountCents;
      row.paidCents += bill.paidCents;
      row.form2307Cents += paperColumns(bill.payments).form2307Cents;
      row.outstandingCents += bill.outstandingCents;
      if (bill.billDate > row.lastDate) row.lastDate = bill.billDate;
      if (bill.outstandingCents > 0) {
        if (bill.daysUntilDue < 0) {
          row.overdueCents += bill.outstandingCents;
          row.overdueCount += 1;
        }
        if (!row.nextDue || bill.dueDate < row.nextDue) row.nextDue = bill.dueDate;
      }
    }
    rows.set(key, row);
  }
  return [...rows.values()].sort((a, b) => b.outstandingCents - a.outstandingCents || a.name.localeCompare(b.name));
}

/**
 * The Accounts Payable tab: every supplier with what they billed, what was
 * paid and what is still owed. Each supplier opens their own page with every
 * bill and every payment on it.
 */
export function PayablesPanel({ bills, accounts, payees, receipts, docTypes, feeRules, today, userName }: PayablesPanelProps) {
  const router = useRouter();
  const [view, setView] = useState<View>("owing");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [fromReceipt, setFromReceipt] = useState<UnbilledReceipt | null>(null);
  const [choosingReceipt, setChoosingReceipt] = useState(false);
  const [opening, startNavigation] = useTransition();

  const active = accounts.filter((account) => account.active);
  const outstanding = bills.filter((bill) => bill.outstandingCents > 0);
  const sum = (list: BillSummary[]) => list.reduce((total, bill) => total + bill.outstandingCents, 0);
  const inGroups = (...keys: BillSummary["group"][]) => outstanding.filter((bill) => keys.includes(bill.group));
  const overdue = inGroups("overdue", "critical-overdue");
  const dueSoon = inGroups("due-today", "due-7");
  const notDue = inGroups("due-30", "due-later");

  const tiles: StatTile[] = [
    { label: `Total payable · ${outstanding.length} ${outstanding.length === 1 ? "bill" : "bills"}`, value: formatMoney(sum(outstanding)), icon: "file-text", tone: "accent" },
    { label: `Overdue · ${overdue.length}`, value: formatMoney(sum(overdue)), icon: "alert-triangle", tone: overdue.length > 0 ? "alert" : "plain" },
    { label: `Due within 7 days · ${dueSoon.length}`, value: formatMoney(sum(dueSoon)), icon: "clock" },
    { label: `Not yet due · ${notDue.length}`, value: formatMoney(sum(notDue)), icon: "calendar" },
  ];

  const all = useMemo(() => supplierRows(bills), [bills]);
  const owing = all.filter((row) => row.outstandingCents > 0);
  const searching = query.trim() !== "";
  const shown = (view === "owing" ? owing : all).filter(
    (row) => recordMatches([row.name, row.ref], query) || row.bills.some((bill) => billMatches(bill, query)),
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
                {searching
                  ? `No supplier or bill matches “${query.trim()}”.`
                  : bills.length === 0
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
      {choosingReceipt && <ReceiptChooser receipts={receipts} onPick={(receipt) => {
        setChoosingReceipt(false);
        setFromReceipt(receipt);
      }} onClose={() => setChoosingReceipt(false)} />}
    </>
  );
}

/** The posted supplier receipts with no bill, to make one from. */
export function ReceiptChooser({
  receipts,
  onPick,
  onClose,
}: {
  receipts: UnbilledReceipt[];
  onPick: (receipt: UnbilledReceipt) => void;
  onClose: () => void;
}) {
  return (
    <Modal title="Supplier receipts with no bill" icon="truck" width={620} onClose={onClose}>
      <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
        Each posted receipt is goods received. Make a bill for each one so what is owed for it shows in Payables.
      </span>
      <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
        {receipts.map((receipt) => (
          <div key={receipt.ref} className="flex items-center gap-3" style={{ padding: "9px 12px", borderBottom: "1px solid var(--gray-50)" }}>
            <span className="flex min-w-0 flex-1 flex-col leading-tight">
              <span style={{ fontSize: "12.5px", fontWeight: 600 }}>{receipt.supplierName}</span>
              <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {receipt.ref}
                {receipt.receiptNo ? ` · No. ${receipt.receiptNo}` : ""} · {formatQuoteDay(receipt.receivedDate)}
                {receipt.terms ? ` · terms: ${receipt.terms}` : ""}
              </span>
            </span>
            <span style={{ fontSize: "12.5px", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{formatMoney(receipt.totalCents)}</span>
            <Button size="sm" variant="secondary" onClick={() => onPick(receipt)}>
              Make bill
            </Button>
          </div>
        ))}
      </div>
    </Modal>
  );
}
