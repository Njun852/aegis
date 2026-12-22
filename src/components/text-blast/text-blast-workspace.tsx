"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { cancelSendAction, retrySendAction, sendCustomMessageAction } from "@/app/actions/text-blast";
import { Notice } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { ComposeMessage } from "@/components/text-blast/compose-message";
import { RemindersPanel } from "@/components/text-blast/reminders-panel";
import { SendHistory } from "@/components/text-blast/send-history";
import { Badge, Icon } from "@/components/ui";
import { useAutoSync } from "@/hooks/use-auto-sync";
import { RECHECK_EVERY_MS } from "@/lib/auto-sync";
import type { ReminderRow, SmsSend, TextBlastCounts, TextBlastRecipient, TextBlastSettings } from "@/types";

const TABS = [
  { id: "new", label: "New message", icon: "send" },
  { id: "reminders", label: "Reminders", icon: "car" },
  { id: "history", label: "History", icon: "clock" },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** How often the screen looks again while a message is going out, so its progress moves. */
const WATCH_EVERY_MS = 5_000;

/** Longer than one ordinary recheck, so a timed message is watched before it starts. */
const SOON_MS = 2 * 60_000;

/** Runs an action, refreshes on success, and reports either way. */
export type RunAction = (
  work: () => Promise<{ ok: true; note?: string } | { ok: false; error: string }>,
  done: string,
  key: string,
  onDone?: () => void,
  /** What to say when no answer came back, for an action where that matters. */
  lost?: string,
) => void;

export interface TextBlastWorkspaceProps {
  businessName: string;
  settings: TextBlastSettings & { hasLink: boolean; hasCars: boolean };
  rows: ReminderRow[];
  /** Every send, newest first, for the History tab. */
  sends: SmsSend[];
  /** Every customer, for the New message tab. */
  recipients: TextBlastRecipient[];
  counts: TextBlastCounts;
  /** Null while no SMS provider is connected. */
  providerName: string | null;
  /** "Now" as the server saw it, so ages read the same before and after hydration. */
  todayIso: string;
}

/**
 * Text Blast: write to people now or at a set time, see which cars are due a
 * reminder, and look back at every text. With no SMS provider connected the
 * screen says so throughout; a waiting text is never shown as sent.
 */
export function TextBlastWorkspace({
  businessName,
  settings,
  rows,
  sends,
  recipients,
  counts,
  providerName,
  todayIso,
}: TextBlastWorkspaceProps) {
  const router = useRouter();
  const toast = useToast();
  const [pending, startTransition] = useTransition();
  const [tab, setTab] = useState<Tab>("new");

  // The server sends on its own; this picks up what it did, and often while a list is going out.
  const goingOut =
    providerName !== null &&
    sends.some(
      (send) =>
        send.statuses.sending > 0 ||
        (send.cancellable > 0 && send.statuses.queued > 0) ||
        // A timed one whose moment is about to come, or just has.
        (send.statuses.scheduled > 0 && send.sendAtIso !== null && Date.parse(send.sendAtIso) - Date.parse(todayIso) < SOON_MS),
    );
  useAutoSync(() => router.refresh(), goingOut ? WATCH_EVERY_MS : RECHECK_EVERY_MS, { immediate: false });

  const todayKey = useMemo(() => new Date(new Date(todayIso).getTime() + 8 * 3_600_000).toISOString().slice(0, 10), [todayIso]);

  const run: RunAction = (work, done, key, onDone, lost = "That did not save. Please try again.") => {
    startTransition(async () => {
      try {
        const result = await work();
        if (!result.ok) {
          toast({ tone: "error", title: "Not done", description: result.error, key });
          return;
        }
        onDone?.();
        router.refresh();
        toast({ tone: "success", title: done, description: result.note, key });
      } catch {
        toast({ tone: "error", title: "Not done", description: lost, key });
      }
    });
  };

  const stats = [
    { label: "Scheduled for later", value: counts.scheduled, icon: "calendar", bg: "var(--accent-soft)", fg: "var(--accent-primary)" },
    { label: "Not sent yet", value: counts.waiting, icon: "clock", bg: "var(--status-warning-soft)", fg: "var(--status-warning)" },
    { label: "Sent today", value: counts.sentToday, icon: "send", bg: "var(--status-positive-soft)", fg: "var(--status-positive)" },
    { label: `Sent in 30 days · ${counts.sent7.toLocaleString("en-US")} in the last 7`, value: counts.sent30, icon: "check", bg: "var(--status-positive-soft)", fg: "var(--status-positive)" },
  ];

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <h2 style={{ margin: 0, fontFamily: "var(--font-display)", fontSize: "22px", lineHeight: "28px", fontWeight: 700, letterSpacing: "-.02em" }}>
          Text Blast
        </h2>
        <span className="flex flex-wrap gap-1.5">
          <Badge tone={providerName ? "positive" : "warning"} icon={providerName ? "check" : "alert-triangle"}>
            {providerName ? `Sends through ${providerName}` : "No SMS provider connected"}
          </Badge>
          <Badge tone={settings.enabled ? "positive" : "neutral"} icon="car">
            Automatic reminders {settings.enabled ? "on" : "off"}
          </Badge>
        </span>
      </div>

      {!providerName && (
        <Notice tone="warning">
          No SMS provider is connected yet. You can write messages, but they stay <strong>Not sent yet</strong> and nothing reaches a phone.
          Connect one in Business Management.
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 wide:grid-cols-4">
        {stats.map((stat) => (
          <div
            key={stat.icon}
            style={{
              background: "var(--surface-card)",
              border: "1px solid var(--border-default)",
              borderRadius: "var(--radius-md)",
              boxShadow: "var(--shadow-card)",
              padding: "12px 14px",
              display: "flex",
              alignItems: "center",
              gap: "11px",
              minWidth: 0,
            }}
          >
            <span style={{ width: 32, height: 32, flex: "0 0 auto", borderRadius: "9px", background: stat.bg, color: stat.fg, display: "inline-flex", alignItems: "center", justifyContent: "center" }}>
              <Icon name={stat.icon} size={15} />
            </span>
            <span style={{ display: "flex", flexDirection: "column", lineHeight: 1.2, minWidth: 0 }}>
              <span style={{ fontFamily: "var(--font-display)", fontSize: "19px", fontWeight: 700, letterSpacing: "-.02em", fontVariantNumeric: "tabular-nums" }}>
                {stat.value.toLocaleString("en-US")}
              </span>
              <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>{stat.label}</span>
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Text Blast view">
        {TABS.map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 7,
                height: 32,
                padding: "0 13px",
                border: "none",
                borderRadius: "var(--radius-sm)",
                cursor: "pointer",
                fontFamily: "var(--font-body)",
                fontSize: "12.5px",
                fontWeight: active ? 700 : 500,
                color: active ? "var(--text-accent)" : "var(--text-secondary)",
                background: active ? "var(--accent-soft)" : "transparent",
              }}
            >
              <Icon name={item.icon} size={14} />
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Kept while another tab is open, so looking something up never loses a half-written message. */}
      <div hidden={tab !== "new"}>
        <ComposeMessage
          businessName={businessName}
          recipients={recipients}
          providerName={providerName}
          todayKey={todayKey}
          pending={pending}
          onSend={(input, clear) =>
            run(
              () => sendCustomMessageAction(input),
              input.sendAt ? "Message scheduled" : "Message on its way",
              "text-blast-compose",
              () => {
                clear();
                setTab("history");
              },
              "No answer came back, so it may already be on its way. Look in History first; pressing Send again on the same message will not text anyone twice.",
            )
          }
        />
      </div>

      {tab === "reminders" && (
        <>
          {!settings.hasCars && (
            <Notice tone="warning">
              Reminders are worked out from the service history of the customers&apos; cars in CRM, and {businessName} does not have CRM. Grant
              it in Business Management before switching reminders on.
            </Notice>
          )}
          <RemindersPanel
            businessName={businessName}
            settings={settings}
            rows={rows}
            providerName={providerName}
            todayKey={todayKey}
            pending={pending}
            run={run}
          />
        </>
      )}

      {tab === "history" && (
        <SendHistory
          sends={sends}
          pending={pending}
          onCancel={(send) => run(() => cancelSendAction(send.key), "Message cancelled", `send-${send.key}`)}
          onRetry={(send) => run(() => retrySendAction(send.key), "Trying again", `send-${send.key}`)}
        />
      )}
    </div>
  );
}
