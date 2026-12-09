"use client";

import { Fragment, useState, useTransition } from "react";
import type { CSSProperties } from "react";
import { listSendRecipientsAction } from "@/app/actions/text-blast";
import { KIND_LABEL, STATUS_BADGE } from "@/components/text-blast/labels";
import { Badge, Icon } from "@/components/ui";
import type { SmsSend, SmsSendRecipient, SmsStatus } from "@/types";

const GRID =
  "grid gap-3 items-start grid-cols-[minmax(0,1fr)_150px] wide:grid-cols-[112px_130px_minmax(0,1fr)_84px_180px]";

/** The order a send's statuses are listed in: what needs a look first. */
const STATUS_ORDER: SmsStatus[] = ["failed", "queued", "sent", "expired"];

/**
 * Past sends, newest first: when each went out, who sent it, the message, how
 * many people it went to and where their texts stand. Opening a send loads
 * its recipients one by one, each with the status the Outbox shows.
 */
export function SendHistory({ sends }: { sends: SmsSend[] }) {
  const [open, setOpen] = useState<string | null>(null);
  /**
   * Recipients already loaded, keyed by the send and its status counts: once
   * a refresh shows a text has moved on, the old list is not reused.
   */
  const [loaded, setLoaded] = useState<Record<string, SmsSendRecipient[] | "failed">>({});
  const [loading, startLoading] = useTransition();

  const cacheKey = (send: SmsSend) => `${send.key}|${STATUS_ORDER.map((status) => send.statuses[status]).join(",")}`;

  const toggle = (send: SmsSend) => {
    if (open === send.key) {
      setOpen(null);
      return;
    }
    setOpen(send.key);
    const key = cacheKey(send);
    if (Array.isArray(loaded[key])) return;
    startLoading(async () => {
      try {
        const recipients = await listSendRecipientsAction(send.key);
        setLoaded((current) => ({ ...current, [key]: recipients }));
      } catch {
        setLoaded((current) => ({ ...current, [key]: "failed" }));
      }
    });
  };

  if (sends.length === 0) {
    return (
      <div style={{ padding: "30px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)" }}>
        Nothing has been sent yet. Each message sent from New message, each reminder sent by hand and each
        automatic run that writes texts shows here.
      </div>
    );
  }

  return (
    <>
      <div className={GRID} style={HEAD}>
        <Label className="hidden wide:block">Sent</Label>
        <Label className="hidden wide:block">By</Label>
        <Label>Message</Label>
        <Label className="hidden wide:block">To</Label>
        <Label>Delivery</Label>
      </div>
      {sends.map((send) => {
        const expanded = open === send.key;
        const recipients = loaded[cacheKey(send)];
        const people = `${send.recipients} ${send.recipients === 1 ? "person" : "people"}`;
        return (
          <Fragment key={send.key}>
            <button
              type="button"
              className={GRID}
              aria-expanded={expanded}
              aria-label={`${expanded ? "Hide" : "Show"} who the ${send.at} send went to`}
              onClick={() => toggle(send)}
              style={{ ...ROW_BUTTON, ...ROW, background: expanded ? "var(--surface-inset)" : "transparent" }}
            >
              <span className="hidden min-w-0 flex-col leading-tight wide:flex">
                <span style={CELL}>{send.at}</span>
                {send.ref && <span style={MONO}>{send.ref}</span>}
              </span>
              <span className="hidden wide:block" style={{ ...CELL, color: send.by === "Not recorded" ? "var(--text-muted)" : undefined }}>
                {send.by}
              </span>
              <span className="flex min-w-0 items-start gap-1.5">
                <span
                  style={{
                    color: "var(--text-muted)",
                    display: "inline-flex",
                    paddingTop: 2,
                    transform: expanded ? "rotate(90deg)" : undefined,
                    transition: "transform 140ms ease",
                  }}
                >
                  <Icon name="chevron-right" size={13} />
                </span>
                <span className="flex min-w-0 flex-col">
                  <span style={{ ...CELL, whiteSpace: "normal", overflowWrap: "anywhere", color: "var(--text-secondary)" }}>
                    {send.body}
                  </span>
                  <span style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: 2 }}>
                    {KIND_LABEL[send.kind] ?? "Automatic"} · {send.segments} {send.segments === 1 ? "text" : "texts"} in all
                    {send.leftOut > 0 ? ` · ${send.leftOut} left out` : ""}
                    {/* On a narrow screen the When, By and To columns fold in here. */}
                    <span className="wide:hidden">
                      {" "}
                      · {send.at} · {send.by} · {people}
                    </span>
                  </span>
                </span>
              </span>
              <span className="hidden wide:block" style={{ ...CELL, fontVariantNumeric: "tabular-nums" }}>{people}</span>
              <span className="flex min-w-0 flex-wrap gap-1">
                {STATUS_ORDER.filter((status) => send.statuses[status] > 0).map((status) => (
                  <Badge key={status} tone={STATUS_BADGE[status].tone} icon={STATUS_BADGE[status].icon}>
                    {send.statuses[status]} {STATUS_BADGE[status].label.toLowerCase()}
                  </Badge>
                ))}
                {send.recipients === 0 && <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>No texts on file</span>}
              </span>
            </button>

            {expanded && (
              <div style={{ padding: "4px 10px 10px 30px", borderBottom: "1px solid var(--gray-50)", background: "var(--surface-inset)" }}>
                {recipients === undefined || (loading && !Array.isArray(recipients)) ? (
                  <span role="status" style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
                    Loading who it went to…
                  </span>
                ) : recipients === "failed" ? (
                  <span role="alert" style={{ fontSize: "11.5px", color: "var(--status-negative)" }}>
                    The recipients could not be loaded. Open the send again to retry.
                  </span>
                ) : recipients.length === 0 ? (
                  <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>No texts on file for this send.</span>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
                    {recipients.map((recipient) => {
                      const badge = STATUS_BADGE[recipient.status];
                      return (
                        <li
                          key={recipient.ref}
                          className="grid items-start gap-3 grid-cols-[minmax(0,1fr)_150px] wide:grid-cols-[200px_minmax(0,1fr)_200px]"
                          style={{ padding: "7px 0", borderBottom: "1px solid var(--border-subtle)" }}
                        >
                          <span className="flex min-w-0 flex-col leading-tight">
                            <span style={CELL}>{recipient.name || "Typed-in number"}</span>
                            <span style={{ ...MUTED, fontVariantNumeric: "tabular-nums" }}>
                              {recipient.to} · {recipient.ref}
                            </span>
                          </span>
                          <span
                            className="hidden wide:block"
                            style={{ fontSize: "11.5px", lineHeight: "16px", color: "var(--text-secondary)", overflowWrap: "anywhere" }}
                          >
                            {recipient.body}
                          </span>
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span>
                              <Badge tone={badge.tone} icon={badge.icon}>{badge.label}</Badge>
                            </span>
                            <span style={{ fontSize: "10.5px", color: "var(--text-muted)", overflowWrap: "anywhere" }}>
                              {recipient.statusNote}
                              {recipient.sent ? ` · ${recipient.sent}` : ""}
                            </span>
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </Fragment>
        );
      })}
    </>
  );
}

function Label({ children, className }: { children: string; className?: string }) {
  return (
    <span
      className={className}
      style={{ fontSize: "var(--text-overline-size)", letterSpacing: ".1em", textTransform: "uppercase", color: "var(--text-muted)" }}
    >
      {children}
    </span>
  );
}

const HEAD: CSSProperties = { padding: "0 10px 8px", borderBottom: "1px solid var(--border-subtle)" };
const ROW: CSSProperties = { padding: "10px", borderBottom: "1px solid var(--gray-50)" };
const ROW_BUTTON: CSSProperties = {
  width: "100%",
  // Longhands only, so the row's bottom rule from ROW still shows.
  borderTop: "none",
  borderLeft: "none",
  borderRight: "none",
  font: "inherit",
  color: "inherit",
  textAlign: "left",
  cursor: "pointer",
};
const CELL: CSSProperties = { fontSize: "12.5px", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const MUTED: CSSProperties = { fontSize: "11px", color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const MONO: CSSProperties = { fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--text-muted)" };
