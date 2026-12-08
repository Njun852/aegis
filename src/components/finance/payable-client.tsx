"use client";

import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition, type KeyboardEvent } from "react";
import { Notice } from "@/components/forms/form-kit";
import { Button, SearchInput } from "@/components/ui";
import { dueLabel, expenseCategoryLabel, paperColumns } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { bareDocNumber, DOC_TYPE_LABEL, type ClientDocType } from "@/lib/finance-clients";
import { StateBadge } from "./bill-badges";
import { Form2307Cell } from "./payment-papers-field";
import { BillDrawer } from "./lazy";
import { BillModal } from "./lazy";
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
import { billMatches } from "@/lib/finance-client-rows";
import { ReceiptChooser } from "./payables-panel";
import { PayBillModal } from "./lazy";
import { StatTiles, type StatTile } from "./stat-tiles";
import type { BillSummary, FeeRule, MoneyAccountSummary, PayeeOption, RecordTrail, UnbilledReceipt } from "@/types";

type View = "all" | "outstanding" | "paid" | "void";

/** Lines drawn on a client's sheet before "Show all". */
const SHEET_DRAWN = 200;

const COLUMNS = 12;

export interface PayableClientProps {
  clientKey: string;
  name: string;
  supplierRef: string | null;
  /** Every bill from this supplier, void ones too. */
  bills: BillSummary[];
  /** This supplier's posted receipts with no bill. */
  receipts: UnbilledReceipt[];
  accounts: MoneyAccountSummary[];
  payees: PayeeOption[];
  /** Each supplier's one document (DR, CSI or SI), by client key; null where never set. */
  docTypes: Record<string, ClientDocType | null>;
  openRef: string | null;
  trail: RecordTrail;
  feeRules: FeeRule[];
  isAdmin: boolean;
  today: string;
  userName: string;
}

/**
 * One supplier's page: every bill from them, oldest first, with each payment
 * on it as its own line, and what is still owed them. A row opens the bill,
 * where it is paid, corrected or voided.
 */
export function PayableClient({
  clientKey,
  name,
  supplierRef,
  bills,
  receipts,
  accounts,
  payees,
  docTypes,
  openRef,
  trail,
  feeRules,
  isAdmin,
  today,
  userName,
}: PayableClientProps) {
  const router = useRouter();
  const open = openRef ? bills.find((bill) => bill.ref === openRef) ?? null : null;
  const [view, setView] = useState<View>("all");
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [fromReceipt, setFromReceipt] = useState<UnbilledReceipt | null>(null);
  const [choosingReceipt, setChoosingReceipt] = useState(false);
  const [editing, setEditing] = useState<BillSummary | null>(null);
  const [paying, setPaying] = useState<BillSummary | null>(null);
  const [, startNavigation] = useTransition();
  const [drawAll, setDrawAll] = useState(false);

  const docType = docTypes[clientKey] ?? null;
  const docLabel = docType ? `${DOC_TYPE_LABEL[docType]} no.` : "CSI / DR / SI no.";
  const active = accounts.filter((account) => account.active);
  const live = bills.filter((bill) => bill.state !== "Void");
  const outstanding = bills.filter((bill) => bill.outstandingCents > 0);
  const overdue = outstanding.filter((bill) => bill.daysUntilDue < 0);
  const add = (list: BillSummary[], pick: (bill: BillSummary) => number) => list.reduce((cents, bill) => cents + pick(bill), 0);
  const withheld = (bill: BillSummary) => paperColumns(bill.payments).form2307Cents;

  const select = (ref: string | null) =>
    startNavigation(() => router.replace(clientPath("payables", clientKey, ref ? { param: "bill", ref } : null), { scroll: false }));

  const tiles: StatTile[] = [
    { label: `Billed · ${live.length} ${live.length === 1 ? "bill" : "bills"}`, value: formatMoney(add(live, (bill) => bill.amountCents)), icon: "file-text" },
    { label: "Paid", value: formatMoney(add(live, (bill) => bill.paidCents)), icon: "wallet" },
    { label: "2307 tax withheld", value: formatMoney(add(live, withheld)), icon: "paperclip" },
    {
      label: overdue.length ? `Balance · ${overdue.length} overdue` : `Balance · ${outstanding.length} unpaid`,
      value: formatMoney(add(outstanding, (bill) => bill.outstandingCents)),
      icon: "inbox",
      tone: overdue.length ? "alert" : "accent",
    },
  ];

  const inView =
    view === "outstanding"
      ? outstanding
      : view === "paid"
        ? bills.filter((bill) => bill.state === "Paid")
        : view === "void"
          ? bills.filter((bill) => bill.state === "Void")
          : bills;
  // Oldest first, as the sheet is written: the newest bill at the bottom, above the totals.
  const shown = inView
    .filter((bill) => billMatches(bill, query))
    .sort((a, b) => a.billDate.localeCompare(b.billDate) || a.ref.localeCompare(b.ref));
  const shownLive = shown.filter((bill) => bill.state !== "Void");
  // A regular client's sheet runs to hundreds of lines: the newest are drawn
  // and the earlier ones on request (a search draws every match). The totals
  // below always count every line in view.
  const hidden = drawAll || query.trim() ? 0 : Math.max(0, shown.length - SHEET_DRAWN);
  const drawn = hidden ? shown.slice(hidden) : shown;

  const views: { id: View; label: string; count: number }[] = [
    { id: "all", label: "All", count: bills.length },
    { id: "outstanding", label: "Outstanding", count: outstanding.length },
    { id: "paid", label: "Paid", count: bills.filter((bill) => bill.state === "Paid").length },
    { id: "void", label: "Void", count: bills.filter((bill) => bill.state === "Void").length },
  ];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <ClientHeader
          side="payables"
          name={name}
          detail={[supplierRef ? `Supplier ${supplierRef}` : "Typed payee", `${bills.length} ${bills.length === 1 ? "bill" : "bills"}`].join(" · ")}
          actions={
            <>
              <DocTypePicker side="payables" clientKey={clientKey} value={docType} />
              {receipts.length > 0 && (
                <Button variant="secondary" icon="truck" onClick={() => setChoosingReceipt(true)}>
                  From a receipt ({receipts.length})
                </Button>
              )}
              <Button icon="plus" onClick={() => setAdding(true)}>
                New bill
              </Button>
            </>
          }
        />

        <StatTiles tiles={tiles} />

        {receipts.length > 0 && (
          <Notice tone="warning">
            <strong>
              {receipts.length === 1 ? "1 receipt from this supplier has" : `${receipts.length} receipts from this supplier have`} no bill yet.
            </strong>{" "}
            Goods received on credit are not in Accounts Payable until a bill is made.
          </Notice>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3">
          <ViewChips label="Which bills" views={views} value={view} onChange={setView} />
          <SearchInput placeholder={`Search ${docType ? DOC_TYPE_LABEL[docType] : "number"}, PO, cheque, OR...`} value={query} onChange={setQuery} width={280} />
        </div>

        <SheetTable
          minWidth={1320}
          head={
            <tr>
              <Th>Date</Th>
              <Th>{docLabel}</Th>
              <Th>PO #</Th>
              <Th right>Amount</Th>
              <Th>Due date</Th>
              <Th right>Payment</Th>
              <Th>OR date</Th>
              <Th>OR #</Th>
              <Th>Check #</Th>
              <Th right>2307</Th>
              <Th right>Balance</Th>
              <Th>Remarks</Th>
            </tr>
          }
        >
          {hidden > 0 && (
            <tr>
              <td colSpan={COLUMNS} style={{ ...SHEET_TD, textAlign: "center", color: "var(--text-muted)" }}>
                {hidden} earlier {hidden === 1 ? "bill" : "bills"} not shown{" "}
                <Button size="sm" variant="ghost" onClick={() => setDrawAll(true)}>
                  Show all
                </Button>
              </td>
            </tr>
          )}
          {drawn.map((bill) => {
            const isOpen = bill.ref === openRef;
            const isVoid = bill.state === "Void";
            const late = bill.outstandingCents > 0 && bill.daysUntilDue < 0;
            const openIt = () => select(bill.ref);
            const keys = (event: KeyboardEvent) => {
              if (event.key === "Enter") openIt();
            };
            // The recorded payments, oldest first, each with its own 2307; the row shows them together.
            const payments = bill.payments
              .filter((payment) => payment.status === "recorded")
              .sort((a, b) => a.paidOn.localeCompare(b.paidOn) || a.ref.localeCompare(b.ref));
            const paper = paperColumns(bill.payments);
            return (
              <Fragment key={bill.ref}>
                <tr tabIndex={0} onClick={openIt} onKeyDown={keys} style={rowStyle(isOpen, isVoid)}>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{formatQuoteDay(bill.billDate)}</td>
                  <td style={SHEET_TD}>
                    <strong style={{ textDecoration: isVoid ? "line-through" : undefined }}>{(docType ? bareDocNumber(bill.reference) : bill.reference) || "—"}</strong>
                    <span style={{ ...SHEET_SUB, fontFamily: "var(--font-mono)" }}>
                      {bill.ref} · {expenseCategoryLabel(bill.category)}
                    </span>
                  </td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{bill.poNumber || "—"}</td>
                  <td style={SHEET_MONEY}>{formatMoney(bill.amountCents)}</td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>
                    {formatQuoteDay(bill.dueDate)}
                    {bill.outstandingCents > 0 && (
                      <span style={{ ...SHEET_SUB, color: late ? "#b91c1c" : "#6b6b6b", fontWeight: late ? 600 : 400 }}>{dueLabel(bill.dueDate, today)}</span>
                    )}
                  </td>
                  <td style={SHEET_MONEY}>{bill.paidCents > 0 ? formatMoney(bill.paidCents) : "—"}</td>
                  <td style={{ ...SHEET_TD, whiteSpace: "nowrap" }}>{paper.orDate ? formatQuoteDay(paper.orDate) : "—"}</td>
                  <td style={SHEET_TD}>{paper.orNo || "—"}</td>
                  <td style={SHEET_TD}>{paper.checkNo || "—"}</td>
                  <td style={SHEET_MONEY}>
                    {payments.length === 0
                      ? "—"
                      : payments.map((payment) => (
                          <span key={payment.ref} style={{ display: "block", marginBottom: payments.length > 1 ? 4 : 0 }}>
                            {payments.length > 1 && <span style={SHEET_SUB}>{formatQuoteDay(payment.paidOn)}</span>}
                            <Form2307Cell payment={payment} side="out" today={today} />
                          </span>
                        ))}
                  </td>
                  <td style={{ ...SHEET_MONEY, fontWeight: 700 }}>{isVoid ? "—" : formatMoney(bill.outstandingCents)}</td>
                  <td style={{ ...SHEET_TD, maxWidth: 260 }}>
                    <span className="flex flex-wrap items-center gap-1.5" style={{ marginBottom: bill.remarks || isVoid ? 3 : 0 }}>
                      <StateBadge state={bill.state} />
                      {paper.checkNo && !paper.orNo && !isVoid && <span style={{ fontSize: "11px", color: "#b45309", fontWeight: 600 }}>OR not in yet</span>}
                    </span>
                    <span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>
                      {isVoid ? bill.voidReason : bill.remarks}
                    </span>
                  </td>
                </tr>
              </Fragment>
            );
          })}
          {shown.length > 0 ? (
            <tr>
              <td colSpan={3} style={SHEET_TOTAL}>
                Total · {shownLive.length} {shownLive.length === 1 ? "bill" : "bills"}
              </td>
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, (bill) => bill.amountCents))}</td>
              <td style={SHEET_TOTAL} />
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, (bill) => bill.paidCents))}</td>
              <td colSpan={3} style={SHEET_TOTAL} />
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, withheld))}</td>
              <td style={{ ...SHEET_TOTAL, textAlign: "right" }}>{formatMoney(add(shownLive, (bill) => bill.outstandingCents))}</td>
              <td style={SHEET_TOTAL} />
            </tr>
          ) : (
            <tr>
              <td colSpan={COLUMNS} style={{ ...SHEET_TD, padding: "26px 10px", textAlign: "center", color: "#666" }}>
                {query.trim() ? `No bill matches “${query.trim()}”.` : view === "outstanding" ? "Nothing is owed." : "No bills here."}
              </td>
            </tr>
          )}
        </SheetTable>
      </div>

      {open && (
        <BillDrawer
          key={open.ref}
          bill={open}
          trail={trail}
          isAdmin={isAdmin}
          today={today}
          canPay={active.length > 0}
          onPay={() => setPaying(open)}
          onEdit={() => setEditing(open)}
          onClose={() => select(null)}
        />
      )}
      {(adding || fromReceipt || editing) && (
        <BillModal
          bill={editing}
          company={adding ? { name, ref: supplierRef } : null}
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
            setEditing(null);
          }}
          onSaved={(ref) => {
            setAdding(false);
            setFromReceipt(null);
            setEditing(null);
            // Saved under another payee? The Finance page opens it on that supplier's page.
            startNavigation(() => router.push(`/finance?tab=payables&bill=${encodeURIComponent(ref)}`));
          }}
        />
      )}
      {paying && <PayBillModal bill={paying} accounts={active} feeRules={feeRules} today={today} onClose={() => setPaying(null)} />}
      {choosingReceipt && (
        <ReceiptChooser
          receipts={receipts}
          canWaive={isAdmin}
          onPick={(receipt) => {
            setChoosingReceipt(false);
            setFromReceipt(receipt);
          }}
          onClose={() => setChoosingReceipt(false)}
        />
      )}
    </>
  );
}
