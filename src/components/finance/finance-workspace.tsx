"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type ReactNode } from "react";
import { Icon } from "@/components/ui";
import { FINANCE_TABS, defaultFinanceTab, type FinanceTab } from "@/lib/finance-tabs";

/** The Finance screen's title and tabs; each tab brings its own panel. */
export function FinanceWorkspace({
  tab,
  isAdmin,
  alerts,
  children,
}: {
  tab: FinanceTab;
  isAdmin: boolean;
  /** How many items need attention on each tab, shown beside its name. */
  alerts: Partial<Record<FinanceTab, number>>;
  children: ReactNode;
}) {
  const router = useRouter();
  // The tab asked for shows as chosen at once, and the current one dims,
  // while the next one's figures are worked out on the server.
  const [pending, startNavigation] = useTransition();
  const [asked, setAsked] = useState<FinanceTab | null>(null);
  const go = (next: FinanceTab) => {
    setAsked(next);
    startNavigation(() => router.replace(next === defaultFinanceTab(isAdmin) ? "/finance" : `/finance?tab=${next}`, { scroll: false }));
  };
  const current = pending && asked ? asked : tab;

  return (
    <div className="flex flex-col gap-3.5">
      <div>
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
          Finance
        </h2>
        </div>
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Finance view">
        {FINANCE_TABS.filter((item) => isAdmin || !item.adminOnly).map((item, index, shown) => {
          const active = current === item.id;
          const count = alerts[item.id] ?? 0;
          // A thin rule between the owner's reports and the working tabs.
          const divider = index > 0 && shown[index - 1].adminOnly && !item.adminOnly;
          return (
            <span key={item.id} className="flex items-center gap-1">
              {divider && <span aria-hidden style={{ width: 1, height: 18, background: "var(--border-default)", margin: "0 6px" }} />}
              <button
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => go(item.id)}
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
                <Icon name={pending && active ? "loader" : item.icon} size={14} className={pending && active ? "animate-spin" : undefined} />
                {item.label}
                {count > 0 && (
                  <span
                    style={{
                      minWidth: 18,
                      height: 18,
                      padding: "0 5px",
                      borderRadius: 999,
                      background: "var(--status-negative)",
                      color: "#fff",
                      fontSize: "10.5px",
                      fontWeight: 700,
                      display: "inline-flex",
                      alignItems: "center",
                      justifyContent: "center",
                    }}
                  >
                    {count}
                  </span>
                )}
              </button>
            </span>
          );
        })}
      </div>
      <div aria-busy={pending} style={{ opacity: pending ? 0.55 : 1, pointerEvents: pending ? "none" : undefined, transition: "opacity var(--dur-fast) var(--ease-standard)" }}>
        {children}
      </div>
    </div>
  );
}
