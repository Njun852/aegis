"use client";

import Link from "next/link";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { figureRowsAction } from "@/app/actions/finance";
import { Modal } from "@/components/forms/form-kit";
import { Button, Icon } from "@/components/ui";
import { expenseHref } from "@/lib/expenses";
import { formatMoney, formatSignedMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import { rowCount } from "@/lib/figure-rows";
import type { ExpenseSection, Figure, SourceRow } from "@/types";

/** Rows drawn at a time in one section; a bank balance can be thousands. */
const SHOW_STEP = 200;

/**
 * One part of what a number is made of. Net income is sales (+) and costs
 * (-); the position is five parts. A single figure is one section.
 */
export interface DrillSection {
  label: string;
  figure: Figure;
  sign: 1 | -1;
  /** For expenses: the section they are in, so a row opens beside its own sheet. */
  section?: ExpenseSection;
  /** The rows are bills still owed, which open in Payables. Any other bill is an expense, and opens in Expenses. */
  owed?: boolean;
}

export interface DrillRequest {
  title: string;
  subtitle?: string;
  sections: DrillSection[];
  /** The number on screen, which the rows must add up to. */
  shownCents: number;
}

/** Where a row's record lives, so every line opens the record itself. */
export function rowHref(row: SourceRow, { section, owed = false }: Pick<DrillSection, "section" | "owed"> = {}): string | null {
  if (row.kind === "invoice") return `/finance?tab=receivables&invoice=${encodeURIComponent(row.ref)}`;
  if (row.kind === "bill") return owed ? `/finance?tab=payables&bill=${encodeURIComponent(row.ref)}` : expenseHref(row.ref, row.dateKey, section);
  if (row.kind === "purchase") {
    return row.ref.startsWith("GR-") ? `/suppliers/receipts/${encodeURIComponent(row.ref)}` : `/quotations/jobs/${encodeURIComponent(row.ref.split(" ")[0])}`;
  }
  if (row.accountRef) return `/finance?tab=accounts&account=${encodeURIComponent(row.accountRef)}`;
  return null;
}

const KIND: Record<SourceRow["kind"], string> = {
  invoice: "Invoice",
  bill: "Bill",
  purchase: "Purchase",
  payment: "Payment",
  opening: "Opening balance",
  unentered: "Not entered yet",
  count: "Count",
};

/**
 * Every record behind a figure, and their total set against the figure shown.
 * The check at the foot is the drill-down promise made visible: if the two
 * ever disagree, it says so in red instead of hiding it.
 */
export function DrillModal({
  request,
  accountNames,
  onClose,
}: {
  request: DrillRequest;
  accountNames: Record<string, string>;
  onClose: () => void;
}) {
  // A long figure comes without its rows (see `holdRows`): they are fetched now.
  const [fetched, setFetched] = useState<Record<string, SourceRow[]>>({});
  const [failed, setFailed] = useState<string | null>(null);
  const [shown, setShown] = useState<Record<string, number>>({});
  useEffect(() => {
    let current = true;
    for (const section of request.sections) {
      const later = section.figure.later;
      if (!later) continue;
      figureRowsAction(later.source, later.path)
        .then((result) => {
          if (!current) return;
          if (result.ok) setFetched((done) => ({ ...done, [later.path]: result.rows }));
          else setFailed(result.error);
        })
        .catch(() => {
          if (current) setFailed("The records could not be loaded. Check the connection and open it again.");
        });
    }
    return () => {
      current = false;
    };
  }, [request]);
  const rowsOf = (figure: Figure): SourceRow[] | null => (figure.later ? (fetched[figure.later.path] ?? null) : figure.rows);
  const loading = request.sections.some((section) => rowsOf(section.figure) === null);

  const total = request.sections.reduce(
    (sum, section) => sum + section.sign * (rowsOf(section.figure) ?? []).reduce((inner, row) => inner + row.amountCents, 0),
    0,
  );
  const matches = total === request.shownCents;
  const lines = request.sections.reduce((count, section) => count + rowCount(section.figure), 0);

  return (
    <Modal title={request.title} icon="layers" width={700} onClose={onClose}>
      {request.subtitle && <span style={{ fontSize: "12px", color: "var(--text-secondary)" }}>{request.subtitle}</span>}
      {request.sections.map((section) => (
        <section key={section.label} className="flex flex-col gap-1.5">
          {request.sections.length > 1 && (
            <div className="flex items-baseline justify-between gap-3">
              <strong style={{ fontSize: "12.5px" }}>
                {section.sign < 0 ? "Less " : ""}
                {section.label}
              </strong>
              <span style={{ fontSize: "12.5px", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                {section.sign < 0 ? "-" : ""}
                {formatMoney(section.figure.cents)}
              </span>
            </div>
          )}
          <div style={{ border: "1px solid var(--border-default)", borderRadius: 12, overflow: "hidden" }}>
            {rowsOf(section.figure) === null && (
              <div style={{ padding: "10px 12px", fontSize: "12px", color: failed ? "var(--status-negative)" : "var(--text-muted)" }}>
                {failed ?? `Loading ${rowCount(section.figure).toLocaleString("en-US")} records…`}
              </div>
            )}
            {rowsOf(section.figure)?.length === 0 && (
              <div style={{ padding: "10px 12px", fontSize: "12px", color: "var(--text-muted)" }}>No records.</div>
            )}
            {(rowsOf(section.figure) ?? []).slice(0, shown[section.label] ?? SHOW_STEP).map((row) => {
              const href = rowHref(row, section);
              const account = row.accountRef ? accountNames[row.accountRef] : undefined;
              const label = (
                <span className="flex min-w-0 flex-1 flex-col leading-tight">
                  <span style={{ fontSize: "12.5px", overflowWrap: "anywhere" }}>
                    {account && row.kind !== "opening" && row.kind !== "unentered" ? `${account} · ` : ""}
                    {row.label}
                  </span>
                  <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>
                    {KIND[row.kind]} · {row.ref}
                  </span>
                </span>
              );
              return (
                <div key={`${row.kind}-${row.ref}`} className="flex items-center gap-3" style={{ padding: "8px 12px", borderBottom: "1px solid var(--gray-50)" }}>
                  <span style={{ width: 84, flex: "0 0 auto", fontSize: "11.5px", color: "var(--text-muted)" }}>{formatQuoteDay(row.dateKey)}</span>
                  {href ? (
                    <Link href={href} onClick={onClose} className="flex min-w-0 flex-1 items-center gap-1.5" style={{ color: "inherit", textDecoration: "none" }}>
                      {label}
                      <span style={{ color: "var(--text-muted)" }}>
                        <Icon name="chevron-right" size={13} />
                      </span>
                    </Link>
                  ) : (
                    label
                  )}
                  <span
                    style={{
                      fontSize: "12.5px",
                      fontWeight: 600,
                      fontVariantNumeric: "tabular-nums",
                      whiteSpace: "nowrap",
                      color: row.amountCents < 0 ? "var(--status-negative)" : "var(--text-primary)",
                    }}
                  >
                    {row.amountCents < 0 ? formatSignedMoney(row.amountCents) : formatMoney(row.amountCents)}
                  </span>
                </div>
              );
            })}
            {(() => {
              const rows = rowsOf(section.figure) ?? [];
              const limit = shown[section.label] ?? SHOW_STEP;
              if (rows.length <= limit) return null;
              return (
                <div className="flex items-center justify-between gap-3" style={{ padding: "8px 12px", fontSize: "12px", color: "var(--text-muted)" }}>
                  <span>
                    Showing {limit.toLocaleString("en-US")} of {rows.length.toLocaleString("en-US")}
                  </span>
                  <span className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => setShown((now) => ({ ...now, [section.label]: limit + SHOW_STEP }))}>
                      Show {Math.min(SHOW_STEP, rows.length - limit)} more
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setShown((now) => ({ ...now, [section.label]: rows.length }))}>
                      Show all
                    </Button>
                  </span>
                </div>
              );
            })()}
          </div>
        </section>
      ))}
      {loading ? (
        <div className="flex items-center gap-2" style={{ padding: "10px 12px", borderRadius: 12, background: "var(--gray-25)", fontSize: "12px", color: "var(--text-secondary)" }}>
          <Icon name={failed ? "alert-triangle" : "loader"} size={15} />
          {failed ?? `Loading ${lines.toLocaleString("en-US")} records…`}
        </div>
      ) : (
        <div
          className="flex items-center justify-between gap-3"
          style={{
            padding: "10px 12px",
            borderRadius: 12,
            background: matches ? "var(--status-positive-soft, var(--gray-25))" : "var(--status-negative-soft)",
            color: matches ? "var(--text-primary)" : "var(--status-negative)",
          }}
        >
          <span className="flex items-center gap-2" style={{ fontSize: "12px" }}>
            <Icon name={matches ? "check-circle-2" : "alert-triangle"} size={15} />
            {lines} {lines === 1 ? "record" : "records"}, adding up to {formatMoney(total)}
            {matches ? ": the figure shown." : `, but the figure shown is ${formatMoney(request.shownCents)}.`}
          </span>
          <strong style={{ fontSize: "13px", fontVariantNumeric: "tabular-nums" }}>{formatMoney(total)}</strong>
        </div>
      )}
    </Modal>
  );
}

/** A number on a report that opens into its records. */
export function FigureButton({
  children,
  onClick,
  style,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  style?: CSSProperties;
  /** Read out instead of the bare number. */
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${label}: show the records`}
      title="Show the records behind this figure"
      style={{
        border: "none",
        background: "none",
        padding: 0,
        font: "inherit",
        color: "inherit",
        cursor: "pointer",
        textAlign: "inherit",
        textDecoration: "underline dotted",
        textDecorationColor: "var(--text-muted)",
        textUnderlineOffset: 4,
        fontVariantNumeric: "tabular-nums",
        ...style,
      }}
    >
      {children}
    </button>
  );
}
