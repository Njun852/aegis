"use client";

import { useState } from "react";
import { Avatar, Badge, Button, Icon, IconButton } from "@/components/ui";
import { dayTally, longDayLabel } from "@/lib/booking-calendar";
import { formatCode } from "@/lib/booking-slots";
import { getStatusStyle } from "@/lib/bookings";
import type { Booking, BookingHistory } from "@/types";
import { BookingHistoryList } from "./booking-history-list";

export interface DayBookingsModalProps {
  dateKey: string;
  today: boolean;
  /** Every booking on the day, whatever the filters, so the list adds up to the count clicked. */
  bookings: Booking[];
  /**
   * Bookings made on this day for another day, not cancelled. Given only from
   * the "today" tile, whose right-hand number counts them too.
   */
  madeThatDay?: Booking[];
  histories: Record<string, BookingHistory>;
  onOpen: (ref: string) => void;
  onClose: () => void;
}

/**
 * The bookings behind a day's "confirmed / booked" count. Cancelled ones are not
 * in that count, so they are listed apart. Each opens its drawer in place of
 * this list, or unfolds its history here.
 */
export function DayBookingsModal({
  dateKey,
  today,
  bookings,
  madeThatDay,
  histories,
  onOpen,
  onClose,
}: DayBookingsModalProps) {
  const [historyRef, setHistoryRef] = useState<string | null>(null);
  const tally = dayTally(bookings, dateKey);
  const madeForLater = [...(madeThatDay ?? [])].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const inOrder = [...bookings].sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const booked = inOrder.filter((booking) => booking.status !== "Cancelled");
  const cancelled = inOrder.filter((booking) => booking.status === "Cancelled");

  const row = (booking: Booking) => {
    const unfolded = historyRef === booking.ref;
    return (
      <li
        key={booking.ref}
        style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", overflow: "hidden" }}
      >
        <div className="flex flex-wrap items-center gap-2.5" style={{ padding: "10px 12px" }}>
          <button
            type="button"
            onClick={() => onOpen(booking.ref)}
            aria-label={`Open ${booking.customer}, ${formatCode(booking.code)}`}
            className="flex min-w-[220px] flex-1 items-center gap-2.5 text-left"
            style={{ border: "none", background: "none", padding: 0, cursor: "pointer", font: "inherit", color: "inherit" }}
          >
            <Avatar name={booking.customer} size={32} />
            <span className="flex min-w-0 flex-col" style={{ gap: 1 }}>
              <span style={{ fontSize: "13px", fontWeight: 600, overflowWrap: "anywhere" }}>{booking.customer}</span>
              <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", overflowWrap: "anywhere" }}>
                {booking.dateKey !== dateKey ? `${booking.day} · ` : ""}
                {booking.time} · {booking.service} · {booking.staff}
              </span>
              <span style={{ fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>
                {formatCode(booking.code)} · {booking.ref}
              </span>
            </span>
          </button>
          <Badge tone={getStatusStyle(booking.status).tone}>{booking.status}</Badge>
          <Button
            size="sm"
            variant="outline"
            icon="clock"
            aria-expanded={unfolded}
            onClick={() => setHistoryRef(unfolded ? null : booking.ref)}
          >
            History
          </Button>
        </div>
        {unfolded && (
          <div style={{ padding: "12px 14px", borderTop: "1px solid var(--border-subtle)", background: "var(--gray-25)" }}>
            <BookingHistoryList history={histories[booking.ref] ?? null} />
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-6">
      <div onClick={onClose} className="absolute inset-0" style={{ background: "rgba(23,28,37,.28)" }} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Bookings on ${longDayLabel(dateKey)}`}
        className="relative flex max-h-full w-full max-w-[640px] flex-col overflow-hidden"
        style={{
          background: "var(--surface-card)",
          border: "1px solid var(--border-default)",
          borderRadius: "var(--radius-xl)",
          boxShadow: "var(--shadow-popover)",
        }}
      >
        <div
          className="flex flex-none items-center gap-3"
          style={{ padding: "16px 18px", borderBottom: "1px solid var(--border-subtle)" }}
        >
          <span
            style={{
              width: 30,
              height: 30,
              flex: "0 0 auto",
              borderRadius: "var(--radius-sm)",
              background: "var(--accent-soft)",
              color: "var(--accent-primary)",
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="calendar" size={15} />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <span style={{ fontFamily: "var(--font-display)", fontSize: "15px", fontWeight: 700, letterSpacing: "-.01em" }}>
              {today ? "Booked today" : "Booked"} · {tally.booked + madeForLater.length}
            </span>
            <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
              {longDayLabel(dateKey)} · {tally.confirmed} confirmed, {tally.booked - tally.confirmed} not confirmed yet
              {madeThatDay ? ` · ${madeForLater.length} made ${today ? "today" : "this day"} for another day` : ""}
            </span>
          </span>
          <IconButton icon="x" size={32} label="Close" onClick={onClose} />
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto" style={{ padding: "16px 18px" }}>
          {madeThatDay && (
            <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
              Appointments {today ? "today" : "this day"}
            </span>
          )}
          {booked.length === 0 && (
            <p style={{ margin: 0, fontSize: "12.5px", color: "var(--text-muted)" }}>Nothing booked on this day.</p>
          )}
          {booked.length > 0 && (
            <ul className="flex flex-col gap-2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
              {booked.map(row)}
            </ul>
          )}
          {madeForLater.length > 0 && (
            <>
              <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
                Booked {today ? "today" : "this day"} for another day
              </span>
              <ul className="flex flex-col gap-2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {madeForLater.map(row)}
              </ul>
            </>
          )}
          {cancelled.length > 0 && (
            <>
              <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>Cancelled, not counted</span>
              <ul className="flex flex-col gap-2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {cancelled.map(row)}
              </ul>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
