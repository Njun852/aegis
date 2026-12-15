"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { CELL, SELECT } from "@/components/forms/form-kit";
import { Icon, SearchInput } from "@/components/ui";
import { filterRecords, monthLabel, monthTotals, recordTotals, waitsForDr, type UseFilter } from "@/lib/costing";
import { formatPeso } from "@/lib/quotations";
import { JobsPanel } from "./jobs-panel";
import { RecordsPanel } from "./records-panel";
import { SheetsPanel, type SheetQuery } from "./sheets-panel";
import type { CostingData, DateKey, InventorySheet } from "@/types";

export type CostingTab = "records" | "jobs" | "sheets";

/**
 * Costing, filled by itself and only read: a job order's parts appear when it
 * is made, at their quoted cost, and take the real supplier, PO, invoice and
 * cost as those are entered on the job order. Parts for stock and the shop
 * come from purchase orders. It is opened from Finance, whose Expenses hold
 * the costing sheet itself: this is the same purchases job by job, and the
 * Inventory form.
 */
export function CostingWorkspace({
  data,
  sheet,
  today,
  tab,
  search: initialSearch,
  suppliersEnabled,
  quotesEnabled,
}: {
  data: CostingData;
  /** Loaded only for the Inventory sheet. */
  sheet: InventorySheet | null;
  today: DateKey;
  tab: CostingTab;
  search: string;
  suppliersEnabled: boolean;
  quotesEnabled: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState(initialSearch);
  const [use, setUse] = useState<UseFilter>("all");
  const [loading, startNavigation] = useTransition();

  const visible = useMemo(() => filterRecords(data.records, { use, search }), [data.records, use, search]);
  const totals = recordTotals(data.records);
  const month = monthTotals(data.jobs, data.month);
  const noDr = data.records.filter(waitsForDr).length;

  const go = (next: { tab?: CostingTab; month?: string }) => {
    const params = new URLSearchParams();
    const nextTab = next.tab ?? tab;
    if (nextTab !== "jobs") params.set("tab", nextTab);
    params.set("month", next.month ?? data.month);
    startNavigation(() => router.replace(`/costing?${params}`, { scroll: false }));
  };

  const showSheet = (query: SheetQuery) => {
    const params = new URLSearchParams({ tab: "sheets", month: data.month, ...query });
    startNavigation(() => router.replace(`/costing?${params}`, { scroll: false }));
  };

  const exportParams = new URLSearchParams({ month: data.month });
  if (use !== "all") exportParams.set("use", use);
  if (search.trim()) exportParams.set("q", search.trim());

  const stats = [
    { label: "Parts charged", value: formatPeso(month.chargedCents), icon: "file-text" },
    { label: month.estimated ? "Parts cost (part quoted)" : "Parts cost", value: formatPeso(month.costCents), icon: "wallet" },
    {
      label: month.withoutCost ? `Profit on parts · ${month.withoutCost} ${month.withoutCost === 1 ? "job" : "jobs"} without a cost left out` : "Profit on parts",
      value: formatPeso(month.profitCents),
      icon: "trending-up",
    },
    { label: "Bought for stock and shop", value: formatPeso(totals.stock + totals.shop), icon: "package" },
  ];
  const tabs: { id: CostingTab; label: string; icon: string; count?: number }[] = [
    { id: "jobs", label: "Jobs", icon: "car" },
    { id: "records", label: "Records", icon: "list" },
    { id: "sheets", label: "Inventory sheet", icon: "file-text" },
  ];

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <Link href={`/finance?tab=expenses&section=costing&month=${data.month}`} style={{ fontSize: "12.5px", color: "var(--text-secondary)", textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 5 }}>
          <Icon name="arrow-left" size={13} />
          Finance · Costing sheet
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
            Costing
          </h2>
          <div className="flex flex-wrap items-center gap-2.5">
            <SearchInput
              placeholder={tab === "jobs" ? "Search DR, plate, customer, part..." : "Search part, plate, DR, PO..."}
              value={search}
              onChange={setSearch}
              width={250}
            />
            {/* The sheets pick their own days. */}
            {tab !== "sheets" && (
              <select
                aria-label="Month"
                style={{ ...SELECT, ...CELL, width: "auto", height: "var(--control-height)", paddingRight: 30, backgroundColor: "var(--surface-card)" }}
                value={data.month}
                disabled={loading}
                onChange={(event) => go({ month: event.target.value })}
              >
                {data.months.map((month) => (
                  <option key={month} value={month}>
                    {monthLabel(month)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {tab !== "sheets" && (
          <div className="grid grid-cols-2 gap-3 wide:grid-cols-4" style={{ opacity: loading ? 0.6 : 1 }}>
            {stats.map((stat) => (
              <div
                key={stat.label}
                style={{
                  background: "var(--surface-card)",
                  border: "1px solid var(--border-default)",
                  borderRadius: "var(--radius-md)",
                  boxShadow: "var(--shadow-card)",
                  padding: "12px 14px",
                  display: "flex",
                  alignItems: "center",
                  gap: "11px",
                  minWidth: 0,
                }}
              >
                <span style={{ width: 32, height: 32, flex: "0 0 auto", borderRadius: "9px", background: "var(--accent-soft)", color: "var(--accent-primary)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
                  <Icon name={stat.icon} size={15} />
                </span>
                <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.2, minWidth: 0 }}>
                  <span style={{ fontFamily: "var(--font-display)", fontSize: "17px", fontWeight: 700, letterSpacing: "-.02em", fontVariantNumeric: "tabular-nums", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {stat.value}
                  </span>
                  <span style={{ fontSize: "11px", color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {stat.label}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Costing view">
          {tabs.map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => go({ tab: item.id })}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
                  height: 32,
                  padding: "0 13px",
                  border: "none",
                  borderRadius: "var(--radius-sm)",
                  cursor: "pointer",
                  fontFamily: "var(--font-body)",
                  fontSize: "12.5px",
                  fontWeight: active ? 700 : 500,
                  color: active ? "var(--text-accent)" : "var(--text-secondary)",
                  background: active ? "var(--accent-soft)" : "transparent",
                }}
              >
                <Icon name={item.icon} size={14} />
                {item.label}
              </button>
            );
          })}
          {tab === "records" && (
            // A download, so a plain link: the browser saves the file and the page stays.
            <a
              href={`/api/costing/export?${exportParams}`}
              className="ml-auto inline-flex items-center gap-1.5"
              style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--accent-primary)", textDecoration: "none" }}
            >
              <Icon name="arrow-down" size={14} />
              Export to Excel ({visible.length})
            </a>
          )}
        </div>

        {tab === "sheets" ? (
          sheet && (
            <SheetsPanel sheet={sheet} today={today} search={search} loading={loading} onQuery={showSheet} />
          )
        ) : tab === "records" ? (
          <RecordsPanel
            records={visible}
            total={data.records.length}
            noDr={noDr}
            use={use}
            onUse={setUse}
            month={data.month}
            suppliersEnabled={suppliersEnabled}
            quotesEnabled={quotesEnabled}
          />
        ) : (
          <JobsPanel
            jobs={data.jobs}
            search={search}
            month={data.month}
            quotesEnabled={quotesEnabled}
          />
        )}

        <span style={{ fontSize: "11px", color: "var(--text-muted)", textWrap: "pretty" }}>
          Nothing is typed here. Job orders fill it when they are made, and purchase orders add parts for stock and the
          shop. Costs and profit stay internal.
        </span>
      </div>

    </>
  );
}
