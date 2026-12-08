"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition, type CSSProperties, type ReactNode } from "react";
import { setClientDocTypeAction } from "@/app/actions/finance";
import { useToast } from "@/components/layout/toast-provider";
import { Icon } from "@/components/ui";
import { DOC_TYPE_LABEL, DOC_TYPE_NAME, DOC_TYPES, type ClientDocType, type ClientSide } from "@/lib/finance-clients";

/**
 * The look of the Payables and Receivables sheets, as on Costing → Sheets: a
 * black header over plain grid rows, on paper that is the same in either theme.
 */

export { clientKey, clientPath, recordMatches, sameName } from "@/lib/finance-clients";

// ---- The sheet's look, as on Costing → Sheets ---------------------------------

/** A sheet of paper, the same in either theme, as the costing sheets are. */
export const PAPER: CSSProperties = { background: "#fff", color: "#111" };

export const SHEET_TH: CSSProperties = {
  position: "sticky",
  top: 0,
  zIndex: 1,
  background: "#000",
  color: "#fff",
  fontWeight: 700,
  padding: "8px 8px",
  textAlign: "center",
  whiteSpace: "nowrap",
};

export const SHEET_TD: CSSProperties = { border: "1px solid #d9d9d9", padding: "5px 8px", verticalAlign: "top" };

export const SHEET_MONEY: CSSProperties = { ...SHEET_TD, textAlign: "right", whiteSpace: "nowrap" };

/** Small grey text under a cell's main value. */
export const SHEET_SUB: CSSProperties = { display: "block", fontSize: "10.5px", color: "#6b6b6b", marginTop: 1 };

/** A client page's sheet: the bare table, no card behind it, scrolling sideways and down with its header held in view. */
export function SheetTable({ minWidth, head, children }: { minWidth: number; head: ReactNode; children: ReactNode }) {
  return (
    <div className="overflow-auto" style={{ maxHeight: "72vh", minWidth: 0 }}>
      <table
        style={{
          ...PAPER,
          width: "100%",
          minWidth,
          borderCollapse: "collapse",
          fontSize: "12px",
          fontVariantNumeric: "tabular-nums",
        }}
      >
        <thead>{head}</thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

// ---- The client lists on the Finance tabs, in the app's own table style ---------

export const LIST_TH: CSSProperties = {
  padding: "8px 10px",
  fontSize: "var(--text-overline-size)",
  letterSpacing: ".08em",
  textTransform: "uppercase",
  color: "var(--text-muted)",
  fontWeight: 500,
  textAlign: "left",
  whiteSpace: "nowrap",
  borderBottom: "1px solid var(--border-subtle)",
};

export const LIST_TD: CSSProperties = { padding: "9px 10px", fontSize: "12.5px", borderBottom: "1px solid var(--gray-50)", verticalAlign: "top" };

export const LIST_MONEY: CSSProperties = { ...LIST_TD, textAlign: "right", fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" };

export const LIST_TOTAL: CSSProperties = { ...LIST_TD, fontWeight: 700, borderTop: "1px solid var(--border-default)", borderBottom: "none" };

/** Small muted text under a list cell's main value. */
export const LIST_SUB: CSSProperties = { display: "block", fontSize: "11px", color: "var(--text-muted)", marginTop: 1 };

/** The clients list: a card holding a plain table, as the Finance tabs' other lists are. */
export function ListTable({ minWidth, head, children }: { minWidth: number; head: ReactNode; children: ReactNode }) {
  return (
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
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", minWidth, borderCollapse: "collapse" }}>
          <thead>{head}</thead>
          <tbody>{children}</tbody>
        </table>
      </div>
    </section>
  );
}

/** The kind of document a client goes by, as a small tag in the lists. */
export function DocTag({ type }: { type: ClientDocType | null }) {
  return (
    <span
      style={{
        display: "inline-block",
        minWidth: 34,
        padding: "1px 7px",
        borderRadius: 999,
        fontSize: "11px",
        fontWeight: 700,
        textAlign: "center",
        color: type ? "var(--text-accent)" : "var(--text-muted)",
        background: type ? "var(--accent-soft)" : "var(--surface-inset)",
      }}
    >
      {type ? DOC_TYPE_LABEL[type] : "Not set"}
    </span>
  );
}

/**
 * The one document a client goes by, picked on their page: DR, CSI or SI.
 * Labels the number column and the number field of every new record.
 */
export function DocTypePicker({ side, clientKey, value }: { side: ClientSide; clientKey: string; value: ClientDocType | null }) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const pick = (type: ClientDocType) => {
    if (type === value) return;
    startTransition(async () => {
      const result = await setClientDocTypeAction(side, clientKey, type);
      if (!result.ok) {
        toast({ tone: "error", title: "Not saved", description: result.error, key: "finance-doc-type" });
        return;
      }
      toast({ tone: "success", title: `Goes by ${DOC_TYPE_NAME[type]} (${DOC_TYPE_LABEL[type]})`, key: "finance-doc-type" });
      router.refresh();
    });
  };
  return (
    <span className="flex flex-wrap items-center gap-2">
      <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>Document</span>
      <span
        role="radiogroup"
        aria-label="Document this client goes by"
        className="flex items-center"
        style={{
          padding: 2,
          gap: 2,
          border: `1px solid ${value ? "var(--border-default)" : "var(--status-warning)"}`,
          borderRadius: 999,
          background: "var(--surface-card)",
          opacity: pending ? 0.6 : 1,
        }}
      >
        {DOC_TYPES.map((type) => {
          const on = value === type;
          return (
            <button
              key={type}
              type="button"
              role="radio"
              aria-checked={on}
              title={DOC_TYPE_NAME[type]}
              disabled={pending}
              onClick={() => pick(type)}
              style={{
                height: 24,
                padding: "0 11px",
                border: "none",
                borderRadius: 999,
                cursor: pending ? "wait" : "pointer",
                fontFamily: "var(--font-body)",
                fontSize: "12px",
                fontWeight: on ? 700 : 500,
                color: on ? "var(--text-accent)" : "var(--text-secondary)",
                background: on ? "var(--accent-soft)" : "transparent",
              }}
            >
              {DOC_TYPE_LABEL[type]}
            </button>
          );
        })}
      </span>
      {!value && <span style={{ fontSize: "11.5px", color: "var(--status-warning)", fontWeight: 600 }}>Pick one</span>}
    </span>
  );
}

/** A header cell. */
export function Th({ children, right }: { children?: ReactNode; right?: boolean }) {
  return (
    <th scope="col" style={{ ...SHEET_TH, textAlign: right ? "right" : "center" }}>
      {children}
    </th>
  );
}

/** The totals ruled under a sheet. */
export const SHEET_TOTAL: CSSProperties = { ...SHEET_TD, fontWeight: 700, background: "#f2f2f2", borderTop: "2px solid #111" };

/** A row that opens something: the pointer, and a tint while it is the one open. */
export function rowStyle(active: boolean, muted = false): CSSProperties {
  return {
    cursor: "pointer",
    background: active ? "#e8f0fe" : muted ? "#fafafa" : "#fff",
    color: muted ? "#6b6b6b" : undefined,
  };
}

/** "All", "Outstanding" and the like, above a sheet. */
export function ViewChips<T extends string>({
  label,
  views,
  value,
  onChange,
}: {
  label: string;
  views: { id: T; label: string; count: number }[];
  value: T;
  onChange: (view: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label={label}>
      {views.map((entry) => {
        const on = value === entry.id;
        return (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(entry.id)}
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
  );
}

/** A client page's title: back to the Finance tab, the client's name, and its actions. */
export function ClientHeader({
  side,
  name,
  detail,
  actions,
}: {
  side: ClientSide;
  name: string;
  /** "Customer CUS-0004 · 12 invoices" and the like. */
  detail: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Link
        href={`/finance?tab=${side}`}
        className="inline-flex items-center gap-1.5 self-start"
        style={{ fontSize: "12.5px", color: "var(--text-secondary)", textDecoration: "none" }}
      >
        <Icon name="arrow-left" size={14} />
        Finance · {side === "receivables" ? "Receivables" : "Payables"}
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="flex min-w-0 flex-col">
          <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
            {name}
          </h2>
          <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>{detail}</span>
        </span>
        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </div>
  );
}
