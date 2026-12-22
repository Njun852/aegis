"use client";

import Link from "next/link";
import { useState } from "react";
import { deleteExpenseAction } from "@/app/actions/finance";
import { Badge, Button, Icon, IconButton } from "@/components/ui";
import { expenseSection } from "@/lib/expenses";
import { dueLabel, expenseCategoryLabel } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { StateBadge } from "./bill-badges";
import { ExpenseModal, PayBillModal } from "./lazy";
import { PaymentFeeLine } from "./payment-fee-line";
import { PaymentPapersLine } from "./payment-papers-field";
import { AuditLines, RecordTrailPanel } from "./record-trail";
import { useVoid } from "./use-void";
import type { BillSummary, FeeRule, MoneyAccountSummary, RecordTrail } from "@/types";

const LABEL = { width: 92, flex: "0 0 auto", fontSize: "11.5px", color: "var(--text-muted)" };

/**
 * One expense, beside the sheet it was clicked on: what it is, what paid it,
 * its supporting documents and every change made to it. It is edited and
 * deleted here, and both stay in its history.
 */
export function ExpenseDrawer({
  bill,
  trail,
  accounts,
  feeRules,
  isAdmin,
  today,
  userName,
  onClose,
}: {
  bill: BillSummary;
  trail: RecordTrail;
  /** Active accounts, and the one that paid it whatever became of it. */
  accounts: MoneyAccountSummary[];
  feeRules: FeeRule[];
  /** Keeps the books: may delete, and change what was paid. */
  isAdmin: boolean;
  today: string;
  userName: string;
  onClose: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [paying, setPaying] = useState(false);
  const remove = useVoid(deleteExpenseAction, "It is out of the sheets and totals, and stays in the expense history with the reason.", {
    words: { ask: "Why is this being deleted?", confirm: "Delete", busy: "Deleting…", done: "deleted", failed: "Not deleted" },
    onDone: onClose,
  });
  const deleted = bill.state === "Void";
  const payments = bill.payments.filter((payment) => payment.status === "recorded");
  const paidCents = payments.reduce((sum, payment) => sum + payment.amountCents + (payment.fee?.cents ?? 0), 0);
  const active = accounts.filter((account) => account.active);
  const byVoucher = bill.payments.some((payment) => payment.pcvNo && payment.pcvNo === bill.reference);

  const details = [
    ...(deleted ? [{ label: "Deleted", value: bill.voidReason }] : []),
    { label: "Goes under", value: expenseSection(bill.section).heading },
    ...(bill.payee.trim().toLowerCase() === bill.line.trim().toLowerCase() ? [] : [{ label: "Paid to", value: bill.payee }]),
    { label: "Date", value: formatQuoteDay(bill.billDate) },
    ...(bill.outstandingCents > 0 ? [{ label: "Due date", value: `${formatQuoteDay(bill.dueDate)} · ${dueLabel(bill.dueDate, today)}` }] : []),
    ...(bill.reference && !byVoucher ? [{ label: "Reference no.", value: bill.reference }] : []),
    { label: "Counts under", value: `${expenseCategoryLabel(bill.category)} on the Income Report` },
    ...(bill.remarks ? [{ label: "Particulars", value: bill.remarks }] : []),
  ];

  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 72, background: "rgba(23,28,37,.18)" }} />
      <aside
        aria-label={`Expense ${bill.ref}`}
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: 520,
          maxWidth: "94vw",
          zIndex: 73,
          background: "var(--surface-card)",
          borderLeft: "1px solid var(--border-default)",
          boxShadow: "var(--shadow-popover)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div className="flex items-start gap-3" style={{ padding: "16px 16px 14px", borderBottom: "1px solid var(--border-subtle)" }}>
          <span style={{ width: 38, height: 38, flex: "0 0 auto", borderRadius: 10, background: "var(--accent-soft)", color: "var(--accent-primary)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="receipt" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-display)", fontSize: "16px", fontWeight: 700, overflowWrap: "anywhere" }}>{bill.line}</div>
            <div className="flex flex-wrap items-center gap-2" style={{ marginTop: 3 }}>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>{bill.ref}</span>
              {deleted ? <Badge tone="negative">Deleted</Badge> : <StateBadge state={bill.state} />}
            </div>
          </div>
          <span style={{ fontFamily: "var(--font-display)", fontSize: "18px", fontWeight: 700, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap", textDecoration: deleted ? "line-through" : "none" }}>
            {formatMoney(bill.amountCents)}
          </span>
          <IconButton icon="x" size={32} label="Close" onClick={onClose} />
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto" style={{ padding: 16 }}>
          <div className="flex flex-col gap-2" style={{ padding: "12px 14px", border: "1px solid var(--border-default)", borderRadius: 14 }}>
            {details.map((row) => (
              <div key={row.label} className="flex items-start gap-2.5">
                <span style={LABEL}>{row.label}</span>
                <span style={{ flex: 1, minWidth: 0, fontSize: "12.5px", fontWeight: 500, overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}>{row.value}</span>
              </div>
            ))}
            {bill.receiptRef && (
              <div className="flex items-start gap-2.5">
                <span style={LABEL}>Receipt</span>
                <span className="flex flex-wrap gap-x-2">
                  {[bill.receiptRef, ...bill.moreReceiptRefs].map((ref) => (
                    <Link key={ref} href={`/suppliers/receipts/${encodeURIComponent(ref)}`} style={{ fontSize: "12.5px", color: "var(--text-accent)" }}>
                      {ref}
                    </Link>
                  ))}
                </span>
              </div>
            )}
            {(deleted ? bill.payments : payments).map((payment) => (
              <div key={payment.ref} className="flex items-start gap-2.5">
                <span style={LABEL}>{deleted ? "Was paid from" : "Paid from"}</span>
                <span className="flex min-w-0 flex-1 flex-col" style={{ fontSize: "12.5px", fontWeight: 500 }}>
                  <span>
                    {payment.accountName}
                    {payment.pcvNo && ` · ${payment.pcvNo}`}
                    {payments.length > 1 && ` · ${formatMoney(payment.amountCents)}`}
                    {payment.paidOn !== bill.billDate && ` · ${formatQuoteDay(payment.paidOn)}`}
                  </span>
                  <PaymentFeeLine payment={payment} />
                  {!payment.pcvNo && !deleted && <PaymentPapersLine payment={payment} side="out" today={today} />}
                </span>
              </div>
            ))}
            {bill.outstandingCents > 0 && (
              <div className="flex items-start gap-2.5">
                <span style={LABEL}>Still to pay</span>
                <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--status-negative)" }}>{formatMoney(bill.outstandingCents)}</span>
              </div>
            )}
          </div>

          <RecordTrailPanel recordRef={bill.ref} trail={trail} canAttach={!deleted} noun="Expense" />
          <AuditLines audit={bill.audit} />
        </div>

        {!deleted && (
          <div className="flex flex-col gap-2" style={{ padding: "13px 16px", borderTop: "1px solid var(--border-subtle)", background: "var(--gray-25)" }}>
            {remove.target === bill.ref ? (
              <>
                <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>
                  Deletes {bill.line} for {formatMoney(bill.amountCents)}
                  {payments.length > 0 && ` and puts ${formatMoney(paidCents)} back in ${[...new Set(payments.map((payment) => payment.accountName))].join(" and ")}`}.
                </span>
                {remove.form}
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <Button icon="pen-line" onClick={() => setEditing(true)}>
                  Edit
                </Button>
                {bill.outstandingCents > 0 && (
                  <Button variant="secondary" icon="credit-card" onClick={() => setPaying(true)} disabled={active.length === 0}>
                    Record payment
                  </Button>
                )}
                {isAdmin ? (
                  <Button variant="ghost" icon="trash-2" onClick={() => remove.setTarget(bill.ref)}>
                    Delete
                  </Button>
                ) : (
                  <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>Only an owner, accounting or an administrator can delete it.</span>
                )}
              </div>
            )}
          </div>
        )}
      </aside>

      {editing && (
        <ExpenseModal
          section={bill.section}
          expense={bill}
          canMoveMoney={isAdmin}
          accounts={accounts}
          feeRules={feeRules}
          today={today}
          startDate={bill.billDate}
          userName={userName}
          onClose={() => setEditing(false)}
        />
      )}
      {paying && <PayBillModal bill={bill} accounts={active} feeRules={feeRules} today={today} onClose={() => setPaying(false)} />}
    </>
  );
}
