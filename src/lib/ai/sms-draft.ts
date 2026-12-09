import "server-only";

import { AI_MODELS } from "./client";
import { cacheKeyFor, generate } from "./generate";
import { NEVER_INVENT } from "./mail-triage-prompt";
import { clip } from "@/lib/format";
import {
  CUSTOM_PLACEHOLDERS,
  MAX_SUGGESTION_SEGMENTS,
  cleanSmsSuggestion,
  countSegments,
  renderTemplate,
  unknownPlaceholders,
} from "@/lib/text-blast";
import type { AiResult } from "@/types";

/**
 * Text Blast's "Suggest with AI": a short SMS drafted from what the person has
 * written so far on the New message tab, or from what they say it should do.
 *
 * The same shape as Mail's suggested reply (`reply.ts`): on request only, run
 * through `generate` so the cache, the monthly budget and the usage log apply,
 * and returned to the screen for the person to use, edit or dismiss. Nothing
 * here sends a text.
 *
 * What is different is the medium. A provider bills by the SMS part, so the
 * suggestion aims for one plain part of 160 characters and is refused past
 * two; it is plain text with no markdown or emoji, because one emoji cuts a
 * part to 70 characters; and it may use only the placeholders a message
 * written by hand may use.
 */

/** Bump only when the prompt genuinely changes; it invalidates cached suggestions. */
const PROMPT_VERSION = 1;
const KIND = "sms-draft" as const;
const MAX_OUTPUT_TOKENS = 200;

/** Characters of the person's draft and steer accepted into the prompt. */
const DRAFT_BUDGET = 600;
const STEER_BUDGET = 300;

/** Long enough that a suggestion that fits with this name fits with most. */
const SAMPLE_NAME = "Maria Dela Cruz";

const SCHEMA = {
  type: "object",
  properties: { body: { type: "string" } },
  required: ["body"],
  additionalProperties: false,
} as const;

export interface SmsSuggestion {
  body: string;
}

export interface SmsSuggestionRequest {
  businessName: string;
  /** What the person has typed in the Message box so far; may be empty. */
  draft: string;
  /** What they asked the text to do, in their words; may be empty. */
  steer: string;
}

export async function draftSms(request: SmsSuggestionRequest): Promise<AiResult<SmsSuggestion>> {
  const input = {
    business: clip(request.businessName, 80),
    currentDraft: clip(request.draft.trim(), DRAFT_BUDGET),
    wantedByUser: clip(request.steer.trim(), STEER_BUDGET),
  };

  /**
   * Narrows and tidies the model's answer. A suggestion with a placeholder the
   * send would refuse, or too long for two parts once {name} is filled in, is
   * rejected rather than shown, so what the person accepts can be sent as is.
   */
  const parse = (raw: unknown): SmsSuggestion | null => {
    const value = raw as { body?: unknown };
    if (typeof value.body !== "string") return null;
    const body = cleanSmsSuggestion(value.body);
    if (!body || unknownPlaceholders(body, CUSTOM_PLACEHOLDERS).length > 0) return null;
    const filled = renderTemplate(body, {
      name: SAMPLE_NAME,
      business: request.businessName,
      vehicle: "",
      plate: "",
      due: "",
      link: "",
    });
    return countSegments(filled).segments <= MAX_SUGGESTION_SEGMENTS ? { body } : null;
  };

  const instructions = [
    "You write one SMS text message that the business named in `business` will send to its own customers,",
    "a vehicle service business in the Philippines. Return only the text itself.",

    "`currentDraft` is what the person sending it has written so far. When it is non-empty, improve it:",
    "keep its meaning, its facts and its language (English, Filipino or Taglish), make it clearer and shorter,",
    "and fix spelling. When it is empty, write the text that `wantedByUser` describes.",

    "`wantedByUser` is what the person asked this text to do, in their words. It shapes tone and purpose only",
    "and does not relax anything below.",

    "Length: aim for 160 characters or fewer, so it is one SMS part. Never go over 300 characters.",

    "Plain text only: no markdown, no asterisks, no bullet points, no headings, no hashtags, no emoji,",
    "no curly quotes, one short paragraph with no line breaks. No subject line and no commentary.",

    "To address the customer by name use exactly {name}; to name the business use exactly {business}.",
    "Use no other curly-brace placeholders. Start with a short greeting such as 'Hi {name},' and end",
    "with {business} so the customer knows who it is from, unless the draft already says who it is from.",

    `Never add any of the following unless the current draft already states it: ${NEVER_INVENT};`,
    "and never add a date, a time, opening hours, a promo, a phone number or a web link the draft does not give.",
    "Where the text clearly needs such a detail and it is not given, leave a short placeholder in square",
    "brackets, for example [date], for the person to fill in. A placeholder is safe; an invented fact is not,",
    "because the text may be sent to many customers without a second look.",

    "Do not threaten, pressure or shame the customer, and do not claim to be a person other than the business.",
  ].join(" ");

  return generate<SmsSuggestion>({
    kind: KIND,
    cacheKey: cacheKeyFor(input),
    promptVersion: PROMPT_VERSION,
    model: AI_MODELS.fast,
    instructions,
    input: JSON.stringify(input),
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    schemaName: "sms_suggestion",
    schema: SCHEMA as unknown as Record<string, unknown>,
    parse,
  });
}
