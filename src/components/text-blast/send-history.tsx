"use client";

import { useEffect, useMemo, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { findTextsAction, listSendRecipientsAction } from "@/app/actions/text-blast";
import { Modal } from "@/components/forms/form-kit";
import { FilterChip } from "@/components/text-blast/filter-chip";
import { KIND_LABEL, STATUS_BADGE, STATUS_ORDER } from "@/components/text-blast/labels";
import { Badge, Button, Icon, SearchInput } from "@/components/ui";
import { showMobile } from "@/lib/recipient-file";
import type { SmsFound, SmsSend, SmsSendRecipient, SmsStatus } from "@/types";

const VIEWS: { id: string; label: string; statuses: SmsStatus[] | null }[] = [
  { id: "all", label: "Everything", statuses: null },
  { id: "scheduled", label: "Scheduled", statuses: ["scheduled"] },
  { id: "waiting", label: "Not sent yet", statuses: ["queued", "sending"] },
  { id: "failed", label: "Failed", statuses: ["failed"] },
  { id: "sent", label: "Sent", statuses: ["sent"] },
  { id: "dropped", label: "Never sent", statuses: ["expired", "cancelled"] },
];

/** Letters or digits typed before a search for a person starts. */
const MIN_SEARCH = 3;
/** People drawn at once under an open message. */
const PEOPLE_SHOWN = 100;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/**
 * Every message in one place: what is timed for later on top, then the rest,
 * newest first. Opening one lists each person and what became of their text.
 * Searching looks through every text ever written, by name or number.
 */
export function SendHistory({
  sends,
  pending,
  onCancel,
  onRetry,
}: {
  sends: SmsSend[];
  pending: boolean;
  onCancel: (send: SmsSend) => void;
  onRetry: (send: SmsSend) => void;
}) {
  const [view, setView] = useState("all");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState<SmsSend | null>(null);
  /** Not one text of it has gone out, so all of it can still be called off. */
  const waiting = cancelling !== null && cancelling.sendAt !== null && cancelling.statuses.scheduled > 0;

  const inView = (send: SmsSend, statuses: SmsStatus[] | null) => !statuses || statuses.some((status) => send.statuses[status] > 0);
  const shown = sends.filter((send) => inView(send, VIEWS.find((entry) => entry.id === view)?.statuses ?? null));
  const upcoming = useMemo(
    () => shown.filter((send) => send.statuses.scheduled > 0).sort((a, b) => (a.sendAtIso ?? "").localeCompare(b.sendAtIso ?? "")),
    [shown],
  );
  const past = shown.filter((send) => send.statuses.scheduled === 0);
  const searching = search.trim().length >= MIN_SEARCH;

  const card = (send: SmsSend) => (
    <SendCard
      key={send.key}
      send={send}
      open={open === send.key}
      pending={pending}
      onToggle={() => setOpen(open === send.key ? null : send.key)}
      onCancel={() => setCancelling(send)}
      onRetry={() => onRetry(send)}
    />
  );

  return (
    <section style={CARD}>
      <div className="flex flex-wrap items-center gap-1.5">
        {VIEWS.map((entry) => (
          <FilterChip
            key={entry.id}
            label={entry.label}
            count={sends.filter((send) => inView(send, entry.statuses)).length}
            active={!searching && view === entry.id}
            onClick={() => {
              setSearch("");
              setView(entry.id);
            }}
          />
        ))}
        <span className="ml-auto">
          <SearchInput placeholder="Find a person or number..." value={search} onChange={setSearch} width={240} />
        </span>
      </div>

      {searching ? (
        <FoundTexts term={search.trim()} />
      ) : shown.length === 0 ? (
        <Quiet>{sends.length === 0 ? "Nothing yet. Every message and reminder you send or schedule shows here." : "No messages here."}</Quiet>
      ) : (
        <>
          {upcoming.length > 0 && (
            <>
              <Heading>Going out later</Heading>
              {upcoming.map(card)}
            </>
          )}
          {past.length > 0 && (
            <>
              {upcoming.length > 0 && <Heading>Past messages</Heading>}
              {past.map(card)}
            </>
          )}
        </>
      )}

      {cancelling && (
        <Modal
          title={waiting ? "Cancel this message?" : "Stop the rest?"}
          icon="x"
          width={460}
          onClose={() => setCancelling(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setCancelling(null)}>
                {waiting ? "Keep it" : "Keep sending"}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  onCancel(cancelling);
                  setCancelling(null);
                }}
              >
                {waiting ? `Cancel ${plural(cancelling.cancellable, "text")}` : "Stop the rest"}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0, fontSize: "13px", lineHeight: "20px", textWrap: "pretty" }}>
            {waiting
              ? `It is set for ${cancelling.sendAt}, to ${plural(cancelling.cancellable, "person", "people")}. Nothing has gone out yet.`
              : "Every text that has not gone out yet will be stopped. Those already sent cannot be taken back."}
          </p>
          <p style={QUOTE}>{cancelling.body}</p>
        </Modal>
      )}
    </section>
  );
}

function SendCard({
  send,
  open,
  pending,
  onToggle,
  onCancel,
  onRetry,
}: {
  send: SmsSend;
  open: boolean;
  pending: boolean;
  onToggle: () => void;
  onCancel: () => void;
  onRetry: () => void;
}) {
  const scheduled = send.statuses.scheduled > 0;
  const moving = !scheduled && send.cancellable + send.statuses.sending > 0 && send.statuses.sent + send.statuses.failed > 0;
  const facts = [
    KIND_LABEL[send.kind] ?? "Automatic reminder",
    send.by === "Automatic" ? null : `by ${send.by === "Not recorded" ? "someone not recorded" : send.by}`,
    // What a provider bills, when a long message counts for more than one.
    send.segments !== send.recipients ? `${plural(send.segments, "text")} billed` : null,
    send.fileName ? `from ${send.fileName}` : null,
    !scheduled && send.sendAt ? `timed for ${send.sendAt}` : null,
    send.leftOut > 0 ? `${send.leftOut} left out` : null,
    send.ref,
  ].filter(Boolean);

  return (
    <article style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", overflow: "hidden", flex: "0 0 auto" }}>
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2" style={{ padding: "12px 14px" }}>
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-w-0 flex-col gap-1"
          style={{ flex: "1 1 320px", border: "none", background: "none", padding: 0, font: "inherit", color: "inherit", textAlign: "left", cursor: "pointer" }}
        >
          <span className="flex flex-wrap items-center gap-x-2" style={{ fontSize: "12px" }}>
            <span style={{ display: "inline-flex", color: "var(--text-muted)", transform: open ? "rotate(90deg)" : undefined, transition: "transform 140ms ease" }}>
              <Icon name="chevron-right" size={13} />
            </span>
            <strong>{scheduled ? send.sendAt : send.at}</strong>
            <span style={{ color: "var(--text-muted)" }}>to {plural(send.recipients, "person", "people")}</span>
          </span>
          <span className={open ? undefined : "line-clamp-2"} style={{ fontSize: "13px", lineHeight: "19px", overflowWrap: "anywhere", whiteSpace: open ? "pre-wrap" : undefined }}>
            {send.body}
          </span>
          <span style={{ fontSize: "11px", color: "var(--text-muted)", overflowWrap: "anywhere" }}>{facts.join(" · ")}</span>
        </button>
        <span className="flex flex-col items-start gap-2 sm:items-end">
          <span className="flex flex-wrap gap-1 sm:justify-end">
            {STATUS_ORDER.filter((status) => send.statuses[status] > 0).map((status) => (
              <Badge key={status} tone={STATUS_BADGE[status].tone} icon={STATUS_BADGE[status].icon}>
                {send.statuses[status].toLocaleString("en-US")} {STATUS_BADGE[status].label.toLowerCase()}
              </Badge>
            ))}
            {send.recipients === 0 && <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>No texts on file</span>}
          </span>
          {(send.cancellable > 0 || send.retryable > 0) && (
            <span className="flex flex-wrap gap-1.5">
              {send.retryable > 0 && (
                <Button size="sm" variant="secondary" icon="refresh-cw" disabled={pending} onClick={onRetry} title="Only the ones that never went out. Nobody is texted twice.">
                  Try {plural(send.retryable, "text")} again
                </Button>
              )}
              {send.cancellable > 0 && (
                <Button size="sm" variant="outline" icon="x" disabled={pending} onClick={onCancel}>
                  {scheduled ? "Cancel" : "Stop the rest"}
                </Button>
              )}
            </span>
          )}
        </span>
      </div>
      {moving && <Progress done={send.recipients - send.cancellable - send.statuses.sending} total={send.recipients} />}
      {open && <People send={send} />}
    </article>
  );
}

function Progress({ done, total }: { done: number; total: number }) {
  return (
    <div
      role="progressbar"
      aria-label="Texts gone out"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      style={{ height: 3, background: "var(--surface-inset)" }}
    >
      <div style={{ height: "100%", width: `${(done / Math.max(total, 1)) * 100}%`, background: "var(--accent-primary)", transition: "width var(--dur-slow) var(--ease-standard)" }} />
    </div>
  );
}

/** Who one message went to. Read again whenever its counts move, keeping the last list on screen meanwhile. */
function People({ send }: { send: SmsSend }) {
  const [people, setPeople] = useState<SmsSendRecipient[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [all, setAll] = useState(false);
  const version = STATUS_ORDER.map((status) => send.statuses[status]).join(",");

  useEffect(() => {
    let current = true;
    listSendRecipientsAction(send.key)
      .then((list) => {
        if (!current) return;
        setPeople(list);
        setFailed(false);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [send.key, version]);

  return (
    <div style={{ padding: "4px 14px 10px", borderTop: "1px solid var(--border-subtle)", background: "var(--surface-inset)" }}>
      {people === null ? (
        <Quiet>{failed ? "The list could not be loaded. Close and open it to try again." : "Loading who it went to…"}</Quiet>
      ) : people.length === 0 ? (
        <Quiet>No texts on file for this message.</Quiet>
      ) : (
        <>
          <TextList texts={all ? people : people.slice(0, PEOPLE_SHOWN)} />
          {!all && people.length > PEOPLE_SHOWN && (
            <Button size="sm" variant="ghost" onClick={() => setAll(true)} style={{ marginTop: 6 }}>
              Show all {people.length.toLocaleString("en-US")}
            </Button>
          )}
        </>
      )}
    </div>
  );
}

/** Every text to one person, whichever message it was part of. */
function FoundTexts({ term }: { term: string }) {
  const [found, setFound] = useState<{ term: string; texts: SmsFound[] | null } | null>(null);

  useEffect(() => {
    let current = true;
    const timer = setTimeout(() => {
      findTextsAction(term)
        .then((texts) => current && setFound({ term, texts }))
        .catch(() => current && setFound({ term, texts: null }));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [term]);

  if (!found || found.term !== term) return <Quiet>Searching…</Quiet>;
  if (!found.texts) return <Quiet>The search did not go through. Please try again.</Quiet>;
  if (found.texts.length === 0) return <Quiet>No texts to anyone matching “{term}”.</Quiet>;
  return <TextList texts={found.texts} />;
}

function TextList({ texts }: { texts: (SmsSendRecipient & Partial<SmsFound>)[] }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
      {texts.map((text) => {
        const badge = STATUS_BADGE[text.status];
        return (
          <li
            key={text.ref}
            className="grid items-start gap-3 grid-cols-[minmax(0,1fr)_150px] wide:grid-cols-[200px_minmax(0,1fr)_240px]"
            style={{ padding: "8px 0", borderBottom: "1px solid var(--border-subtle)" }}
          >
            <span className="flex min-w-0 flex-col leading-tight">
              <span style={{ fontSize: "12.5px", fontWeight: 600, overflowWrap: "anywhere" }}>{text.name || "No name"}</span>
              <span style={{ ...SMALL, fontVariantNumeric: "tabular-nums" }}>
                {showMobile(text.to)} · {text.ref}
              </span>
              {text.kind && (
                <span style={SMALL}>
                  {KIND_LABEL[text.kind]} · {text.created}
                </span>
              )}
            </span>
            <span className="hidden wide:block" style={{ fontSize: "11.5px", lineHeight: "16px", color: "var(--text-secondary)", overflowWrap: "anywhere" }}>
              {text.body}
              {text.due && <span style={{ ...SMALL, display: "block" }}>Service due {text.due}</span>}
            </span>
            <span className="flex min-w-0 flex-col items-start gap-0.5">
              <Badge tone={badge.tone} icon={badge.icon}>{badge.label}</Badge>
              <span style={{ ...SMALL, overflowWrap: "anywhere" }}>
                {text.statusNote}
                {text.sent ? ` · ${text.sent}` : ""}
              </span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function Heading({ children }: { children: ReactNode }) {
  return <h3 style={{ margin: "4px 0 0", fontFamily: "var(--font-display)", fontSize: "13px", fontWeight: 700 }}>{children}</h3>;
}

function Quiet({ children }: { children: ReactNode }) {
  return (
    <div role="status" style={{ padding: "26px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)" }}>
      {children}
    </div>
  );
}

const CARD: CSSProperties = {
  background: "var(--surface-card)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-lg)",
  boxShadow: "var(--shadow-card)",
  padding: "14px",
  display: "flex",
  flexDirection: "column",
  gap: "10px",
  minWidth: 0,
};
const SMALL: CSSProperties = { fontSize: "11px", lineHeight: "16px", color: "var(--text-muted)" };
const QUOTE: CSSProperties = {
  margin: 0,
  padding: "10px 12px",
  borderRadius: "var(--radius-md)",
  background: "var(--surface-inset)",
  fontSize: "12.5px",
  lineHeight: "19px",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
};
