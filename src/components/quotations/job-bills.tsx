"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { jobBillFormAction } from "@/app/actions/finance";
import { useToast } from "@/components/layout/toast-provider";
import { Badge, Button } from "@/components/ui";
import { formatPeso, formatQuoteDay } from "@/lib/quotations";
import type { BillPayState, JobBill, JobBillForm } from "@/types";

// Opened on demand: loaded the first time, not with the page.
const BillModal = dynamic(() => import("@/components/finance/bill-modal").then((mod) => mod.BillModal));

const STATE_TONE: Record<BillPayState, "positive" | "warning" | "neutral"> = { Paid: "positive", "Part paid": "warning", Unpaid: "warning", Void: "neutral" };

/**
 * The supplier invoices this job order's parts were bought on, each with its
 * bill or a button to make one. A bill made here is tied to the purchases it
 * is for, so the statement counts their cost once; one typed into Payables
 * with no invoice number would count it again.
 */
export function JobBills({ jobRef, bills }: { jobRef: string; bills: JobBill[] }) {
  const router = useRouter();
  const toast = useToast();
  const [form, setForm] = useState<JobBillForm | null>(null);
  const [pending, startTransition] = useTransition();
  if (bills.length === 0) return null;

  const open = (entry: JobBill) =>
    startTransition(async () => {
      const result = await jobBillFormAction(jobRef, entry.receiptRefs[0]);
      if (!result.ok) {
        toast({ tone: "error", title: "No bill made", description: result.error, key: "job-bill" });
        router.refresh();
        return;
      }
      setForm(result.form);
    });

  return (
    <section
      aria-label="Supplier bills"
      style={{ background: "var(--surface-card)", border: "1px solid var(--border-default)", borderRadius: "var(--radius-lg)", boxShadow: "var(--shadow-card)", padding: "12px 16px" }}
    >
      <h3 style={{ margin: 0, fontSize: "13px", fontWeight: 700 }}>Supplier bills</h3>
      <span style={{ fontSize: "11.5px", color: "var(--text-muted)", textWrap: "pretty" }}>
        The parts&rsquo; cost is counted already. A bill made here goes to Payables as what is owed, and is never counted as a second cost.
      </span>
      <ul style={{ listStyle: "none", margin: "8px 0 0", padding: 0 }}>
        {bills.map((entry) => (
          <li
            key={entry.receiptRefs[0]}
            className="flex flex-wrap items-center gap-x-3 gap-y-2"
            style={{ padding: "9px 0", borderTop: "1px solid var(--border-subtle)", fontSize: "12.5px" }}
          >
            <span className="flex min-w-0 flex-col" style={{ flex: "1 1 200px" }}>
              <span style={{ fontWeight: 600 }}>{entry.supplierName}</span>
              <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                {[
                  entry.receiptNo ? `Invoice ${entry.receiptNo}` : "No invoice no.",
                  entry.poNumber && `PO ${entry.poNumber}`,
                  `${entry.parts} ${entry.parts === 1 ? "part" : "parts"}`,
                  formatQuoteDay(entry.receivedDate),
                  entry.otherJobs.length > 0 && `also for ${entry.otherJobs.join(", ")}`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </span>
            <span style={{ fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{formatPeso(entry.totalCents)}</span>
            {entry.bill ? (
              <span className="inline-flex items-center gap-2">
                <Link href={`/finance?tab=payables&bill=${encodeURIComponent(entry.bill.ref)}`} style={{ color: "var(--text-accent)", fontWeight: 600, textDecoration: "none" }}>
                  {entry.bill.ref}
                </Link>
                <Badge tone={STATE_TONE[entry.bill.state]}>{entry.bill.state}</Badge>
              </span>
            ) : entry.noBill ? (
              <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>No bill needed: {entry.noBill}</span>
            ) : (
              <Button size="sm" variant="secondary" icon="file-text" disabled={pending} onClick={() => open(entry)}>
                Create bill
              </Button>
            )}
          </li>
        ))}
      </ul>
      {form && (
        <BillModal
          bill={null}
          receipt={form.receipt}
          payees={[]}
          accounts={form.accounts}
          feeRules={form.feeRules}
          docTypes={form.docTypes}
          today={form.today}
          defaultPerson={form.userName}
          onClose={() => setForm(null)}
          onSaved={() => setForm(null)}
        />
      )}
    </section>
  );
}
