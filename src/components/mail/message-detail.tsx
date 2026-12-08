"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { useTypewriter } from "@/hooks/use-typewriter";
import { draftReplyAction } from "@/app/actions/ai";
import {
  sendReplyAction,
  setMessageReadAction,
} from "@/app/actions/mail";
import { useSync } from "@/components/layout/sync-provider";
import { useToast } from "@/components/layout/toast-provider";
import {
  Avatar,
  Badge,
  Button,
  Icon,
  IconButton,
} from "@/components/ui";
import { useBusiness } from "@/components/business/business-provider";
import { relativeAge } from "@/lib/freshness";
import { splitLinks } from "@/lib/mail-links";
import { readRecipients } from "@/lib/mail-recipients";
import { MessageExtras } from "./message-extras";
import { getPriorityStyle } from "@/lib/mail";
import { replyPolicy } from "@/lib/mail-reply-policy";
import type { MailMessage, SentReply } from "@/types";

export interface MessageDetailProps {
  message: MailMessage;
  /** Returns to the message list, which shares this pane. */
  onBack: () => void;
  /** The connected mailbox address, or null when none is connected. */
  mailbox: string | null;
}

export function MessageDetail({
  message,
  onBack,
  mailbox,
}: MessageDetailProps) {
  const priority = getPriorityStyle(message.priority);
  const policy = replyPolicy(message.category);
  const full = useFullMessage(message);
  const body = full?.body ?? null;
  const { user, activeBusiness } = useBusiness();
  const toast = useToast();
  const { connected: mailboxConnected } = useSync();
  const [drafting, startDrafting] = useTransition();
  const [, startSending] = useTransition();
  const [markingUnread, startMarkingUnread] = useTransition();
  // The stored field is the source of truth; this only carries a draft written
  // in this session until the route revalidates and the prop catches up.
  /**
   * The composer's text. Owned here rather than by the workspace because the
   * detail is keyed by message id: opening another message remounts this, so
   * each message starts from its own stored Suggested Reply with no effect to
   * copy the prop into state.
   */
  const [draft, setDraft] = useState(message.suggestedReply ?? "");
  /** Whether this message has a stored Suggested Reply yet. */
  const [storedDraft, setStoredDraft] = useState(message.suggestedReply);
  /** What the user typed to steer a draft, and which steer is in flight. */
  const [prompt, setPrompt] = useState("");
  const [activeSteer, setActiveSteer] = useState<string | null>(null);
  /** Text currently being revealed into the composer, a character at a time. */
  const [reveal, setReveal] = useState<string | null>(null);
  /**
   * The reply panel is closed until it is wanted.
   *
   * Open, it is around 390px — more than half the pane on a laptop, which left
   * the message itself 191px and unreadable. Reading comes first; replying is
   * something you choose to start, and the collapsed bar still shows the
   * Suggested Reply so the field is never hidden.
   */
  const [replyOpen, setReplyOpen] = useState(false);

  const { shown, done } = useTypewriter(reveal, { durationMs: 1400 });
  /** True while a finished draft is still filling the box. */
  const writing = reveal !== null && !done;
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  /** Cc and Bcc on the reply. The reply itself always goes to the sender. */
  const [copiesOpen, setCopiesOpen] = useState(false);
  const [replyCc, setReplyCc] = useState("");
  const [replyBcc, setReplyBcc] = useState("");
  // Seeded from the stored record, so replies survive a reload rather than
  // living only as long as the component that sent them.
  const [sentReplies, setSentReplies] = useState<SentReply[]>(
    message.sentReplies,
  );
  const scrollRef = useRef<HTMLDivElement>(null);

  const handleDraftChange = (value: string) => {
    if (sent) setSent(false);
    setDraft(value);
  };

  /**
   * Empties the composer.
   *
   * Also drops the reveal, which both stops a draft that is still typing itself
   * in and stops that same text reappearing: while a reveal is running the box
   * renders from it rather than from `draft`, so clearing one without the other
   * would look like the clear had failed.
   */
  /**
   * Puts a message back to unread.
   *
   * The counterpart to marking on open: opening a message writes to the real
   * mailbox, so there has to be a way to undo an open you did not mean.
   */
  const markUnread = () => {
    startMarkingUnread(async () => {
      const result = await setMessageReadAction(message.id, false);
      if (result.error) {
        toast({
          tone: "error",
          title: "Could not mark as unread",
          description: result.error,
          key: "mail-read-state",
        });
        return;
      }
      toast({
        tone: "info",
        title: "Marked unread",
        description: result.mailboxUpdated
          ? "Restored in Gmail as well as here."
          : "Restored here. This message was retrieved before AEGIS recorded mailbox ids, so Gmail still shows it as read.",
        key: "mail-read-state",
      });
      onBack();
    });
  };

  const clearDraft = () => {
    setDraft("");
    setReveal(null);
    if (sent) setSent(false);
  };

  /** Puts a finished draft in the box and lets it type itself in. */
  const revealIntoComposer = (body: string) => {
    if (sent) setSent(false);
    setReplyOpen(true);
    setDraft(body);
    setReveal(body);
  };

  /**
   * Writes a full draft reply into the box, on request only.
   *
   * Never automatic: drafting every message as it arrives would spend tokens on
   * mail nobody intends to answer. The result is cached server-side, so asking
   * again for the same message costs nothing.
   */
  /**
   * Writes a reply.
   *
   * With no `steer` this is the message's standard Suggested Reply, and the
   * server stores it. With one — a suggestion chip, or whatever the user typed
   * — it drafts that particular reply straight into the composer, leaving the
   * stored field alone: a steered draft is one person's take on this message,
   * not the message's answer.
   */
  const handleDraftReply = (steer?: string) => {
    setActiveSteer(steer ?? "");
    startDrafting(async () => {
      const result = await draftReplyAction(message.id, steer);

      if (result.body) {
        // Both kinds go to the same place now — there is only one box. A
        // neutral draft is additionally the message's stored Suggested Reply.
        revealIntoComposer(result.body);
        if (steer) setPrompt("");
        else setStoredDraft(result.body);

        toast({
          tone: "success",
          title: steer ? "Reply drafted" : "Suggested reply written",
          description:
            "Read it before sending — anything in square brackets still needs a real value.",
          key: "reply-draft",
        });
        return;
      }

      toast({
        tone: "error",
        title: "No draft written",
        description: result.note ?? "The draft could not be produced.",
        key: "reply-draft",
      });
    });
  };

  /**
   * Sends the reply for real, over SMTP, from the connected mailbox.
   *
   * This used to be a timer that appended the text to the thread and called it
   * sent. It now waits for the mail server to accept the message, and only then
   * shows it — a reply that failed must never appear to have gone out.
   *
   * The confirmation is deliberate: the button leaves the building now.
   */
  const handleSend = () => {
    if (!draft.trim() || sending || writing) return;

    const body = draft;
    const target = message.email || message.from;
    const copies = readRecipients({ to: "", cc: replyCc, bcc: replyBcc }, { requireTo: false });
    if (!copies.ok) {
      setCopiesOpen(true);
      toast({ tone: "error", title: "Reply not sent", description: copies.error, key: "reply-send" });
      return;
    }
    const { cc, bcc } = copies.recipients;
    const extra = [cc.length ? `Cc: ${cc.join(", ")}` : "", bcc.length ? `Bcc: ${bcc.join(", ")}` : ""].filter(Boolean).join("\n");
    if (!window.confirm(`Send this reply to ${target}?${extra ? `\n\n${extra}` : ""}`)) return;

    setSending(true);
    startSending(async () => {
      let result: Awaited<ReturnType<typeof sendReplyAction>>;
      try {
        result = await sendReplyAction(message.id, body, { cc: replyCc, bcc: replyBcc });
      } catch {
        result = { sent: false, error: "The send did not complete. Check Gmail's Sent folder before trying again." };
      }
      setSending(false);

      if (!result.sent) {
        toast({
          tone: "error",
          title: "Reply not sent",
          description: result.error ?? "The message could not be sent.",
          key: "reply-send",
        });
        return;
      }

      setSent(true);
      setSentReplies((replies) => [
        ...replies,
        { body, sentAt: new Date().toISOString(), auto: false },
      ]);
      setDraft("");
      setReveal(null);
      setReplyCc("");
      setReplyBcc("");
      setCopiesOpen(false);
      toast({
        tone: "success",
        title: "Reply sent",
        description: `Delivered to ${target}${cc.length + bcc.length > 0 ? `, with ${cc.length + bcc.length} copied in` : ""}.`,
        key: "reply-send",
      });

      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({
          top: scrollRef.current.scrollHeight,
          behavior: "smooth",
        });
      });
    });
  };

  return (
    <section
      style={{
        background: "var(--surface-card)",
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-lg)",
        boxShadow: "var(--shadow-card)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
        minHeight: 0,
      }}
    >
      <div
        style={{
          flex: "0 0 auto",
          padding: "14px 20px",
          borderBottom: "1px solid var(--border-subtle)",
          display: "flex",
          flexDirection: "column",
          gap: "9px",
        }}
      >
        <div className="flex items-start gap-2.5">
          <span style={{ flex: "0 0 auto", marginTop: 1 }}>
            <IconButton
              icon="arrow-left"
              size={30}
              label="Back to the message list"
              onClick={onBack}
            />
          </span>
          <h3
            style={{
              flex: "1 1 auto",
              minWidth: 0,
              fontFamily: "var(--font-display)",
              fontSize: "18px",
              lineHeight: "24px",
              fontWeight: 700,
              letterSpacing: "-.015em",
              textWrap: "pretty",
              overflowWrap: "anywhere",
            }}
          >
            {message.subject}
          </h3>
          <span style={{ flex: "0 0 auto", marginTop: 2 }}>
            <Badge tone={priority.tone}>{message.priority}</Badge>
          </span>
        </div>
        <div className="flex items-center gap-[11px]">
          <Avatar name={message.from} size={32} />
          <span className="flex min-w-0 flex-col leading-[1.3]">
            <span style={{ fontSize: "13px", fontWeight: 600 }}>
              {message.from}
            </span>
            <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
              {message.email} · {message.date}
            </span>
          </span>
          <span className="ml-auto flex gap-2">
            {/* No "Open in Gmail" while no mailbox is connected — it would be
                a link to nothing, and it was taking header space to be it. */}
            {mailboxConnected && (
              <IconButton icon="external-link" size={32} label="Open in Gmail" />
            )}
            <IconButton
              icon="mail"
              size={32}
              label="Mark as unread"
              disabled={markingUnread}
              onClick={markUnread}
            />
            <IconButton icon="archive" size={32} label="Archive" />
          </span>
        </div>
      </div>

      <div
        ref={scrollRef}
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: "auto",
          padding: "18px 20px",
          display: "flex",
          flexDirection: "column",
          gap: "16px",
        }}
      >
        {/*
          One AI block instead of four stacked ones.

          This used to be a warning banner, a summary card, a badge row and an
          action-item row, each with its own border — so the email itself began
          four blocks down. Everything the checklist requires is still here
          (category, deadline, summary, action required, and the approval flag);
          it is one panel rather than four.
        */}
        <div
          style={{
            border: "1px solid var(--border-default)",
            borderRadius: "var(--radius-md)",
            background: "var(--surface-inset)",
            padding: "12px 14px",
            display: "flex",
            flexDirection: "column",
            gap: "9px",
          }}
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
            <span style={{ color: "var(--accent-primary)", display: "inline-flex" }}>
              <Icon name="sparkles" size={14} />
            </span>
            <span
              style={{
                fontSize: "11.5px",
                fontWeight: 700,
                color: "var(--text-accent)",
              }}
            >
              AI Summary
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-1.5">
              <Badge tone="neutral" pill={false}>
                {message.category}
              </Badge>
              <Badge
                tone={message.deadline ? "warning" : "neutral"}
                pill={false}
                icon="clock"
              >
                {message.deadline ?? "No deadline"}
              </Badge>
            </span>
          </div>

          <p
            style={{
              margin: 0,
              fontSize: "13px",
              lineHeight: "19px",
              color: "var(--text-primary)",
              textWrap: "pretty",
              overflowWrap: "anywhere",
            }}
          >
            {message.aiSummary}
          </p>

          {/* Checklist item 15: a message that would commit the business is
              escalated rather than answered, and says so above the reply. */}
          {message.needsApproval && (
            <div
              role="alert"
              className="flex items-start gap-2"
              style={{
                fontSize: "12px",
                lineHeight: "17px",
                color: "var(--text-secondary)",
                overflowWrap: "anywhere",
              }}
            >
              <span
                style={{
                  color: "var(--status-warning)",
                  flex: "0 0 auto",
                  marginTop: 1,
                }}
              >
                <Icon name="alert-triangle" size={14} />
              </span>
              <span>
                <b style={{ color: "var(--text-primary)" }}>
                  Management approval required
                </b>{" "}
                — {message.approvalReason}. No suggested reply will accept on
                the company&rsquo;s behalf.
              </span>
            </div>
          )}

          {/* A customer's purchase order, as the AI read it: which quotation it
              recorded as Approved, or that a person needs to record it. */}
          {message.poScan && (
            <div
              className="flex items-start gap-2"
              style={{ fontSize: "12px", lineHeight: "17px", color: "var(--text-secondary)", overflowWrap: "anywhere" }}
            >
              <span
                style={{
                  color: message.poScan.outcome === "applied" ? "var(--status-positive)" : "var(--status-warning)",
                  flex: "0 0 auto",
                  marginTop: 1,
                }}
              >
                <Icon name={message.poScan.outcome === "applied" ? "check" : "file-text"} size={14} />
              </span>
              <span>
                <b style={{ color: "var(--text-primary)" }}>
                  {message.poScan.outcome === "applied" ? "Quotation approved" : "Purchase order to record"}
                </b>{" "}
                — {message.poScan.note}{" "}
                {message.poScan.quotationRefs.map((ref) => (
                  <Link
                    key={ref}
                    href={`/quotations/${encodeURIComponent(ref)}`}
                    style={{ color: "var(--accent-primary)", fontWeight: 600, textDecoration: "none", marginRight: 6 }}
                  >
                    Open {ref} →
                  </Link>
                ))}
              </span>
            </div>
          )}

          {/* What automatic replies decided, when they looked at this one.
              A sent reply shows below as part of the thread instead. */}
          {message.autoReply && message.autoReply.status !== "sent" && (
            <div
              role={message.autoReply.status === "failed" ? "alert" : undefined}
              className="flex items-start gap-2"
              style={{
                fontSize: "12px",
                lineHeight: "17px",
                color: "var(--text-secondary)",
                overflowWrap: "anywhere",
              }}
            >
              <span
                style={{
                  color:
                    message.autoReply.status === "failed"
                      ? "var(--status-negative)"
                      : "var(--text-muted)",
                  flex: "0 0 auto",
                  marginTop: 1,
                }}
              >
                <Icon
                  name={message.autoReply.status === "failed" ? "alert-triangle" : "clock"}
                  size={14}
                />
              </span>
              <span>
                <b style={{ color: "var(--text-primary)" }}>
                  {message.autoReply.status === "failed"
                    ? "Automatic reply failed"
                    : "Not answered automatically"}
                </b>{" "}
                — {message.autoReply.reason}.{" "}
                {message.autoReply.status === "failed"
                  ? "It will not be retried; answer it yourself."
                  : "It is waiting for a person."}
              </span>
            </div>
          )}

          {message.actionItems.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {message.actionItems.map((item) => (
                <Badge key={item} tone="info" pill={false} icon="check">
                  {item}
                </Badge>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-3">
          {body === null && <p style={{ margin: 0, fontSize: "13px", color: "var(--text-muted)" }}>Loading the message…</p>}
          {(body ?? []).map((paragraph) => (
            <p
              key={paragraph}
              style={{
                margin: 0,
                fontSize: "13.5px",
                lineHeight: "21px",
                color: "var(--text-primary)",
                textWrap: "pretty",
                overflowWrap: "anywhere",
              }}
            >
              {splitLinks(paragraph).map((part, index) =>
                part.url ? (
                  <a
                    key={index}
                    href={part.url}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    style={{ color: "var(--text-accent)", textDecoration: "underline" }}
                  >
                    {part.text}
                  </a>
                ) : (
                  part.text
                ),
              )}
            </p>
          ))}
        </div>

        {/* The photos, files and links the email came with. */}
        {full && <MessageExtras message={full} />}

        {sentReplies.map((reply) => (
          <div
            key={reply.sentAt}
            style={{
              background: "var(--accent-soft)",
              border: "1px solid var(--blue-200)",
              borderRadius: "var(--radius-lg)",
              padding: "14px 16px",
              display: "flex",
              flexDirection: "column",
              gap: "10px",
            }}
          >
            <div className="flex items-center gap-2.5">
              <Avatar name={reply.auto ? activeBusiness.name : user.name} size={28} />
              <span className="flex min-w-0 flex-col leading-[1.3]">
                <span style={{ fontSize: "12.5px", fontWeight: 600, color: "var(--text-primary)" }}>
                  {/* An automatic reply was nobody's: it is credited to the
                      business, never to whoever happens to be signed in. */}
                  {reply.auto ? `${activeBusiness.name} · automatic reply` : user.name}
                </span>
                {/*
                  The signed-in user and the mailbox it actually left from.
                  This used to print the demo constants, so every reply you sent
                  was attributed to a person and an address that do not exist.
                */}
                <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  {mailbox ?? "not sent — no mailbox connected"} ·{" "}
                  {relativeAge(reply.sentAt)}
                </span>
              </span>
              <span
                style={{
                  marginLeft: "auto",
                  fontSize: "11px",
                  fontWeight: 600,
                  color: "var(--accent-primary)",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "4px",
                }}
              >
                <Icon name={reply.auto ? "send" : "check"} size={12} />
                {reply.auto ? "Sent automatically" : "Sent"}
              </span>
            </div>
            <p
              style={{
                margin: 0,
                fontSize: "13.5px",
                lineHeight: "21px",
                color: "var(--text-primary)",
                textWrap: "pretty",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
              }}
            >
              {reply.body}
            </p>
          </div>
        ))}
      </div>

      <div
        style={{
          flex: "0 0 auto",
          borderTop: "1px solid var(--border-subtle)",
          padding: "14px 20px 16px",
          display: "flex",
          flexDirection: "column",
          gap: "10px",
          background: "var(--gray-25)",
        }}
      >
        <button
          type="button"
          onClick={() => setReplyOpen((open) => !open)}
          aria-expanded={replyOpen}
          className="flex items-center gap-[7px]"
          style={{
            background: "none",
            border: 0,
            padding: 0,
            width: "100%",
            cursor: "pointer",
            font: "inherit",
            textAlign: "left",
          }}
        >
          <span style={{ color: "var(--accent-primary)" }}>
            <Icon name="sparkles" size={14} />
          </span>
          <span
            style={{
              fontSize: "11.5px",
              fontWeight: 700,
              color: "var(--text-accent)",
            }}
          >
            Suggested Reply
          </span>
          {(drafting || writing) && (
            <span
              style={{
                fontSize: "11px",
                color: "var(--text-muted)",
                display: "inline-flex",
                alignItems: "center",
                gap: "5px",
              }}
            >
              <span
                style={{
                  width: 5,
                  height: 5,
                  borderRadius: "var(--radius-pill)",
                  background: "var(--accent-primary)",
                  animation: "aegis-pulse-dot 1.4s ease-in-out infinite",
                }}
              />
              {drafting ? "AEGIS is writing…" : "writing…"}
            </span>
          )}
          <span
            style={{
              marginLeft: "auto",
              color: "var(--text-muted)",
              display: "inline-flex",
              transform: replyOpen ? "rotate(180deg)" : undefined,
              transition: "transform 140ms ease",
            }}
          >
            <Icon name="chevron-down" size={15} />
          </span>
        </button>

        {/* Collapsed, the field is still shown — just on one line. */}
        {!replyOpen && (
          <button
            type="button"
            onClick={() => setReplyOpen(true)}
            style={{
              background: "none",
              border: 0,
              padding: 0,
              width: "100%",
              cursor: "pointer",
              font: "inherit",
              textAlign: "left",
              fontSize: "12.5px",
              lineHeight: "18px",
              color: "var(--text-secondary)",
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {policy.kind === "none"
              ? policy.reason
              : draft.trim()
                ? draft.trim().replace(/\s+/g, " ")
                : "Not drafted yet — open to write one."}
          </button>
        )}

        {/*
          The recommendations stay on screen whether or not the composer is
          open: they are the fastest route to a reply, and burying them behind
          a toggle made them useless. Each one steers a real draft — under the
          same guardrails — and opens the composer as it writes.
        */}
        {policy.kind === "draft" && message.replies.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {message.replies.map((reply) => (
              <Button
                key={reply}
                variant="outline"
                size="sm"
                onClick={() => handleDraftReply(reply)}
                disabled={drafting}
              >
                {drafting && activeSteer === reply ? "Writing…" : reply}
              </Button>
            ))}
          </div>
        )}

        {replyOpen && (
          <>
        {policy.kind === "none" && (
          <p
            style={{
              margin: 0,
              fontSize: "12.5px",
              lineHeight: "18px",
              color: "var(--text-secondary)",
              overflowWrap: "anywhere",
            }}
          >
            {policy.reason}
          </p>
        )}

        {policy.kind === "draft" && (
          <div className="flex flex-col gap-2">
            {!storedDraft && (
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  icon="sparkles"
                  onClick={() => handleDraftReply()}
                  disabled={drafting}
                >
                  {drafting && activeSteer === "" ? "Writing…" : "Write suggested reply"}
                </Button>
                <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                  The last sync reached its per-run limit.
                </span>
              </div>
            )}

            <div className="flex items-center gap-2">
              <input
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && prompt.trim() && !drafting) {
                    event.preventDefault();
                    handleDraftReply(prompt.trim());
                  }
                }}
                placeholder="or say what the reply should do…"
                style={{
                  flex: 1,
                  minWidth: 0,
                  font: "inherit",
                  fontSize: "12.5px",
                  color: "var(--text-primary)",
                  background: "var(--surface-card)",
                  border: "1px solid var(--border-default)",
                  borderRadius: "var(--radius-md)",
                  padding: "8px 11px",
                  outline: "none",
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                icon="sparkles"
                onClick={() => handleDraftReply(prompt.trim())}
                disabled={drafting || !prompt.trim()}
              >
                {drafting && activeSteer === prompt.trim() ? "Writing…" : "Write"}
              </Button>
            </div>
          </div>
        )}
        {/* Who else gets the reply. Closed until wanted, like the composer. */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center gap-2" style={{ fontSize: "12px" }}>
            <span style={{ color: "var(--text-muted)" }}>To</span>
            <span style={{ flex: 1, minWidth: 0, color: "var(--text-primary)", overflowWrap: "anywhere" }}>
              {message.email || message.from}
            </span>
            <button
              type="button"
              onClick={() => setCopiesOpen((open) => !open)}
              aria-expanded={copiesOpen}
              style={{ border: 0, background: "none", padding: 0, font: "inherit", fontSize: "12px", fontWeight: 600, color: "var(--accent-primary)", cursor: "pointer" }}
            >
              {copiesOpen ? "Hide Cc / Bcc" : replyCc.trim() || replyBcc.trim() ? "Cc / Bcc (added)" : "Cc / Bcc"}
            </button>
          </div>
          {copiesOpen &&
            (
              [
                ["Cc", replyCc, setReplyCc, "Copied in; everyone sees them"],
                ["Bcc", replyBcc, setReplyBcc, "Copied in; hidden from the others"],
              ] as const
            ).map(([label, value, set, placeholder]) => (
              <label key={label} className="flex items-center gap-2" style={{ fontSize: "12px" }}>
                <span style={{ width: 28, color: "var(--text-muted)" }}>{label}</span>
                <input
                  value={value}
                  onChange={(event) => set(event.target.value)}
                  placeholder={placeholder}
                  aria-label={label}
                  style={{
                    flex: 1,
                    minWidth: 0,
                    font: "inherit",
                    fontSize: "12.5px",
                    color: "var(--text-primary)",
                    background: "var(--surface-card)",
                    border: "1px solid var(--border-default)",
                    borderRadius: "var(--radius-md)",
                    padding: "6px 10px",
                    outline: "none",
                  }}
                />
              </label>
            ))}
        </div>
        {/*
          One box. While a draft is filling it the textarea shows the reveal and
          is read-only — typing into text that is still arriving would fight the
          animation and lose the edit.
        */}
        <textarea
          value={writing ? shown : draft}
          onChange={(event) => handleDraftChange(event.target.value)}
          readOnly={writing}
          placeholder="Write a reply, or use a suggestion above…"
          style={{
            width: "100%",
            // Tall enough for a full draft — four short paragraphs — so the
            // reply can be read without scrolling a 74px slot.
            minHeight: 168,
            maxHeight: 320,
            resize: "vertical",
            font: "inherit",
            fontSize: "13px",
            lineHeight: "20px",
            color: "var(--text-primary)",
            background: "var(--surface-card)",
            border: `1px solid ${writing ? "var(--accent-primary)" : "var(--border-default)"}`,
            borderRadius: "var(--radius-md)",
            padding: "11px 13px",
            outline: "none",
            transition: "border-color 140ms ease",
          }}
        />
        <div className="flex items-center gap-3">
          <Button
            variant="primary"
            size="md"
            icon={sent ? "check" : "send"}
            disabled={sending || writing || !draft.trim()}
            onClick={handleSend}
          >
            {sending ? "Sending…" : sent ? "Sent" : "Send reply"}
          </Button>
          {/*
            Only offered when there is something to clear, so the row does not
            carry a permanently dead control. Available mid-reveal on purpose:
            stopping a draft you did not want is exactly when you reach for it.
          */}
          {(draft.trim() || writing) && (
            <Button
              variant="ghost"
              size="md"
              icon="x"
              disabled={sending}
              onClick={clearDraft}
            >
              Clear
            </Button>
          )}
          <span style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
            {mailboxConnected && mailbox
              ? sent
                ? `Sent from ${mailbox}`
                : `Sends from ${mailbox}`
              : "No mailbox is connected, so this cannot be sent"}
          </span>
        </div>
          </>
        )}
      </div>
    </section>
  );
}

/**
 * The message with its body, attachments and links: as sent, or fetched when
 * the inbox came without them. Null while it loads. The detail is keyed by
 * message id, so each message starts afresh.
 */
function useFullMessage(message: MailMessage): MailMessage | null {
  type Parts = Pick<MailMessage, "body" | "attachments" | "links">;
  const [fetched, setFetched] = useState<Parts | null>(null);
  const { id, bodyLater } = message;
  useEffect(() => {
    if (!bodyLater) return;
    let current = true;
    fetch(`/api/mail/message?id=${encodeURIComponent(id)}`)
      .then(async (response) => {
        if (!response.ok) throw new Error(await response.text());
        return (await response.json()) as Parts;
      })
      .then((parts) => {
        if (current) setFetched(parts);
      })
      .catch(() => {
        if (current) setFetched({ body: ["The message could not be loaded. Check the connection and open it again."], attachments: null, links: null });
      });
    return () => {
      current = false;
    };
  }, [id, bodyLater]);
  if (!bodyLater) return message;
  return fetched ? { ...message, ...fetched, bodyLater: false } : null;
}
