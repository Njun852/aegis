"use client";

import { useState, useTransition } from "react";
import { useToast } from "@/components/layout/toast-provider";
import { Badge, Button, Card, Icon } from "@/components/ui";
import { disconnectSmsSenderAction, saveSmsSenderAction, testSmsSenderAction } from "@/app/actions/sms-sender";
import { relativeAge } from "@/lib/freshness";
import type { SmsSenderStatus } from "@/types";

export interface SmsSenderPanelProps {
  businessId: string;
  businessName: string;
  status: SmsSenderStatus;
}

/**
 * The business's own SMS account: every text it sends (Text Blast reminders,
 * messages written by hand, owner alerts) goes out through it.
 *
 * The API key is write-only from here, like the mailbox password: typed in,
 * sent once, never sent back. The server hands over an `SmsSenderStatus`,
 * which has no field for it.
 */
export function SmsSenderPanel({ businessId, businessName, status: initial }: SmsSenderPanelProps) {
  const toast = useToast();
  const [status, setStatus] = useState(initial);
  const [apiKey, setApiKey] = useState("");
  const [senderName, setSenderName] = useState(initial.source === "business" ? initial.senderName ?? "" : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, startWork] = useTransition();
  const own = status.source === "business";

  const save = () => {
    setError(null);
    startWork(async () => {
      const result = await saveSmsSenderAction(businessId, apiKey, senderName);
      if (result.error) {
        setError(result.error);
        return;
      }
      if (result.status) setStatus(result.status);
      // Cleared at once: there is no reason for the key to stay in the page once stored.
      setApiKey("");
      toast({ tone: "success", title: "SMS account connected", description: result.note, key: "sms-sender", durationMs: 9000 });
    });
  };

  const test = () => {
    setError(null);
    startWork(async () => {
      const result = await testSmsSenderAction(businessId);
      if (result.status) setStatus(result.status);
      toast({
        tone: result.error ? "error" : "success",
        title: result.error ? "SMS account test failed" : "SMS account reachable",
        description: result.error ?? result.note,
        key: "sms-sender",
        durationMs: 9000,
      });
    });
  };

  const disconnect = () => {
    if (
      !window.confirm(
        `Disconnect ${businessName}'s own SMS account? Its texts will go out through the server's account if there is one, or wait unsent if not.`,
      )
    ) {
      return;
    }
    setError(null);
    startWork(async () => {
      const result = await disconnectSmsSenderAction(businessId);
      if (result.status) setStatus(result.status);
      setSenderName("");
      toast({ tone: "info", title: "SMS account disconnected", description: "The stored API key has been removed.", key: "sms-sender" });
    });
  };

  const badge = own
    ? status.unreadable
      ? { tone: "negative" as const, icon: "alert-triangle", label: "KEY UNREADABLE" }
      : { tone: "positive" as const, icon: "check", label: "OWN ACCOUNT" }
    : status.source === "server"
      ? { tone: "warning" as const, icon: "minus", label: "SERVER ACCOUNT" }
      : { tone: "neutral" as const, icon: "minus", label: "NOT CONNECTED" };

  return (
    <Card
      title="SMS sender"
      padding="18px"
      action={
        <Badge tone={badge.tone} icon={badge.icon}>
          {badge.label}
        </Badge>
      }
    >
      <dl
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, auto) minmax(0, 1fr)",
          columnGap: "var(--space-4)",
          rowGap: "6px",
          fontSize: "12.5px",
          margin: 0,
        }}
      >
        <dt style={{ color: "var(--text-muted)" }}>Texts go out through</dt>
        <dd style={{ margin: 0, overflowWrap: "anywhere" }}>
          {own
            ? `${businessName}'s own Semaphore account (key ending ${status.keyHint})`
            : status.source === "server"
              ? "The server's shared Semaphore account"
              : "Nothing: texts are written and wait, unsent"}
        </dd>
        <dt style={{ color: "var(--text-muted)" }}>Sender name</dt>
        <dd style={{ margin: 0 }}>{status.senderName ?? (status.source === "none" ? "—" : "Semaphore's default")}</dd>
        {own && (
          <>
            <dt style={{ color: "var(--text-muted)" }}>Connected</dt>
            <dd style={{ margin: 0 }}>{relativeAge(status.updatedAt)}</dd>
          </>
        )}
      </dl>

      {own && status.unreadable && (
        <div role="alert" className="flex items-start gap-2" style={{ fontSize: "12.5px", lineHeight: "18px", color: "var(--text-secondary)" }}>
          <span style={{ color: "var(--status-negative)", flexShrink: 0 }}>
            <Icon name="alert-triangle" size={14} />
          </span>
          <span>The stored key cannot be read with this server&apos;s MAIL_CREDENTIAL_KEY, so nothing is sent. Paste the key again.</span>
        </div>
      )}

      <div className="flex flex-col gap-2.5">
        <span style={{ fontSize: "11px", fontWeight: 600, color: "var(--text-muted)" }}>
          {own ? "Replace the key or change the sender name" : "Connect this business's own Semaphore account"}
        </span>
        <input
          value={apiKey}
          onChange={(event) => setApiKey(event.target.value)}
          type="password"
          placeholder={own ? "New API key (leave empty to keep the current one)" : "Semaphore API key"}
          autoComplete="new-password"
          spellCheck={false}
          style={fieldStyle}
        />
        <input
          value={senderName}
          onChange={(event) => setSenderName(event.target.value.slice(0, 11))}
          placeholder="Sender name, e.g. AUTOBLITZ (optional)"
          autoComplete="off"
          style={fieldStyle}
        />
        <p style={{ margin: 0, fontSize: "11.5px", lineHeight: "17px", color: "var(--text-muted)" }}>
          Copy the API key from Semaphore → Account Settings → Your API Key. It is checked with Semaphore before it is
          saved (nothing is sent and no credit is used), then stored encrypted and never shown again. The sender name
          must be one Semaphore has approved for the account; leave it empty to use Semaphore&apos;s default.
        </p>

        {error && (
          <div
            role="alert"
            style={{
              padding: "9px 11px",
              borderRadius: "var(--radius-md)",
              background: "var(--status-negative-soft)",
              color: "var(--status-negative)",
              fontSize: "12.5px",
              overflowWrap: "anywhere",
            }}
          >
            {error}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <Button icon="check" disabled={busy || (!own && !apiKey.trim())} onClick={save}>
            {busy ? "Checking…" : own ? "Save" : "Connect"}
          </Button>
          {own && (
            <>
              <Button variant="secondary" icon="refresh-cw" disabled={busy} onClick={test}>
                Test connection
              </Button>
              <Button variant="ghost" disabled={busy} onClick={disconnect}>
                Disconnect
              </Button>
            </>
          )}
        </div>
      </div>
    </Card>
  );
}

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
