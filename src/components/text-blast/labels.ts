import type { BadgeTone } from "@/components/ui";
import type { SmsKind, SmsStatus } from "@/types";

/**
 * How a text's state and origin are worded, wherever one is shown. A text that
 * is still waiting is never called sent.
 */
export const STATUS_BADGE: Record<SmsStatus, { tone: BadgeTone; icon: string; label: string }> = {
  scheduled: { tone: "accent", icon: "calendar", label: "Scheduled" },
  queued: { tone: "warning", icon: "clock", label: "Not sent yet" },
  sending: { tone: "accent", icon: "send", label: "Sending" },
  sent: { tone: "positive", icon: "check", label: "Sent" },
  failed: { tone: "negative", icon: "circle-alert", label: "Failed to send" },
  expired: { tone: "neutral", icon: "minus", label: "Never sent" },
  cancelled: { tone: "neutral", icon: "x", label: "Cancelled" },
};

/** The order a send's statuses are listed in: what needs a look first. */
export const STATUS_ORDER: SmsStatus[] = ["failed", "scheduled", "queued", "sending", "sent", "expired", "cancelled"];

export const KIND_LABEL: Record<SmsKind, string> = {
  "service-due": "Automatic reminder",
  manual: "Reminder sent by hand",
  custom: "Message",
};
