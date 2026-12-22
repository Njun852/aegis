"use client";

import { useState } from "react";
import { Chip } from "@/components/costing/records-panel";
import { Icon, IconButton } from "@/components/ui";
import { HistoryTimeline } from "./history-timeline";
import type { FinanceEventLine } from "@/types";

const SHOWN = [
  { key: "all", label: "All", actions: null },
  { key: "edited", label: "Edited", actions: ["bill.corrected", "payment.papers"] },
  { key: "deleted", label: "Deleted", actions: ["bill.voided"] },
  { key: "added", label: "Added", actions: ["bill.created"] },
  { key: "documents", label: "Documents", actions: ["attachment.added"] },
] as const;

/**
 * Everything done to the expenses, the latest first: who added, edited or
 * deleted which, when and why, with the old and new values. Each opens its
 * entry over this list, a deleted one too.
 */
export function ExpenseHistoryDrawer({
  events,
  limit,
  names,
  onOpen,
  onClose,
}: {
  events: FinanceEventLine[];
  /** The most that are loaded, to say so when there may be more. */
  limit: number;
  /** What each expense is, by ref. */
  names: Record<string, string>;
  onOpen: (ref: string) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = useState<(typeof SHOWN)[number]["key"]>("all");
  const actions: readonly string[] | null = SHOWN.find((entry) => entry.key === shown)!.actions;
  const lines = actions ? events.filter((event) => actions.includes(event.action)) : events;

  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 70, background: "rgba(23,28,37,.18)" }} />
      <aside
        aria-label="Expense history"
        style={{
          position: "fixed",
          top: 0,
          right: 0,
          bottom: 0,
          width: 540,
          maxWidth: "94vw",
          zIndex: 71,
          background: "var(--surface-card)",
          borderLeft: "1px solid var(--border-default)",
          boxShadow: "var(--shadow-popover)",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <div className="flex items-start gap-3" style={{ padding: "16px 16px 14px", borderBottom: "1px solid var(--border-subtle)" }}>
          <span style={{ width: 38, height: 38, flex: "0 0 auto", borderRadius: 10, background: "var(--accent-soft)", color: "var(--accent-primary)", display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
            <Icon name="clock" size={18} />
          </span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontFamily: "var(--font-display)", fontSize: "16px", fontWeight: 700 }}>Expense history</div>
            <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>
              {events.length === limit ? `The latest ${limit} changes, every section and month` : "Every section and month"}
            </span>
          </div>
          <IconButton icon="x" size={32} label="Close history" onClick={onClose} />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto" style={{ padding: 16 }}>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Which changes">
            {SHOWN.map((entry) => (
              <Chip key={entry.key} label={entry.label} active={shown === entry.key} onClick={() => setShown(entry.key)} />
            ))}
          </div>
          {lines.length > 0 ? (
            <HistoryTimeline key={shown} history={lines} noun="Expense" first={30} nameOf={(ref) => names[ref] ?? ""} onOpen={onOpen} />
          ) : (
            <span style={{ fontSize: "12.5px", color: "var(--text-muted)" }}>Nothing here yet.</span>
          )}
        </div>
      </aside>
    </>
  );
}
