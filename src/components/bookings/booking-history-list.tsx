import type { BookingEventKind, BookingHistory } from "@/types";

const DOTS: Record<BookingEventKind, string> = {
  created: "var(--accent-primary)",
  status: "var(--status-positive)",
  rescheduled: "var(--status-warning)",
  details: "var(--gray-400)",
  customer: "var(--status-info)",
  vehicle: "var(--status-info)",
  source: "var(--gray-400)",
};

/** What happened to one booking, newest first: what, when and by whom. */
export function BookingHistoryList({ history }: { history: BookingHistory | null }) {
  // A booking just made is open before its history has come back with it.
  if (!history) {
    return <span style={{ fontSize: "12px", color: "var(--text-muted)" }}>Loading history…</span>;
  }

  return (
    <ol style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 9 }}>
      {history.events.map((event, index) => (
        <li key={index} style={{ display: "flex", alignItems: "flex-start", gap: "10px" }}>
          <span
            style={{
              width: 7,
              height: 7,
              borderRadius: "var(--radius-pill)",
              background: DOTS[event.kind],
              marginTop: 5,
              flex: "0 0 auto",
            }}
          />
          <span style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", lineHeight: 1.35 }}>
            <span style={{ fontSize: "12px", fontWeight: 600, textWrap: "pretty", overflowWrap: "anywhere" }}>
              {event.detail}
            </span>
            <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
              {event.at}
              {event.by && ` · ${event.by}`}
            </span>
          </span>
        </li>
      ))}
      {!history.complete && (
        <li style={{ fontSize: "11px", color: "var(--text-muted)" }}>
          This booking is older than the history, so earlier changes are not listed.
        </li>
      )}
    </ol>
  );
}
