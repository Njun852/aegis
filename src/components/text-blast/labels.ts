import type { BadgeTone } from "@/components/ui";
import type { SmsKind, SmsStatus } from "@/types";

/**
 * How a text's state and origin are worded, shared by the Outbox and History so
 * the two tabs never describe the same text differently. A queued text is
 * never called sent.
 */
export const STATUS_BADGE: Record<SmsStatus, { tone: BadgeTone; icon: string; label: string }> = {
  queued: { tone: "warning", icon: "clock", label: "Not sent yet" },
  sent: { tone: "positive", icon: "check", label: "Sent" },
  failed: { tone: "negative", icon: "circle-alert", label: "Failed to send" },
  expired: { tone: "neutral", icon: "minus", label: "Never sent" },
};

export const KIND_LABEL: Record<SmsKind, string> = {
  "service-due": "Automatic",
  manual: "Reminder sent by hand",
  custom: "Written by hand",
};
