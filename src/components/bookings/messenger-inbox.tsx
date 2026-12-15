"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { chatBookingLinkAction, sendChatMessageAction } from "@/app/actions/bookings";
import { useToast } from "@/components/layout/toast-provider";
import { Badge, Button, Icon, SearchInput } from "@/components/ui";
import { activateOnKey } from "@/lib/interaction";
import type { Customer, MessengerConversation, VehicleOption } from "@/types";

// Opened on demand: loaded the first time, not with the page.
const NewBookingModal = dynamic(() => import("./new-booking-modal").then((mod) => mod.NewBookingModal));

type ChatFilter = "Waiting" | "From ads" | "All";

export interface MessengerInboxProps {
  conversations: MessengerConversation[];
  vehicles: VehicleOption[];
  customers: Customer[] | null;
  carsEnabled: boolean;
  pageName: string | null;
  /** A chat to open on arrival, from a link such as the owner's board. */
  openChat?: string | null;
}

/**
 * The chats customers have started with the business's Facebook Page. Staff
 * reply here from the Page (when a Page token is stored) or in Meta Business
 * Suite, turn a chat into a booking request, or send the chat's own booking
 * link. Either way the request carries the ad the chat started from
 * automatically, and is confirmed later from Bookings.
 */
export function MessengerInbox({ conversations, vehicles, customers, carsEnabled, pageName, openChat = null }: MessengerInboxProps) {
  const router = useRouter();
  const toast = useToast();
  const linked = openChat ? conversations.find((chat) => chat.psid === openChat) ?? null : null;
  // A linked chat opens under All, so a filter can never hide the chat that was asked for.
  const [filter, setFilter] = useState<ChatFilter>(linked ? "All" : "Waiting");
  const [search, setSearch] = useState("");
  const [openPsid, setOpenPsid] = useState<string | null>(linked?.psid ?? conversations[0]?.psid ?? null);
  const [composing, setComposing] = useState<MessengerConversation | null>(null);
  const [copying, setCopying] = useState(false);
  const [copied, setCopied] = useState<{ psid: string; url: string } | null>(null);
  // One draft per chat, so switching chats never sends text meant for another.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<{ psid: string; error: string } | null>(null);

  const draftFor = (psid: string) => drafts[psid] ?? "";
  const setDraft = (psid: string, text: string) => setDrafts((all) => ({ ...all, [psid]: text }));

  /** A link to localhost reaches no customer; say so before it is sent. */
  const warnLocal = () =>
    toast({
      tone: "error",
      title: "This link only works on this computer",
      description:
        "Open AEGIS through its public address, or set APP_PUBLIC_URL to it, so customers can open the link.",
    });

  /** Adds this chat's booking link to the reply being typed. */
  async function addBookingLink(chat: MessengerConversation) {
    setCopying(true);
    try {
      const result = await chatBookingLinkAction(chat.psid);
      if (!result.ok) {
        setSendError({ psid: chat.psid, error: result.error });
        return;
      }
      const url = `${result.base ?? window.location.origin}${result.path}`;
      const current = draftFor(chat.psid).trimEnd();
      setDraft(chat.psid, current ? `${current}\n${url}` : `You can book your service here: ${url}`);
      if (result.local) warnLocal();
    } finally {
      setCopying(false);
    }
  }

  async function send(chat: MessengerConversation) {
    setSending(true);
    setSendError(null);
    try {
      const result = await sendChatMessageAction(chat.psid, draftFor(chat.psid));
      if (!result.ok) {
        setSendError({ psid: chat.psid, error: result.error });
        return;
      }
      setDraft(chat.psid, "");
      toast({ tone: "success", title: "Message sent", description: "Sent from the Page in Messenger." });
      router.refresh();
    } finally {
      setSending(false);
    }
  }

  /** This chat's own booking-page link, copied for staff to paste in their reply. */
  async function copyBookingLink(chat: MessengerConversation) {
    setCopying(true);
    try {
      const result = await chatBookingLinkAction(chat.psid);
      if (!result.ok) {
        toast({ tone: "error", title: "No booking link", description: result.error });
        return;
      }
      const url = `${result.base ?? window.location.origin}${result.path}`;
      setCopied({ psid: chat.psid, url });
      if (result.local) {
        warnLocal();
        return;
      }
      try {
        await navigator.clipboard.writeText(url);
        toast({ tone: "success", title: "Booking link copied", description: "Paste it in your Messenger reply." });
      } catch {
        // Clipboard refused (an insecure origin, say): the link is shown to copy by hand.
        toast({ tone: "info", title: "Booking link ready", description: "Copy it from under the chat's heading." });
      }
    } finally {
      setCopying(false);
    }
  }

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return conversations.filter((chat) => {
      if (filter === "Waiting" && chat.bookings.length > 0) return false;
      if (filter === "From ads" && !chat.campaignId) return false;
      if (!term) return true;
      return (
        chat.label.toLowerCase().includes(term) ||
        (chat.campaignName ?? "").toLowerCase().includes(term) ||
        chat.messages.some((message) => message.text.toLowerCase().includes(term))
      );
    });
  }, [conversations, filter, search]);

  const open = conversations.find((chat) => chat.psid === openPsid) ?? null;
  const counts: Record<ChatFilter, number> = {
    Waiting: conversations.filter((chat) => chat.bookings.length === 0).length,
    "From ads": conversations.filter((chat) => chat.campaignId).length,
    All: conversations.length,
  };

  return (
    <>
      <div className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <Link href="/bookings" className="inline-flex items-center gap-1.5" style={{ fontSize: "12.5px", color: "var(--text-secondary)", textDecoration: "none" }}>
              <Icon name="arrow-left" size={14} />
              Bookings
            </Link>
            <h2 style={{ margin: "4px 0 0", fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
              Messenger
            </h2>
            </div>
          <SearchInput placeholder="Search chats, campaigns..." value={search} onChange={setSearch} width={240} />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(["Waiting", "From ads", "All"] as ChatFilter[]).map((option) => {
            const active = filter === option;
            return (
              <button
                key={option}
                type="button"
                onClick={() => setFilter(option)}
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 7,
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
                {option === "Waiting" ? "No booking yet" : option}
                <span style={{ color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>{counts[option]}</span>
              </button>
            );
          })}
        </div>

        <div className="grid gap-3.5 wide:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
          <section
            style={{
              background: "var(--surface-card)",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--radius-lg)",
              boxShadow: "var(--shadow-card)",
              padding: 8,
              display: "flex",
              flexDirection: "column",
              minWidth: 0,
              alignSelf: "start",
            }}
          >
            {visible.map((chat) => {
              const select = () => setOpenPsid(chat.psid);
              return (
                <div
                  key={chat.psid}
                  role="button"
                  tabIndex={0}
                  onClick={select}
                  onKeyDown={activateOnKey(select)}
                  style={{
                    padding: "10px",
                    borderRadius: 10,
                    cursor: "pointer",
                    background: chat.psid === openPsid ? "var(--surface-active)" : "transparent",
                    borderBottom: "1px solid var(--gray-50)",
                    display: "flex",
                    flexDirection: "column",
                    gap: 3,
                  }}
                >
                  <span className="flex items-center gap-2">
                    <span style={{ flex: 1, minWidth: 0, fontSize: "12.5px", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {chat.label}
                    </span>
                    {chat.bookings.length > 0 ? (
                      <Badge tone="positive">{chat.bookings[0].ref}</Badge>
                    ) : (
                      <Badge tone="warning">No booking</Badge>
                    )}
                  </span>
                  <span style={{ fontSize: "11.5px", color: "var(--text-secondary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {chat.lastMessage || "—"}
                  </span>
                  <span style={{ fontSize: "11px", color: chat.campaignName ? "var(--text-accent)" : "var(--text-muted)" }}>
                    {chat.campaignName ? `Ad: ${chat.campaignName}` : chat.campaignId ? "From an ad" : "Not from an ad"}
                  </span>
                </div>
              );
            })}
            {visible.length === 0 && (
              <div style={{ padding: "26px 10px", textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)" }}>
                {conversations.length === 0
                  ? "No Messenger chats have arrived yet."
                  : filter === "Waiting"
                    ? "Every chat has a booking."
                    : "No chats match."}
              </div>
            )}
          </section>

          {open ? (
            <section
              style={{
                background: "var(--surface-card)",
                border: "1px solid var(--border-default)",
                borderRadius: "var(--radius-lg)",
                boxShadow: "var(--shadow-card)",
                padding: 14,
                display: "flex",
                flexDirection: "column",
                gap: 12,
                minWidth: 0,
              }}
            >
              <div className="flex flex-wrap items-start gap-3">
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontFamily: "var(--font-display)", fontSize: "15px", fontWeight: 700 }}>{open.label}</div>
                  <div style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>First message {open.firstSeen}</div>
                </div>
                <Button variant="secondary" icon="copy" disabled={copying} onClick={() => copyBookingLink(open)}>
                  Copy booking link
                </Button>
                <Button icon="calendar" onClick={() => setComposing(open)}>
                  {open.bookings.length > 0 ? "Create another booking" : "Create booking request"}
                </Button>
              </div>

              {copied?.psid === open.psid && (
                <div style={{ fontSize: "12px", color: "var(--text-secondary)", overflowWrap: "anywhere" }}>
                  Paste this in your Messenger reply. A booking sent through it lands in this chat
                  {open.campaignId ? ` and is credited to ${open.campaignName || "the ad's campaign"}` : ""}:{" "}
                  <span style={{ fontFamily: "var(--font-mono, monospace)", color: "var(--text-primary)" }}>{copied.url}</span>
                </div>
              )}

              <div
                style={{
                  padding: "9px 11px",
                  borderRadius: "var(--radius-md)",
                  background: open.campaignId ? "var(--accent-soft)" : "var(--surface-inset)",
                  fontSize: "12px",
                }}
              >
                {open.campaignId ? (
                  <>
                    Started from an ad in <strong>{open.campaignName || open.campaignId}</strong>. Any booking made from
                    this chat is credited to it automatically, and that cannot be changed later.
                  </>
                ) : (
                  "This chat did not start from an ad Meta could name. A booking from it can be credited by hand if staff know the source."
                )}
              </div>

              {open.bookings.length > 0 && (
                <div className="flex flex-wrap items-center gap-2" style={{ fontSize: "12px" }}>
                  <span style={{ color: "var(--text-muted)" }}>Bookings from this chat:</span>
                  {open.bookings.map((booking) => (
                    <Badge key={booking.ref} tone={booking.status === "Pending" ? "warning" : booking.status === "Cancelled" ? "neutral" : "positive"}>
                      {booking.ref} · {booking.status} · {booking.day}
                    </Badge>
                  ))}
                </div>
              )}

              <div className="flex flex-col gap-2" style={{ maxHeight: "56vh", overflowY: "auto", paddingRight: 4 }}>
                {open.messages.map((message) => (
                  <div
                    key={message.mid}
                    style={{
                      alignSelf: message.fromPage ? "flex-end" : "flex-start",
                      maxWidth: "80%",
                      padding: "8px 11px",
                      borderRadius: 12,
                      background: message.fromPage ? "var(--accent-soft)" : "var(--surface-inset)",
                      fontSize: "12.5px",
                      lineHeight: 1.45,
                      overflowWrap: "anywhere",
                    }}
                  >
                    <div>{message.text}</div>
                    <div style={{ fontSize: "10.5px", color: "var(--text-muted)", marginTop: 3 }}>
                      {message.fromPage ? `${pageName ?? "Page"} · ` : ""}
                      {message.at}
                    </div>
                  </div>
                ))}
              </div>

              {open.autoReply && (
                <div
                  style={{
                    fontSize: "11.5px",
                    color: open.autoReply.state === "failed" ? "var(--status-negative)" : "var(--text-muted)",
                    overflowWrap: "anywhere",
                  }}
                >
                  {open.autoReply.state === "sent"
                    ? `Automatic reply with the booking link sent ${open.autoReply.at}.`
                    : open.autoReply.state === "sending"
                      ? "Automatic reply is being sent…"
                      : `Automatic reply not sent (${open.autoReply.at}): ${open.autoReply.note}`}
                </div>
              )}

              <div className="flex flex-col gap-2" style={{ borderTop: "1px solid var(--border-default)", paddingTop: 10 }}>
                <textarea
                  value={draftFor(open.psid)}
                  onChange={(event) => setDraft(open.psid, event.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder={`Reply as ${pageName ?? "the Page"}…`}
                  aria-label="Reply in Messenger"
                  style={{
                    width: "100%",
                    font: "inherit",
                    fontSize: "12.5px",
                    lineHeight: "18px",
                    padding: "8px 10px",
                    borderRadius: "var(--radius-md)",
                    border: "1px solid var(--border-default)",
                    background: "var(--surface-card)",
                    color: "var(--text-primary)",
                    resize: "vertical",
                  }}
                />
                {sendError?.psid === open.psid && (
                  <div role="alert" style={{ fontSize: "12px", color: "var(--status-negative)", overflowWrap: "anywhere" }}>
                    {sendError.error}
                  </div>
                )}
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <Button variant="ghost" icon="calendar" disabled={copying} onClick={() => addBookingLink(open)}>
                    Add booking link
                  </Button>
                  <Button
                    icon="send"
                    disabled={sending || !draftFor(open.psid).trim()}
                    onClick={() => send(open)}
                  >
                    {sending ? "Sending…" : "Send"}
                  </Button>
                </div>
              </div>
            </section>
          ) : (
            <div style={{ padding: 30, textAlign: "center", fontSize: "12.5px", color: "var(--text-muted)" }}>Pick a chat to read it.</div>
          )}
        </div>
      </div>

      {composing && (
        <NewBookingModal
          vehicles={vehicles}
          carsEnabled={carsEnabled}
          customers={customers}
          fromChat={{
            psid: composing.psid,
            label: composing.label,
            campaignName: composing.campaignId ? composing.campaignName || composing.campaignId : null,
            existingRef: composing.bookings[0]?.ref ?? null,
          }}
          onClose={() => setComposing(null)}
          onCreated={(ref) => {
            toast({
              tone: "success",
              title: `Booking request ${ref} created`,
              description: composing.campaignId
                ? `Credited to ${composing.campaignName || "the ad's campaign"}. It counts once staff confirm it.`
                : "Saved as Pending. Confirm it from Bookings once the time is agreed.",
            });
            setComposing(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
