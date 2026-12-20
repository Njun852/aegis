"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Icon } from "@/components/ui";
import { ColumnLabel } from "@/components/forms/form-kit";
import { bookingMatches, groupByDay } from "@/lib/booking-flow";
import { activateOnKey } from "@/lib/interaction";
import type { QuoteBookingOption } from "@/types";

const GRID = "grid gap-3 items-center grid-cols-[92px_minmax(0,1fr)_auto]";

/**
 * The From booking tab: the open bookings by day, by date and name only.
 * Picking one opens a new quotation with its customer and car filled in. One
 * that already has a quotation is on its own list and opens that instead.
 */
export function BookingsPanel({ bookings, search }: { bookings: QuoteBookingOption[]; search: string }) {
  const router = useRouter();
  const [quoted, setQuoted] = useState(false);
  // One "now" for the whole screen, so the headings agree.
  const [now] = useState(() => new Date());
  const listed = useMemo(() => bookings.filter((booking) => (booking.quotedRef !== null) === quoted), [bookings, quoted]);
  const visible = useMemo(() => listed.filter((booking) => bookingMatches(booking, search)), [listed, search]);
  const quotedCount = bookings.filter((booking) => booking.quotedRef !== null).length;

  return (
    <section
      style={{
        background: "var(--surface-card)",
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-card)",
        padding: "12px 12px 10px",
        display: "flex",
        flexDirection: "column",
        gap: "10px",
        minWidth: 0,
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Chip label="No quotation yet" count={bookings.length - quotedCount} active={!quoted} onClick={() => setQuoted(false)} />
        <Chip label="Has a quotation" count={quotedCount} active={quoted} onClick={() => setQuoted(true)} />
        <span className="ml-auto" style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
          {visible.length} of {listed.length} shown
        </span>
      </div>

      <div className={GRID} style={{ padding: "0 10px 8px", borderBottom: "1px solid var(--border-subtle)" }}>
        <ColumnLabel>When</ColumnLabel>
        <ColumnLabel>Customer</ColumnLabel>
        <span />
      </div>

      {groupByDay(visible, now).map((group) => (
        <div key={group.label} role="group" aria-label={group.label} style={{ display: "flex", flexDirection: "column" }}>
          <span style={{ padding: "4px 10px", fontSize: "12px", fontWeight: 700, color: "var(--text-secondary)" }}>{group.label}</span>
          {group.bookings.map((booking) => {
            const action = booking.quotedRef ? `Open ${booking.quotedAs}` : "Make quotation";
            const open = () =>
              router.push(
                booking.quotedRef
                  ? `/quotations/${encodeURIComponent(booking.quotedRef)}`
                  : `/quotations/new?booking=${encodeURIComponent(booking.ref)}`,
              );
            return (
              <div
                key={booking.ref}
                role="link"
                tabIndex={0}
                aria-label={`${action}: ${booking.customer}, ${booking.day}, ${booking.ref}`}
                onClick={open}
                onKeyDown={activateOnKey(open)}
                className={`${GRID} hover:bg-[var(--surface-hover)]`}
                style={{ padding: "10px", borderRadius: "10px", cursor: "pointer", borderBottom: "1px solid var(--gray-50)" }}
              >
                <Pair top={booking.day} under={booking.time} />
                <Pair top={booking.customer} under={[booking.company, booking.ref].filter((text) => text && text !== booking.customer).join(" · ")} />
                <span
                  className="inline-flex min-w-0 items-center justify-end gap-1"
                  style={{ fontSize: "12px", fontWeight: 600, color: "var(--accent-primary)" }}
                >
                  <span className="hidden truncate sm:block">{action}</span>
                  <Icon name="chevron-right" size={14} />
                </span>
              </div>
            );
          })}
        </div>
      ))}

      {visible.length === 0 && (
        <div style={{ padding: "30px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)", textWrap: "pretty" }}>
          {search.trim() && listed.length > 0
            ? "No bookings match this search."
            : quoted
              ? "No open booking has a quotation yet."
              : "No open bookings are waiting for a quotation."}
        </div>
      )}
    </section>
  );
}

function Chip({ label, count, active, onClick }: { label: string; count: number; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "7px",
        height: 30,
        padding: "0 12px",
        borderRadius: "var(--radius-pill)",
        border: `1px solid ${active ? "var(--blue-200)" : "var(--border-default)"}`,
        cursor: "pointer",
        fontFamily: "var(--font-body)",
        fontSize: "12px",
        fontWeight: active ? 700 : 500,
        color: active ? "var(--blue-600)" : "var(--text-primary)",
        background: active ? "var(--accent-soft)" : "var(--surface-card)",
      }}
    >
      {label}
      <span style={{ fontVariantNumeric: "tabular-nums", color: "var(--text-muted)" }}>{count}</span>
    </button>
  );
}

function Pair({ top, under }: { top: string; under: string }) {
  return (
    <span className="flex min-w-0 flex-col leading-tight">
      <Line>{top}</Line>
      <Line muted>{under || " "}</Line>
    </span>
  );
}

function Line({ children, muted }: { children: React.ReactNode; muted?: boolean }) {
  return (
    <span
      className="block truncate"
      style={{
        fontSize: muted ? "11px" : "12.5px",
        fontWeight: muted ? 400 : 500,
        color: muted ? "var(--text-muted)" : "var(--text-primary)",
        fontVariantNumeric: "tabular-nums",
      }}
    >
      {children}
    </span>
  );
}
