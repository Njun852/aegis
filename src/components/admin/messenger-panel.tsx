"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/layout/toast-provider";
import { Badge, Button, Card, Icon } from "@/components/ui";
import {
  disconnectMetaPageAction,
  saveMessengerAutoReplyAction,
  saveMetaPageAction,
} from "@/app/actions/ad-account";
import { relativeAge } from "@/lib/freshness";
import { AUTO_REPLY_TEXT_LIMIT } from "@/lib/messenger-auto-reply";
import type { MessengerAutoReplyScope, MetaAdsStatus } from "@/types";

export interface MessengerPanelProps {
  businessId: string;
  businessName: string;
  status: MetaAdsStatus;
}

/**
 * Connects the Facebook Page whose Messenger chats belong to this business.
 *
 * The Page id is what a webhook delivery is matched on. The Page token is
 * optional and write-only, exactly like the ads token: it is typed in, checked
 * against Meta, stored encrypted, and never shown again.
 */
export function MessengerPanel({
  businessId,
  businessName,
  status: initial,
}: MessengerPanelProps) {
  const toast = useToast();
  const [status, setStatus] = useState(initial);
  const [pageId, setPageId] = useState("");
  const [token, setToken] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, startWork] = useTransition();

  const connect = () => {
    setError(null);
    startWork(async () => {
      const result = await saveMetaPageAction(businessId, pageId, token);
      if (result.status) setStatus(result.status);
      if (result.error) {
        setError(result.error);
        toast({
          tone: "error",
          title: "Page not connected",
          description: result.error,
          key: "messenger",
        });
        return;
      }

      setPageId("");
      setToken("");
      setShowToken(false);
      toast({
        tone: "success",
        title: "Page connected",
        description: `Chats with ${result.status?.pageName || "this Page"} will reach ${businessName} once the webhook is registered in Meta.`,
        key: "messenger",
      });
    });
  };

  const disconnect = () => {
    if (
      !window.confirm(
        `Disconnect the Page from ${businessName}? New chats stop arriving. Chats already stored are kept, and nothing changes in Meta.`,
      )
    ) {
      return;
    }
    setError(null);
    startWork(async () => {
      const result = await disconnectMetaPageAction(businessId);
      if (result.status) setStatus(result.status);
      toast({
        tone: "info",
        title: "Page disconnected",
        description: "The Page id and any stored token have been removed.",
        key: "messenger",
      });
    });
  };

  const waiting = status.pageId && !status.lastEventAt;

  return (
    <Card
      title="Messenger"
      padding="18px"
      action={
        <Badge
          tone={!status.pageId ? "neutral" : status.lastEventAt ? "positive" : "warning"}
          icon={!status.pageId ? "minus" : status.lastEventAt ? "check" : "alert-triangle"}
        >
          {!status.pageId ? "NO PAGE" : status.lastEventAt ? "RECEIVING" : "NOTHING YET"}
        </Badge>
      }
    >
      {status.pageId && (
        <dl style={listStyle}>
          <dt style={termStyle}>Page</dt>
          <dd style={valueStyle}>
            {status.pageName || "(name not read)"} · {status.pageId}
          </dd>
          <dt style={termStyle}>Page token</dt>
          <dd style={valueStyle}>
            {status.pageTokenStored
              ? "Stored, encrypted"
              : "None — AEGIS can receive chats but cannot reply"}
          </dd>
          <dt style={termStyle}>Last chat received</dt>
          <dd style={valueStyle}>{relativeAge(status.lastEventAt)}</dd>
          <dt style={termStyle}>Chats stored</dt>
          <dd style={valueStyle}>{status.conversationCount}</dd>
        </dl>
      )}

      {waiting && (
        <Notice tone="warning">
          Nothing has arrived yet. Meta only delivers chats once the webhook is
          registered against a public address for this server, and while the app
          is in development it forwards messages only from people who have a role
          on the app.
        </Notice>
      )}

      {status.lastSignatureFailureAt && (
        <Notice tone="negative">
          A delivery was refused {relativeAge(status.lastSignatureFailureAt)} because its
          signature did not match. Check that META_APP_SECRET matches this app&apos;s
          secret. Refused deliveries are never stored.
        </Notice>
      )}

      <div className="flex flex-col gap-2.5">
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-muted)" }}>
          {status.pageId ? "Replace Page or token" : "Connect a Page"}
        </span>

        <input
          value={pageId}
          onChange={(event) => setPageId(event.target.value)}
          placeholder="Page id (optional if a token is given)"
          autoComplete="off"
          style={fieldStyle}
        />
        <div style={{ position: "relative" }}>
          <input
            value={token}
            onChange={(event) => setToken(event.target.value)}
            type={showToken ? "text" : "password"}
            placeholder="Page access token (optional)"
            autoComplete="new-password"
            style={{ ...fieldStyle, paddingRight: "38px" }}
          />
          <button
            type="button"
            onClick={() => setShowToken((shown) => !shown)}
            aria-label={showToken ? "Hide token" : "Show token"}
            style={{
              position: "absolute",
              right: "6px",
              top: "50%",
              transform: "translateY(-50%)",
              display: "inline-flex",
              padding: "5px",
              border: "none",
              background: "transparent",
              color: "var(--text-muted)",
              cursor: "pointer",
            }}
          >
            <Icon name={showToken ? "eye-off" : "eye"} size={15} />
          </button>
        </div>

        <p
          style={{
            margin: 0,
            fontSize: "11.5px",
            lineHeight: "17px",
            color: "var(--text-muted)",
          }}
        >
          Paste the Page access token on its own and AEGIS reads the Page id and
          name back from Meta. In Meta, register the webhook at{" "}
          <code style={{ fontFamily: "var(--font-mono)" }}>
            https://your-address/api/meta/webhook
          </code>{" "}
          and subscribe the Page to messages, messaging_postbacks,
          messaging_referrals and message_echoes. With a Page token stored, staff
          can reply from the Messenger inbox and AEGIS can send the automatic
          reply below.
        </p>

        {error && <Notice tone="negative">{error}</Notice>}

        <div className="flex flex-wrap items-center gap-2">
          <Button
            icon="check"
            disabled={busy || (!pageId.trim() && !token.trim())}
            onClick={connect}
          >
            {busy ? "Checking…" : status.pageId ? "Replace" : "Connect Page"}
          </Button>
          {status.pageId && (
            <Button variant="ghost" disabled={busy} onClick={disconnect}>
              Disconnect Page
            </Button>
          )}
        </div>
      </div>

      {status.pageId && (
        <AutoReplySection
          businessId={businessId}
          status={status}
          onSaved={setStatus}
        />
      )}
    </Card>
  );
}

/**
 * The automatic first reply: sent once per chat, to the customer's first
 * message, with that chat's own booking link, so a booking from it is credited
 * to the ad the chat came from.
 */
function AutoReplySection({
  businessId,
  status,
  onSaved,
}: {
  businessId: string;
  status: MetaAdsStatus;
  onSaved: (status: MetaAdsStatus) => void;
}) {
  const toast = useToast();
  const [enabled, setEnabled] = useState(status.autoReply.enabled);
  const [scope, setScope] = useState<MessengerAutoReplyScope>(status.autoReply.scope);
  const [text, setText] = useState(status.autoReply.text);
  const [error, setError] = useState<string | null>(null);
  const [busy, startWork] = useTransition();

  const save = () => {
    setError(null);
    startWork(async () => {
      const result = await saveMessengerAutoReplyAction(businessId, { enabled, scope, text });
      if (result.status) onSaved(result.status);
      if (result.error) {
        setError(result.error);
        return;
      }
      toast({
        tone: "success",
        title: enabled ? "Auto-reply on" : "Auto-reply saved, off",
        description: enabled
          ? scope === "ads"
            ? "New chats from ads get the booking link automatically."
            : "Every new chat gets the booking link automatically."
          : "No automatic replies will be sent.",
        key: "messenger-auto-reply",
      });
    });
  };

  return (
    <div
      className="flex flex-col gap-2.5"
      style={{ borderTop: "1px solid var(--border-default)", paddingTop: 14, marginTop: 4 }}
    >
      <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-muted)" }}>
        Automatic reply with booking link
      </span>

      <label className="flex items-center gap-2" style={{ fontSize: "12.5px" }}>
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Answer a customer&apos;s first message automatically
      </label>

      <select
        value={scope}
        onChange={(event) => setScope(event.target.value as MessengerAutoReplyScope)}
        style={fieldStyle}
        aria-label="Which chats get the automatic reply"
      >
        <option value="ads">Only chats that start from an ad</option>
        <option value="all">Every new chat</option>
      </select>

      <textarea
        value={text}
        onChange={(event) => setText(event.target.value)}
        rows={4}
        maxLength={AUTO_REPLY_TEXT_LIMIT}
        aria-label="Automatic reply text"
        style={{ ...fieldStyle, height: "auto", padding: "8px 10px", resize: "vertical", lineHeight: "18px" }}
      />

      <p style={{ margin: 0, fontSize: "11.5px", lineHeight: "17px", color: "var(--text-muted)" }}>
        <code style={{ fontFamily: "var(--font-mono)" }}>{"{link}"}</code> becomes that chat&apos;s own
        booking link, so the booking is credited to the ad the chat came from. Sent once per chat,
        never after staff have replied. While the Meta app is in development, Meta only lets it
        reach people with a role on the app.
      </p>

      {error && <Notice tone="negative">{error}</Notice>}

      <div>
        <Button icon="check" disabled={busy} onClick={save}>
          {busy ? "Saving…" : "Save auto-reply"}
        </Button>
      </div>
    </div>
  );
}

function Notice({
  tone,
  children,
}: {
  tone: "negative" | "warning";
  children: React.ReactNode;
}) {
  return (
    <div
      role={tone === "negative" ? "alert" : "status"}
      className="flex items-start gap-2"
      style={{
        padding: "9px 11px",
        borderRadius: "var(--radius-md)",
        background:
          tone === "negative" ? "var(--status-negative-soft)" : "var(--status-warning-soft)",
        fontSize: "12.5px",
        lineHeight: "18px",
        color: "var(--text-secondary)",
        overflowWrap: "anywhere",
      }}
    >
      <span
        style={{
          color: tone === "negative" ? "var(--status-negative)" : "var(--status-warning)",
          flexShrink: 0,
          display: "inline-flex",
          paddingTop: "2px",
        }}
      >
        <Icon name="alert-triangle" size={14} />
      </span>
      <span>{children}</span>
    </div>
  );
}

const listStyle = {
  display: "grid",
  gridTemplateColumns: "minmax(0, auto) minmax(0, 1fr)",
  columnGap: "var(--space-4)",
  rowGap: "6px",
  fontSize: "12.5px",
  margin: 0,
} as const;

const termStyle = { color: "var(--text-muted)" } as const;
const valueStyle = { margin: 0, overflowWrap: "anywhere" } as const;

const fieldStyle = {
  width: "100%",
  font: "inherit",
  fontSize: "13px",
  color: "var(--text-primary)",
  background: "var(--surface-card)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  padding: "9px 11px",
  outline: "none",
} as const;
