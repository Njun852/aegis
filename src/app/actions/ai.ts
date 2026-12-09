"use server";

import { revalidatePath } from "next/cache";
import { generateAdsDailyReport, generateAdsInsight } from "@/lib/ai/ads-insight";
import { generateDailyReport } from "@/lib/ai/daily-report";
import { draftEmail } from "@/lib/ai/compose";
import {
  draftInboxReplies,
  draftReply,
  REPLY_PROMPT_VERSION,
} from "@/lib/ai/reply";
import { generateInsight } from "@/lib/ai/insight";
import { draftSms } from "@/lib/ai/sms-draft";
import { triageInbox } from "@/lib/ai/mail-triage";
import { scanPurchaseOrders } from "@/lib/ai/po-approval";
import { runAutoReplies } from "@/lib/mail/auto-reply-run";
import { syncMailbox } from "@/lib/mail/ingest";
import { explainMailFailure } from "@/lib/mail/failures";
import { isAiConfigured } from "@/lib/ai/client";
import { explainFailure } from "@/lib/ai/failures";
import { requireModule } from "@/lib/dal/businesses";
import { applyReplyDraft, findMessage } from "@/lib/dal/mail";
import { DATE_RANGES } from "@/lib/data/dashboard";
import { generateReportSummary } from "@/lib/ai/report";
import type { DateRange, ReportSummary } from "@/types";

/**
 * The only entry points to the model from the browser. Each one asserts the
 * module entitlement first — the same boundary the bookings and inventory
 * actions use — so a hand-crafted POST cannot spend tokens on a business that
 * is not entitled to the screen it belongs to.
 */

export interface InsightState {
  text: string | null;
  note: string | null;
}

export async function generateInsightAction(
  range: DateRange,
): Promise<InsightState> {
  await requireModule("dashboard");

  // The range comes from the browser, so it is checked rather than trusted —
  // everything else the prompt sees is assembled server-side from the tenant's
  // own collections.
  if (!DATE_RANGES.includes(range)) {
    return { text: null, note: null };
  }

  if (!isAiConfigured()) return { text: null, note: null };

  const result = await generateInsight(range);
  return result.ok
    ? { text: result.data, note: null }
    : { text: null, note: explainFailure(result.reason) };
}

export interface ReportSummaryState {
  summary: ReportSummary | null;
  /** Why there is no summary, worded for a person. */
  note: string | null;
}

/**
 * Writes the full report's AI summary. This is the only thing that can start
 * that generation: opening the report reads the cache and nothing else. A
 * repeat for unchanged figures is served from the cache at no cost.
 */
export async function generateReportSummaryAction(
  range: DateRange,
): Promise<ReportSummaryState> {
  await requireModule("dashboard");

  // The range is the only thing taken from the browser; the figures are
  // rebuilt on the server.
  if (!DATE_RANGES.includes(range)) {
    return { summary: null, note: "That report range is not one AEGIS offers." };
  }
  if (!isAiConfigured()) {
    return { summary: null, note: "AI is not configured on this install." };
  }

  const result = await generateReportSummary(range);
  return result.ok
    ? { summary: result.data, note: null }
    : { summary: null, note: explainFailure(result.reason) };
}

export interface SyncInboxState {
  /** Messages retrieved from the mailbox that AEGIS had not seen before. */
  retrieved: number;
  analysed: number;
  pending: number;
  /** Suggested Reply fields written on this run. */
  drafted: number;
  /** Messages still waiting for one, when the per-run cap was reached. */
  draftsPending: number;
  /** Automatic replies that went out on this run, and ones the mailbox refused. */
  autoReplied: number;
  autoReplyFailed: number;
  /** Quotations the AI recorded as Approved from a customer's purchase order on this run. */
  poApproved: { ref: string; poNumber: string; customer: string }[];
  /** Emails that look like a purchase order but could not be matched to one quotation. */
  poReview: number;
  note: string | null;
  /** A mailbox failure, worded for a person. Null when there is nothing wrong. */
  mailNote: string | null;
}

const QUIET: SyncInboxState = {
  retrieved: 0,
  analysed: 0,
  pending: 0,
  drafted: 0,
  draftsPending: 0,
  autoReplied: 0,
  autoReplyFailed: 0,
  poApproved: [],
  poReview: 0,
  note: null,
  mailNote: null,
};

/** A business's inbox is synced at most this often, however many tabs ask. */
const INBOX_MIN_GAP_MS = 60_000;

const inboxSyncs = globalThis as typeof globalThis & {
  aegisInboxSyncs?: Map<string, { running: Promise<SyncInboxState> | null; finishedAt: number }>;
};

/**
 * The automatic inbox sync, which every signed-in tab runs every two minutes.
 * Analyses only what has never been analysed, so a run over an already-triaged
 * inbox does nothing and costs nothing.
 *
 * One sync per business at a time, and not twice within a minute. Two tabs
 * landing together is ordinary now that every open screen syncs; without this
 * they would both fetch the same mail and, worse, both pay to triage the same
 * messages before either had stored its result. A caller that arrives while a
 * sync is running shares that sync's result.
 */
export async function syncInboxAction(): Promise<SyncInboxState> {
  const business = await requireModule("mail");

  const syncs = (inboxSyncs.aegisInboxSyncs ??= new Map());
  const last = syncs.get(business.id);
  if (last?.running) return last.running;
  if (last && Date.now() - last.finishedAt < INBOX_MIN_GAP_MS) return QUIET;

  const running = syncInbox(business).finally(() =>
    syncs.set(business.id, { running: null, finishedAt: Date.now() }),
  );
  syncs.set(business.id, { running, finishedAt: last?.finishedAt ?? 0 });
  return running;
}

async function syncInbox(business: { name: string; modules: string[] }): Promise<SyncInboxState> {
  /**
   * Retrieve first, then analyse what arrived. The order matters: triage is a
   * set difference over what is stored, so anything pulled in on this run is
   * picked up by the same sweep rather than waiting for the next one.
   *
   * A mailbox that is simply not connected is not an error — it is the state
   * this install has been in all along, and the screen already says so. Only a
   * real failure is worth reporting here.
   */
  const retrieval = await syncMailbox();
  const mailNote =
    retrieval.failed && retrieval.failed !== "not-configured"
      ? explainMailFailure(retrieval.failed)
      : null;

  if (!isAiConfigured()) {
    return {
      retrieved: retrieval.added,
      analysed: 0,
      pending: 0,
      drafted: 0,
      draftsPending: 0,
      autoReplied: 0,
      autoReplyFailed: 0,
      poApproved: [],
      poReview: 0,
      note: null,
      mailNote,
    };
  }

  const report = await triageInbox();

  // Drafting runs second and only over what triage has already classified: the
  // draft depends on the category and the approval flag, so drafting first
  // would mean paying twice for the same message. If triage could not finish,
  // there is nothing newly eligible to draft, so this run stops here.
  const replies = report.stoppedBecause
    ? { pending: 0, drafted: 0, stoppedBecause: null }
    : await draftInboxReplies();

  // Last, because it only reads what triage and drafting stored: no model call,
  // so it runs even when drafting stopped early. Off unless an admin switched
  // it on for this business.
  const auto = await runAutoReplies();

  // Customers approving a quotation by email, usually with a purchase order.
  // Only records the quotation as Approved; the job order is for staff to make.
  // Needs triage done (it skips spam and newsletters by category) and the
  // business to keep its quotations in AEGIS.
  const po =
    !report.stoppedBecause && business.modules.includes("quotes")
      ? await scanPurchaseOrders(business.name)
      : { approved: [], review: 0, stoppedBecause: null };
  if (po.approved.length > 0) {
    revalidatePath("/quotations");
    for (const entry of po.approved) revalidatePath(`/quotations/${entry.ref}`);
  }

  if (
    retrieval.added > 0 ||
    report.analysed > 0 ||
    replies.drafted > 0 ||
    auto.sent + auto.failed + auto.held > 0 ||
    po.approved.length + po.review > 0
  ) {
    revalidatePath("/mail");
    revalidatePath("/dashboard");
  }

  const stopped = report.stoppedBecause ?? replies.stoppedBecause ?? po.stoppedBecause;

  return {
    retrieved: retrieval.added,
    analysed: report.analysed,
    pending: report.pending,
    drafted: replies.drafted,
    draftsPending: Math.max(0, replies.pending - replies.drafted),
    autoReplied: auto.sent,
    autoReplyFailed: auto.failed,
    poApproved: po.approved,
    poReview: po.review,
    note: stopped ? explainFailure(stopped) : null,
    mailNote,
  };
}

export interface ComposeDraftState {
  subject: string | null;
  body: string | null;
  note: string | null;
}

export async function draftEmailAction(
  to: string,
  intent: string,
): Promise<ComposeDraftState> {
  await requireModule("mail");

  const trimmed = intent.trim();
  if (!trimmed) {
    return { subject: null, body: null, note: "Say what the email should do." };
  }

  if (!isAiConfigured()) {
    return {
      subject: null,
      body: null,
      note: explainFailure("not-configured"),
    };
  }

  const result = await draftEmail({ to: to.trim(), intent: trimmed });
  return result.ok
    ? { subject: result.data.subject, body: result.data.body, note: null }
    : { subject: null, body: null, note: explainFailure(result.reason) };
}

export interface SmsSuggestionState {
  body: string | null;
  note: string | null;
}

/**
 * Text Blast's "Suggest with AI": a short SMS from what the person has written
 * on the New message tab, or from what they say it should do. On request only,
 * like Mail's suggested reply; it returns text for the box and sends nothing.
 */
export async function draftSmsAction(draft: string, steer?: string): Promise<SmsSuggestionState> {
  const business = await requireModule("sms");

  const written = String(draft ?? "").trim();
  const wanted = String(steer ?? "").trim();
  if (!written && !wanted) {
    return { body: null, note: "Write a few words of the message, or say what it should do." };
  }
  if (!isAiConfigured()) {
    return { body: null, note: explainFailure("not-configured") };
  }

  const result = await draftSms({ businessName: business.name, draft: written, steer: wanted });
  return result.ok
    ? { body: result.data.body, note: null }
    : { body: null, note: explainFailure(result.reason) };
}

export interface DailyReportState {
  text: string | null;
  /** ISO 8601: when the report shown was written. */
  at: string | null;
  note: string | null;
}

/**
 * Today's report for the dashboard. Only on request — opening the dashboard
 * reads the stored one and nothing else — and rewritten at most once an hour,
 * only when the figures have moved; see `hourly-report.ts`.
 */
export async function generateDailyReportAction(): Promise<DailyReportState> {
  await requireModule("dashboard");
  if (!isAiConfigured()) return { text: null, at: null, note: explainFailure("not-configured") };

  const result = await generateDailyReport();
  return result.ok
    ? { text: result.data.text, at: result.data.at, note: null }
    : { text: null, at: null, note: explainFailure(result.reason) };
}

/** Today's report for the Ads screen; the same hourly rule. */
export async function generateAdsDailyReportAction(): Promise<DailyReportState> {
  await requireModule("ads");
  if (!isAiConfigured()) return { text: null, at: null, note: explainFailure("not-configured") };

  const result = await generateAdsDailyReport();
  if (!result) {
    return { text: null, at: null, note: "No daily report: connect a Meta ad account, or no campaigns have figures today." };
  }
  return result.ok
    ? { text: result.data.text, at: result.data.at, note: null }
    : { text: null, at: null, note: explainFailure(result.reason) };
}

export async function generateAdsInsightAction(): Promise<InsightState> {
  await requireModule("ads");

  if (!isAiConfigured()) return { text: null, note: null };

  const result = await generateAdsInsight();
  return result.ok
    ? { text: result.data, note: null }
    : { text: null, note: explainFailure(result.reason) };
}

export interface ReplyDraftState {
  body: string | null;
  note: string | null;
}

/**
 * Drafts a reply to one message, on request.
 *
 * Without `steer` this writes the message's stored Suggested Reply — used for a
 * message the sweep has not reached yet, since the per-run cap exists so a
 * large first sync cannot empty the budget.
 *
 * With `steer` — a suggestion chip, or the user's own words — it drafts that
 * particular reply and returns it for the composer without storing it. Both
 * paths run through the same guardrails, and the steer cannot loosen them.
 *
 * The message is re-read from the tenant's own collection rather than taken
 * from the browser: the only thing the client supplies is an id, so nothing a
 * caller sends can end up in the prompt.
 */
export async function draftReplyAction(
  messageId: string,
  steer?: string,
): Promise<ReplyDraftState> {
  await requireModule("mail");

  if (!isAiConfigured()) {
    return { body: null, note: explainFailure("not-configured") };
  }

  const message = await findMessage(messageId.trim());
  if (!message) {
    return { body: null, note: "That message is no longer in this inbox." };
  }

  const wanted = steer?.trim();
  const result = await draftReply(message, wanted || undefined);
  if (!result.ok) {
    return { body: null, note: explainFailure(result.reason) };
  }

  // A steered draft is one person's take on this message, so it goes to the
  // composer and no further. Only the neutral draft becomes the message's
  // stored Suggested Reply — the field the acceptance test reads.
  if (!wanted) {
    await applyReplyDraft(message.id, result.data.body, REPLY_PROMPT_VERSION);
    revalidatePath("/mail");
  }

  return { body: result.data.body, note: null };
}
