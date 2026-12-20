import Link from "next/link";
import { Badge, Button, Icon } from "@/components/ui";
import { getStatusStyle } from "@/lib/bookings";
import type { QuoteBookingOption } from "@/types";

const LINK: React.CSSProperties = { color: "var(--accent-primary)", textDecoration: "none" };

/**
 * The booking a new quotation was started from, at the top of the form. It is
 * picked on the From booking tab; its customer and car are already filled in.
 * What was asked for is shown here to quote from, never typed into the lines:
 * the parts and labor are for staff to decide. Saving the quotation confirms the booking, which then
 * follows its job order.
 */
export function BookingStart({ booking, onRemove }: { booking: QuoteBookingOption; onRemove: () => void }) {
  return (
    <section
      aria-label="From booking"
      className="flex flex-wrap items-center gap-3"
      style={{
        padding: "11px 13px",
        border: "1px solid var(--border-default)",
        borderRadius: 12,
        background: "var(--surface-card)",
        boxShadow: "var(--shadow-card)",
      }}
    >
      <span
        style={{
          width: 32,
          height: 32,
          flex: "0 0 auto",
          borderRadius: 9,
          background: "var(--accent-soft)",
          color: "var(--accent-primary)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="calendar" size={16} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5" style={{ minWidth: 220, fontSize: "11.5px", color: "var(--text-secondary)" }}>
        <span className="flex flex-wrap items-center gap-2">
          <strong style={{ fontSize: "12.5px", color: "var(--text-primary)" }}>
            {booking.customer}
          </strong>
          <Badge tone={getStatusStyle(booking.status).tone}>{booking.status}</Badge>
        </span>
        <span>
          <Link href={`/bookings?booking=${encodeURIComponent(booking.ref)}`} style={LINK}>
            {booking.ref}
          </Link>
          {` · ${booking.day}, ${booking.time}`}
          {booking.status === "Pending" ? " · Saving this quotation confirms the booking." : ""}
        </span>
        {booking.service.trim() && (
          <span style={{ overflowWrap: "anywhere" }}>
            Asked for: <strong style={{ color: "var(--text-primary)" }}>{booking.service}</strong>
          </span>
        )}
        {booking.quotedAs && (
          <span style={{ color: "var(--status-warning)" }}>This booking already has quotation {booking.quotedAs}. Saving makes another.</span>
        )}
        {booking.notes && <span style={{ overflowWrap: "anywhere" }}>Booking notes: {booking.notes}</span>}
      </span>
      <Link href="/quotations?tab=bookings" style={{ ...LINK, fontSize: "12px", fontWeight: 600 }}>
        Choose another
      </Link>
      <Button size="sm" variant="secondary" onClick={onRemove}>
        Remove
      </Button>
    </section>
  );
}
