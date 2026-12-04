"use client";

import { useRouter } from "next/navigation";
import { Fragment, useMemo, useState, useTransition } from "react";
import { Modal, Notice } from "@/components/forms/form-kit";
import { Button, SearchInput } from "@/components/ui";
import { AP_STATUS_GROUPS, dueLabel, expenseCategoryLabel, paperColumns } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { BillDrawer } from "./bill-drawer";
import { BillModal } from "./bill-modal";
import { buildFolders, FolderBar, folderKey, FolderRow, LayoutToggle, recordMatches, useFolderToggle, type CompanyFolder, type FolderLayout } from "./company-folders";
import { groupTone, StateBadge } from "./bill-badges";
import { PayBillModal } from "./pay-bill-modal";
import { StatTiles, type StatTile } from "./stat-tiles";
import type { BillSummary, FeeRule, MoneyAccountSummary, PayeeOption, RecordTrail, UnbilledReceipt } from "@/types";

type View = "outstanding" | "paid" | "void";

export interface PayablesPanelProps {
  bills: BillSummary[];
  accounts: MoneyAccountSummary[];
  payees: PayeeOption[];
  receipts: UnbilledReceipt[];
  openRef: string | null;
  /** The open bill's history and attachments, its payments' included. */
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

const companyOf = (bill: BillSummary) => folderKey(bill.supplierRef, bill.payee);

/** What the search finds a bill by: who, its numbers, what it is for, who handles it, the dates and the amounts. */
const billMatches = (bill: BillSummary, query: string) =>
  recordMatches(
    [
      bill.payee,
      bill.ref,
      bill.reference,
      bill.poNumber,
      bill.receiptRef,
      ...bill.payments.flatMap((payment) => [payment.checkNo, payment.orNo]),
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

/**
 * The Accounts Payable screen. Every bill with something still owed is shown,
 * whether it is due next quarter or long overdue; paid and void bills are a
 * click away. Bills are filed in a collapsible folder per supplier, most
 * urgent first inside each; the List layout groups them by how soon they are due.
 */
export function PayablesPanel({ bills, accounts, payees, receipts, openRef, trail, feeRules, isAdmin, today, userName }: PayablesPanelProps) {
  const router = useRouter();
  const open = openRef ? bills.find((bill) => bill.ref === openRef) ?? null : null;
  const [view, setView] = useState<View>("outstanding");
  const [layout, setLayout] = useState<FolderLayout>("folders");
  const [query, setQuery] = useState("");
  const expanded = useFolderToggle(open ? companyOf(open) : null);
  const [adding, setAdding] = useState(false);
  /** The company a new bill was started for, from its folder. */
  const [addingFor, setAddingFor] = useState<{ name: string; ref: string | null } | null>(null);
  const [fromReceipt, setFromReceipt] = useState<UnbilledReceipt | null>(null);
  const [choosingReceipt, setChoosingReceipt] = useState(false);
  const [editing, setEditing] = useState<BillSummary | null>(null);
  const [paying, setPaying] = useState<BillSummary | null>(null);
  const [, startNavigation] = useTransition();

  const active = accounts.filter((account) => account.active);
  const outstanding = bills.filter((bill) => bill.outstandingCents > 0);

  const select = (ref: string | null) => {
    startNavigation(() =>
      router.replace(ref ? `/finance?tab=payables&bill=${encodeURIComponent(ref)}` : "/finance?tab=payables", { scroll: false }),
    );
  };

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

  const searching = query.trim() !== "";
  /** The AP sheet's columns; the List layout adds the supplier in front, since it mixes suppliers. */
  const columns = layout === "list" ? 11 : 10;
  const shown = useMemo(() => {
    const inView =
      view === "paid"
        ? bills.filter((bill) => bill.state === "Paid")
        : view === "void"
          ? bills.filter((bill) => bill.state === "Void")
          : outstanding;
    return inView.filter((bill) => billMatches(bill, query));
  }, [bills, outstanding, view, query]);
  /** While searching, every folder with a match is open, so the matches show. */
  const isOpen = (key: string) => searching || expanded.isOpen(key);

  const byDue =
    view === "outstanding"
      ? AP_STATUS_GROUPS.map((group) => ({ ...group, bills: shown.filter((bill) => bill.group === group.key) })).filter((group) => group.bills.length > 0)
      : [{ key: view, label: "", bills: shown }];

  const folders = buildFolders(shown, (bill) => ({
    key: companyOf(bill),
    name: bill.payee,
    outstandingCents: bill.outstandingCents,
    alert: bill.outstandingCents > 0 && bill.daysUntilDue < 0,
  }));
  /** Inside a folder, the most urgent bills first: the same order as the List. */
  const urgent = byDue.flatMap((group) => group.bills);
  const groups: { key: string; label: string; folder?: CompanyFolder; bills: BillSummary[] }[] =
    layout === "folders"
      ? folders.map((folder) => ({
          key: folder.key,
          label: "",
          folder,
          bills: urgent.filter((bill) => companyOf(bill) === folder.key),
        }))
      : byDue;

  const views: { id: View; label: string; count: number }[] = [
    { id: "outstanding", label: "Outstanding", count: outstanding.length },
    { id: "paid", label: "Paid", count: bills.filter((bill) => bill.state === "Paid").length },
    { id: "void", label: "Void", count: bills.filter((bill) => bill.state === "Void").length },
  ];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Which bills">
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
            <SearchInput placeholder="Search supplier, CSI/DR, PO, cheque, OR..." value={query} onChange={setQuery} width={260} />
            <LayoutToggle layout={layout} onChange={setLayout} />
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
            <table style={{ width: "100%", minWidth: layout === "list" ? 1180 : 1020, borderCollapse: "collapse" }}>
              <thead>
                <tr>
                  {layout === "list" && <th style={TH}>Supplier</th>}
                  <th style={TH}>Date</th>
                  <th style={TH}>CSI / DR / SI #</th>
                  <th style={TH}>PO #</th>
                  <th style={{ ...TH, textAlign: "right" }}>Amount</th>
                  <th style={TH}>Due date</th>
                  <th style={TH}>OR date</th>
                  <th style={TH}>OR #</th>
                  <th style={TH}>Check #</th>
                  <th style={{ ...TH, textAlign: "right" }}>Balance</th>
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
                        noun="bill"
                        alertLabel="overdue"
                        colSpan={columns}
                        onToggle={() => expanded.toggle(group.key)}
                        onAdd={() => setAddingFor({ name: group.folder!.name, ref: group.bills[0]?.supplierRef ?? null })}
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
                                background:
                                  groupTone(group.key as NonNullable<BillSummary["group"]>) === "negative"
                                    ? "var(--status-negative)"
                                    : groupTone(group.key as NonNullable<BillSummary["group"]>) === "warning"
                                      ? "var(--status-warning)"
                                      : "var(--text-muted)",
                              }}
                            />
                            <strong style={{ fontSize: "12.5px" }}>{group.label}</strong>
                            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
                              {group.bills.length} · {formatMoney(sum(group.bills))}
                            </span>
                          </span>
                        </td>
                      </tr>
                    )}
                    {(!group.folder || isOpen(group.key)) &&
                      group.bills.map((bill) => {
                      const paper = paperColumns(bill.payments);
                      const overdue = bill.outstandingCents > 0 && bill.daysUntilDue < 0;
                      return (
                      <tr
                        key={bill.ref}
                        tabIndex={0}
                        onClick={() => select(bill.ref)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter") select(bill.ref);
                        }}
                        style={{ cursor: "pointer", background: bill.ref === openRef ? "var(--surface-active)" : "transparent" }}
                      >
                        {layout === "list" && (
                          <td style={TD}>
                            <span className="flex flex-col leading-tight">
                              <span style={{ fontWeight: 600 }}>{bill.payee}</span>
                              <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>{bill.ref}</span>
                            </span>
                          </td>
                        )}
                        <td style={{ ...TD, whiteSpace: "nowrap" }}>{formatQuoteDay(bill.billDate)}</td>
                        <td style={TD}>
                          <span className="flex flex-col leading-tight">
                            <span>{bill.reference || "—"}</span>
                            {layout === "folders" && (
                              <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>{bill.ref}</span>
                            )}
                          </span>
                        </td>
                        <td style={{ ...TD, whiteSpace: "nowrap" }}>{bill.poNumber || "—"}</td>
                        <td style={MONEY}>{formatMoney(bill.amountCents)}</td>
                        <td style={{ ...TD, whiteSpace: "nowrap" }}>
                          <span className="flex flex-col leading-tight">
                            <span>{formatQuoteDay(bill.dueDate)}</span>
                            {bill.outstandingCents > 0 && (
                              <span style={{ fontSize: "11px", color: overdue ? "var(--status-negative)" : "var(--text-muted)", fontWeight: overdue ? 600 : 400 }}>
                                {dueLabel(bill.dueDate, today)}
                              </span>
                            )}
                          </span>
                        </td>
                        <td style={{ ...TD, whiteSpace: "nowrap" }}>{paper.orDate ? formatQuoteDay(paper.orDate) : "—"}</td>
                        <td style={TD}>{paper.orNo || "—"}</td>
                        <td style={TD}>{paper.checkNo || "—"}</td>
                        <td style={{ ...MONEY, fontWeight: 700 }}>{formatMoney(bill.outstandingCents)}</td>
                        <td style={{ ...TD, maxWidth: 240, color: "var(--text-secondary)" }}>
                          <span className="flex flex-wrap items-center gap-1.5" style={{ marginBottom: bill.remarks ? 3 : 0 }}>
                            <StateBadge state={bill.state} />
                            {paper.checkNo && !paper.orNo && bill.state !== "Void" && <span style={{ fontSize: "11px", color: "var(--status-warning)", fontWeight: 600 }}>OR not in yet</span>}
                          </span>
                          {bill.remarks && (
                            <span style={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{bill.remarks}</span>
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
                        ? `No ${view === "outstanding" ? "outstanding" : view} bills match “${query.trim()}”.`
                        : view === "outstanding"
                        ? bills.length === 0
                          ? "No bills yet. Enter each supplier invoice, utility bill, rent and payroll as a bill: that is how costs and payables are recorded."
                          : "Nothing is owed. Every bill is paid."
                        : view === "paid"
                          ? "No bill has been paid in full yet."
                          : "No void bills."}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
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
      {(adding || addingFor || fromReceipt || editing) && (
        <BillModal
          bill={editing}
          company={addingFor}
          receipt={fromReceipt}
          payees={payees}
          accounts={active}
          feeRules={feeRules}
          today={today}
          defaultPerson={userName}
          onClose={() => {
            setAdding(false);
            setAddingFor(null);
            setFromReceipt(null);
            setEditing(null);
          }}
          onSaved={(ref) => {
            setAdding(false);
            setAddingFor(null);
            setFromReceipt(null);
            setEditing(null);
            select(ref);
          }}
        />
      )}
      {paying && <PayBillModal bill={paying} accounts={active} feeRules={feeRules} today={today} onClose={() => setPaying(null)} />}
      {choosingReceipt && (
        <Modal title="Supplier receipts with no bill" icon="truck" width={620} onClose={() => setChoosingReceipt(false)}>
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
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setChoosingReceipt(false);
                    setFromReceipt(receipt);
                  }}
                >
                  Make bill
                </Button>
              </div>
            ))}
          </div>
        </Modal>
      )}
    </>
  );
}
