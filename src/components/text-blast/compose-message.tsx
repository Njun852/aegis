"use client";

import { useDeferredValue, useMemo, useRef, useState, useTransition } from "react";
import type { CSSProperties, ReactNode } from "react";
import { draftSmsAction } from "@/app/actions/ai";
import { INPUT, Modal, Notice, Panel } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { FilterChip } from "@/components/text-blast/filter-chip";
import { PeopleFile, reviewPicked, type PickedFile } from "@/components/text-blast/people-file";
import { Badge, Button, SearchInput } from "@/components/ui";
import { useTypewriter } from "@/hooks/use-typewriter";
import { formatManila } from "@/lib/booking-slots";
import {
  CUSTOM_PLACEHOLDERS,
  MAX_CUSTOM_RECIPIENTS,
  MAX_SCHEDULE_DAYS,
  MAX_TEMPLATE_LENGTH,
  RELIABLE_UNICODE_SEGMENTS,
  TEXTS_PER_MINUTE,
  countSegments,
  isSendingHour,
  parseNumbers,
  parseSendAt,
  renderTemplate,
  smsSize,
  toE164,
  unicodeInSms,
  unknownPlaceholders,
} from "@/lib/text-blast";
import type { CustomMessageInput, TextBlastRecipient } from "@/types";

export interface ComposeMessageProps {
  businessName: string;
  recipients: TextBlastRecipient[];
  providerName: string | null;
  /** Today in Manila, "2026-12-22". */
  todayKey: string;
  pending: boolean;
  /** Sends or schedules; calls `done` once it went through, so the form can clear. */
  onSend: (input: CustomMessageInput, done: () => void) => void;
}

type Source = "customers" | "file" | "numbers";

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** "2026-12-24" plus some days. */
const dayAfter = (dateKey: string, days: number) => new Date(Date.parse(`${dateKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/**
 * A message written by hand, in three steps: who gets it (customers, a list
 * from a file, typed numbers, or all three), what it says, and when it goes.
 * The panel beside them adds it all up and is the only place it is sent from.
 */
export function ComposeMessage({ businessName, recipients, providerName, todayKey, pending, onSend }: ComposeMessageProps) {
  const [source, setSource] = useState<Source>("customers");
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [file, setFile] = useState<PickedFile | null>(null);
  const [numbers, setNumbers] = useState("");
  const [body, setBody] = useState("");
  const [later, setLater] = useState(false);
  const [day, setDay] = useState("");
  const [time, setTime] = useState("09:00");
  /** The message as it was when Send was pressed, waiting for a yes. Null while nothing is asked. */
  const [confirming, setConfirming] = useState(false);
  /** What was last sent for, and the id it carried: see `requestId`. */
  const request = useRef<{ content: string; id: string } | null>(null);
  const toast = useToast();
  const messageRef = useRef<HTMLTextAreaElement>(null);
  /** What the person asked the suggestion to do, and the suggestion on offer. */
  const [helping, setHelping] = useState(false);
  const [steer, setSteer] = useState("");
  const [suggestion, setSuggestion] = useState<string | null>(null);
  const [suggesting, startSuggesting] = useTransition();
  const { shown: suggestionShown, done: suggestionDone } = useTypewriter(suggestion, { durationMs: 900 });
  /** True while a suggestion that has arrived is still filling its box. */
  const suggestionWriting = suggestion !== null && !suggestionDone;

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return recipients.filter(
      (customer) => !term || customer.name.toLowerCase().includes(term) || customer.phone.includes(term),
    );
  }, [recipients, search]);

  const textable = (customer: TextBlastRecipient) => customer.mobile && !customer.optedOut;
  const typed = useMemo(() => parseNumbers(numbers), [numbers]);
  const fileRows = useMemo(() => reviewPicked(file), [file]);
  const filePeople = useMemo(
    () => fileRows.filter((row) => row.state === "ok" && row.to && !file?.without.has(row.row)).map((row) => ({ to: row.to!, name: row.name })),
    [fileRows, file],
  );

  /** Everyone it goes to, one per number, in the order the server decides whose name wins. */
  const people = useMemo(() => {
    const byNumber = new Map<string, string>();
    for (const customer of recipients) {
      if (!picked.has(customer.ref) || customer.optedOut) continue;
      const to = toE164(customer.phone);
      if (to && !byNumber.has(to)) byNumber.set(to, customer.name);
    }
    for (const person of filePeople) if (!byNumber.has(person.to)) byNumber.set(person.to, person.name);
    for (const to of typed.valid) if (!byNumber.has(to)) byNumber.set(to, "");
    return [...byNumber].map(([to, name]) => ({ to, name }));
  }, [recipients, picked, filePeople, typed]);
  const count = people.length;
  /** Picked in more than one place: still one text. */
  const overlap = picked.size + filePeople.length + typed.valid.length - count;

  const first = people.find((person) => person.name) ?? people[0];
  /** A text as one person would get it. */
  const fillFor = (text: string, name: string) => renderTemplate(text, { name, business: businessName, vehicle: "", plate: "", due: "", link: "" });
  const fill = (text: string) => fillFor(text, first ? first.name : "Juan");
  const preview = fill(body);
  const size = smsSize(preview);
  // Counted for every person, since a long name can tip a text into two. Deferred: typing stays quick with a long list.
  const counted = useDeferredValue(body);
  const billed = useMemo(
    () => people.reduce((sum, person) => sum + smsSize(renderTemplate(counted, { name: person.name, business: businessName, vehicle: "", plate: "", due: "", link: "" })).segments, 0),
    [people, counted, businessName],
  );
  /** Emoji and the like, which send the text as Unicode: a long one may never arrive. */
  const symbols = unicodeInSms(body);
  const risky = symbols.length > 0 && size.segments > RELIABLE_UNICODE_SEGMENTS;
  const unknown = unknownPlaceholders(body, CUSTOM_PLACEHOLDERS);
  /** "[date]" and the like, left by a suggestion for the person to fill in. */
  const blanks = [...new Set(body.match(BLANK) ?? [])];
  const suggestionSize = suggestion ? countSegments(fill(suggestion)) : null;

  const sendAt = later && day && time ? `${day}T${time}` : null;
  // Read as Manila time wherever this computer is set. Whether it has passed is checked when Send is pressed, and by the server.
  const sendDate = sendAt ? new Date(`${sendAt}:00+08:00`) : null;
  const when = sendDate && !Number.isNaN(sendDate.getTime()) ? formatManila(sendDate) : null;

  /**
   * Asks for a suggestion, on request only, like Mail's suggested reply: from
   * what is in the Message box, steered by whatever the person typed beside
   * the button. It lands beside the message, never in it, until they use it.
   */
  const suggest = () => {
    const wanted = steer.trim();
    startSuggesting(async () => {
      try {
        const result = await draftSmsAction(body, wanted);
        if (result.body) {
          setSuggestion(result.body);
          return;
        }
        toast({
          tone: "error",
          title: "No suggestion written",
          description: result.note ?? "The suggestion could not be produced.",
          key: "sms-suggestion",
        });
      } catch {
        toast({ tone: "error", title: "No suggestion written", description: "Please try again.", key: "sms-suggestion" });
      }
    });
  };

  /** Puts the suggestion in the Message box; with `edit`, leaves the cursor there to change it. */
  const acceptSuggestion = (edit: boolean) => {
    if (!suggestion) return;
    setBody(suggestion);
    setSuggestion(null);
    setSteer("");
    if (edit) {
      requestAnimationFrame(() => {
        const box = messageRef.current;
        if (!box) return;
        box.focus();
        box.setSelectionRange(box.value.length, box.value.length);
      });
    }
  };

  /** Puts a placeholder where the cursor is. */
  const insert = (name: string) => {
    const box = messageRef.current;
    const at = box?.selectionStart ?? body.length;
    const end = box?.selectionEnd ?? at;
    const before = body.slice(0, at);
    const text = `${before && !/\s$/.test(before) ? " " : ""}{${name}}`;
    setBody(before + text + body.slice(end));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(at + text.length, at + text.length);
    });
  };

  const shownTextable = shown.filter(textable);
  const allShownPicked = shownTextable.length > 0 && shownTextable.every((customer) => picked.has(customer.ref));

  const toggle = (ref: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });

  const selectAllLabel = `${allShownPicked ? "Clear All" : "Select All"} ${search.trim() ? "shown " : ""}customers who can be texted`;

  const toggleShown = () =>
    setPicked((current) => {
      const next = new Set(current);
      for (const customer of shownTextable) {
        if (allShownPicked) next.delete(customer.ref);
        else next.add(customer.ref);
      }
      return next;
    });

  /** The first thing still to do, in the order of the steps; null when it is ready to go. */
  const todo =
    typed.invalid.length > 0
      ? "Fix the typed numbers"
      : count === 0
        ? "Choose who gets it"
        : count > MAX_CUSTOM_RECIPIENTS
          ? `At most ${MAX_CUSTOM_RECIPIENTS.toLocaleString("en-US")} people`
          : !preview
            ? "Write the message"
            : unknown.length > 0 || blanks.length > 0
              ? "Fix the message"
              : later && !when
                ? "Choose the date and time"
                : null;

  const ask = () => {
    if (sendAt) {
      const chosen = parseSendAt(sendAt, new Date());
      if (!chosen.ok) {
        toast({ tone: "error", title: "Not scheduled", description: chosen.error, key: "text-blast-compose" });
        return;
      }
    }
    setConfirming(true);
  };

  const send = () => {
    setConfirming(false);
    const input: CustomMessageInput = {
      body,
      customerRefs: [...picked],
      numbers,
      people: filePeople,
      fileName: file?.read.fileName,
      sendAt,
    };
    // The same message pressed again, after a dropped connection say, keeps its
    // id, and the server knows it. Anything changed makes it a new message.
    const content = JSON.stringify(input);
    if (request.current?.content !== content) {
      request.current = { content, id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}` };
    }
    onSend({ ...input, requestId: request.current.id }, () => {
      request.current = null;
      setPicked(new Set());
      setFile(null);
      setNumbers("");
      setBody("");
      setLater(false);
      setDay("");
      setTime("09:00");
    });
  };

  const minutes = Math.ceil(count / TEXTS_PER_MINUTE);

  return (
    <div className="grid items-start gap-3.5 wide:grid-cols-[minmax(0,1fr)_340px]">
      <div className="flex min-w-0 flex-col gap-3.5">
        <Panel title="1. Who gets it" icon="users" action={<span style={HINT}>{count > 0 ? plural(count, "person", "people") : "Nobody yet"}</span>}>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Where the people come from">
            <FilterChip icon="users" label="Customers" count={picked.size || undefined} active={source === "customers"} onClick={() => setSource("customers")} />
            <FilterChip icon="upload" label="From a file" count={filePeople.length || undefined} active={source === "file"} onClick={() => setSource("file")} />
            <FilterChip icon="phone" label="Type numbers" count={typed.valid.length || undefined} active={source === "numbers"} onClick={() => setSource("numbers")} />
          </div>

          {source === "customers" && (
            <>
              <SearchInput placeholder="Search name, phone..." value={search} onChange={setSearch} width="100%" />
              <div style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", overflow: "hidden" }}>
                <label
                  title={selectAllLabel}
                  style={{ ...ROW, background: "var(--surface-inset)", cursor: shownTextable.length ? "pointer" : "default" }}
                >
                  <input
                    type="checkbox"
                    aria-label={selectAllLabel}
                    checked={allShownPicked}
                    disabled={shownTextable.length === 0}
                    onChange={toggleShown}
                  />
                  <span style={{ fontSize: "12px", fontWeight: 600 }}>
                    {allShownPicked ? "Clear All" : "Select All"} {search.trim() ? "shown" : ""} ({shownTextable.length})
                  </span>
                </label>
                <div style={{ maxHeight: 320, overflowY: "auto" }}>
                  {shown.map((customer) => {
                    const ok = textable(customer);
                    return (
                      <label
                        key={customer.ref}
                        style={{ ...ROW, cursor: ok ? "pointer" : "default", opacity: ok ? 1 : 0.6 }}
                        title={ok ? undefined : customer.optedOut ? "This customer asked not to be texted." : "No mobile number on file."}
                      >
                        <input
                          type="checkbox"
                          checked={ok && picked.has(customer.ref)}
                          disabled={!ok}
                          onChange={() => toggle(customer.ref)}
                        />
                        <span className="flex min-w-0 flex-1 flex-col leading-tight">
                          <span style={CELL}>{customer.name || customer.ref}</span>
                          <span style={MUTED}>{customer.phone || "No phone"}</span>
                        </span>
                        {!ok && (
                          <Badge tone="neutral" icon="minus">
                            {customer.optedOut ? "Opted out" : "No mobile"}
                          </Badge>
                        )}
                      </label>
                    );
                  })}
                  {shown.length === 0 && (
                    <div style={{ padding: "20px 10px", textAlign: "center", fontSize: "12px", color: "var(--text-muted)" }}>
                      {recipients.length === 0 ? "No customers on file yet. Use a file or type numbers instead." : "No customers match this search."}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}

          {source === "file" && <PeopleFile picked={file} rows={fileRows} onChange={setFile} />}

          {source === "numbers" && (
            <label className="flex flex-col gap-1.5">
              <textarea
                rows={4}
                aria-label="Mobile numbers"
                value={numbers}
                placeholder={"0917 123 4567\n0918 765 4321"}
                onChange={(event) => setNumbers(event.target.value)}
                style={{ ...INPUT, resize: "vertical", lineHeight: "19px" }}
              />
              <span style={{ ...HINT, color: typed.invalid.length ? "var(--status-negative)" : "var(--text-muted)" }}>
                {typed.invalid.length
                  ? `Not a mobile number: ${typed.invalid.slice(0, 3).join(", ")}`
                  : "One per line or separated by commas. Philippine mobiles only."}
              </span>
            </label>
          )}
        </Panel>

        <Panel
          title="2. What it says"
          icon="pen-line"
          action={
            <Button size="sm" variant={helping ? "secondary" : "ghost"} icon="sparkles" aria-expanded={helping} onClick={() => setHelping(!helping)}>
              Help me write
            </Button>
          }
        >
          <textarea
            ref={messageRef}
            rows={5}
            aria-label="Message"
            value={body}
            maxLength={MAX_TEMPLATE_LENGTH}
            placeholder={`Hi {name}, your car is due for its service. Call us to book. ${businessName}`}
            onChange={(event) => setBody(event.target.value)}
            style={{ ...INPUT, resize: "vertical", lineHeight: "20px" }}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <span style={HINT}>Add</span>
            <button type="button" title="Puts in {name}, which becomes each person's own name" onClick={() => insert("name")} style={CHIP}>
              their name
            </button>
            <button type="button" title="Puts in {business}" onClick={() => insert("business")} style={CHIP}>
              {businessName}
            </button>
            <span style={HINT}>{"{name}"} is left out for anyone without a name.</span>
          </div>
          {unknown.length > 0 && (
            <Notice tone="error">
              A message can use only {CUSTOM_PLACEHOLDERS.map((name) => `{${name}}`).join(" and ")}, not {unknown.map((name) => `{${name}}`).join(", ")}.
            </Notice>
          )}
          {blanks.length > 0 && (
            <Notice tone="warning">Fill in {blanks.join(", ")} before sending: the message would go out with the brackets in it.</Notice>
          )}
          {helping && (
            /* On request, beside the message, never sent by itself. */
            <div style={SUGGEST_PANEL}>
              {(suggesting || suggestionWriting) && (
                <span role="status" style={{ ...HINT, display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <span style={PULSE_DOT} />
                  {suggesting ? "AEGIS is writing…" : "writing…"}
                </span>
              )}
              {suggestion !== null ? (
                <>
                  <p
                    aria-live="polite"
                    style={{ margin: 0, fontSize: "12.5px", lineHeight: "19px", color: "var(--text-primary)", overflowWrap: "anywhere" }}
                  >
                    {suggestionWriting ? suggestionShown : suggestion}
                  </p>
                  {suggestionSize && (
                    <span style={{ fontSize: "11px", color: suggestionSize.segments > 1 ? "var(--status-warning)" : "var(--text-muted)" }}>
                      {suggestionSize.characters} characters · {suggestionSize.segments} {suggestionSize.segments === 1 ? "text" : "texts"} per person
                      {BLANK_ONE.test(suggestion) ? " · fill in the parts in square brackets" : ""}
                    </span>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <Button size="sm" variant="primary" icon="check" disabled={suggestionWriting} onClick={() => acceptSuggestion(false)}>
                      Use this
                    </Button>
                    <Button size="sm" variant="secondary" disabled={suggestionWriting} onClick={() => acceptSuggestion(true)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="outline" icon="x" onClick={() => setSuggestion(null)}>
                      Dismiss
                    </Button>
                    <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
                      {body.trim() ? "Using it replaces the message above." : "Read it before sending."}
                    </span>
                  </div>
                </>
              ) : (
                <span style={{ fontSize: "11px", lineHeight: "16px", color: "var(--text-muted)", textWrap: "pretty" }}>
                  {body.trim()
                    ? "AEGIS can shorten what you wrote into one plain text."
                    : "Write a few words above, or say below what the text should do, and AEGIS will suggest one."}
                </span>
              )}

              <div className="flex items-center gap-2">
                <input
                  value={steer}
                  aria-label="What the suggested text should do"
                  placeholder="or say what the text should do…"
                  maxLength={300}
                  onChange={(event) => setSteer(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (steer.trim() || body.trim()) && !suggesting) {
                      event.preventDefault();
                      suggest();
                    }
                  }}
                  style={{ ...INPUT, flex: 1, minWidth: 0 }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  icon="sparkles"
                  disabled={suggesting || (!steer.trim() && !body.trim())}
                  onClick={suggest}
                >
                  {suggesting ? "Writing…" : suggestion ? "Suggest again" : "Suggest"}
                </Button>
              </div>
            </div>
          )}
        </Panel>

        <Panel title="3. When it goes" icon="clock">
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="When it goes">
            <Choice checked={!later} title="Send now" detail="Starts as soon as you confirm." onPick={() => setLater(false)} />
            <Choice
              checked={later}
              title="Send later"
              detail="Pick the day and time. You can cancel until then."
              onPick={() => {
                setLater(true);
                if (!day) setDay(dayAfter(todayKey, 1));
              }}
            />
          </div>
          {later && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  aria-label="Day to send"
                  value={day}
                  min={todayKey}
                  max={dayAfter(todayKey, MAX_SCHEDULE_DAYS)}
                  onChange={(event) => setDay(event.target.value)}
                  style={{ ...INPUT, width: 160 }}
                />
                <input type="time" aria-label="Time to send" value={time} onChange={(event) => setTime(event.target.value)} style={{ ...INPUT, width: 130 }} />
                <span style={HINT}>Manila time</span>
              </div>
              {sendDate && when && !isSendingHour(sendDate) && (
                <span style={{ ...HINT, color: "var(--status-warning)" }}>That is outside 9 AM to 6 PM. People may not welcome a text then.</span>
              )}
            </div>
          )}
        </Panel>
      </div>

      <div className="wide:sticky wide:top-4">
        <Panel title="Check and send" icon="check">
          <div className="flex flex-col gap-1.5">
            <span style={HINT}>{first?.name ? `What ${first.name} will get` : "What they will get"}</span>
            <span
              style={{
                padding: "10px 13px",
                borderRadius: "16px 16px 16px 4px",
                background: "var(--surface-inset)",
                fontSize: "13px",
                lineHeight: "19px",
                whiteSpace: "pre-wrap",
                overflowWrap: "anywhere",
                color: preview ? "var(--text-primary)" : "var(--text-muted)",
              }}
            >
              {preview || "Your message shows here."}
            </span>
          </div>

          <dl style={{ margin: 0, display: "flex", flexDirection: "column", gap: 7, fontSize: "12.5px" }}>
            <Fact label="People">
              {count.toLocaleString("en-US")}
              {overlap > 0 && <span style={{ ...HINT, display: "block" }}>{overlap} picked twice, texted once</span>}
            </Fact>
            <Fact label="Length">
              {size.characters.toLocaleString("en-US")} characters
              {size.segments > 1 && <span style={{ ...HINT, display: "block", color: "var(--status-warning)" }}>counts as {size.segments} texts each</span>}
            </Fact>
            <Fact label="Texts billed">{preview ? billed.toLocaleString("en-US") : "0"}</Fact>
            <Fact label="Goes out">
              {later ? (when ?? "Choose a time") : "Now"}
              {minutes > 1 && <span style={{ ...HINT, display: "block" }}>takes about {minutes} minutes</span>}
            </Fact>
          </dl>

          {size.unicode && !risky && (
            <span style={{ ...HINT, color: "var(--status-warning)" }}>
              {symbols.join(" ")} makes each text hold only 70 characters.
            </span>
          )}
          {risky && (
            <Notice tone="warning">
              With {symbols.join(" ")} this goes as {size.segments} texts, and long texts with emoji have been charged but never arrived. Shorten it or take the emoji out.
            </Notice>
          )}

          <Button size="lg" fullWidth icon={later ? "calendar" : "send"} busy={pending} disabled={todo !== null} onClick={ask}>
            {todo ?? `${later ? "Schedule for" : "Send to"} ${plural(count, "person", "people")}`}
          </Button>
          <span style={{ ...HINT, textWrap: "pretty" }}>
            {providerName ? "Customers who opted out are never texted." : "No SMS provider is connected, so it is written and shown as Not sent yet."}
          </span>
        </Panel>
      </div>

      {confirming && (
        <Modal
          title={later ? "Schedule this message?" : "Send this message now?"}
          icon={later ? "calendar" : "send"}
          width={480}
          onClose={() => setConfirming(false)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirming(false)}>
                Go back
              </Button>
              <Button icon={later ? "calendar" : "send"} onClick={send}>
                {later ? "Schedule it" : `Send to ${plural(count, "person", "people")}`}
              </Button>
            </>
          }
        >
          <p style={{ margin: 0, fontSize: "13px", lineHeight: "20px", textWrap: "pretty" }}>
            {later ? (
              <>
                To <strong>{plural(count, "person", "people")}</strong> on <strong>{when}</strong>, Manila time. You can cancel it in History until then.
              </>
            ) : (
              <>
                To <strong>{plural(count, "person", "people")}</strong>. A text cannot be taken back once it is sent.
              </>
            )}{" "}
            {providerName
              ? `It uses about ${plural(billed, "text")} of credit.`
              : "No SMS provider is connected, so it will be written but not sent."}
          </p>
          <p style={{ margin: 0, padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--surface-inset)", fontSize: "12.5px", lineHeight: "19px", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
            {preview}
          </p>
        </Modal>
      )}
    </div>
  );
}

function Choice({ checked, title, detail, onPick }: { checked: boolean; title: string; detail: string; onPick: () => void }) {
  return (
    <label
      className="flex cursor-pointer items-start gap-2.5"
      style={{
        padding: "11px 13px",
        borderRadius: "var(--radius-md)",
        border: `1px solid ${checked ? "var(--accent-primary)" : "var(--border-default)"}`,
        background: checked ? "var(--accent-soft)" : "var(--surface-card)",
      }}
    >
      <input type="radio" name="text-blast-when" checked={checked} onChange={onPick} style={{ marginTop: 2 }} />
      <span className="flex flex-col">
        <span style={{ fontSize: "13px", fontWeight: 600 }}>{title}</span>
        <span style={HINT}>{detail}</span>
      </span>
    </label>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3">
      <dt style={{ color: "var(--text-muted)" }}>{label}</dt>
      <dd style={{ margin: 0, textAlign: "right", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>{children}</dd>
    </div>
  );
}

/** A blank left to fill in, "[date]". Not global, so `test` keeps no state between calls. */
const BLANK_ONE = /\[[^\]\n]{1,40}\]/;
const BLANK = new RegExp(BLANK_ONE.source, "g");

const HINT: CSSProperties = { fontSize: "11px", lineHeight: "16px", fontWeight: 400, color: "var(--text-muted)" };
const SUGGEST_PANEL: CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 8,
  padding: "10px 12px",
  borderRadius: "var(--radius-md)",
  border: "1px solid var(--blue-200)",
  background: "var(--accent-soft)",
};
const PULSE_DOT: CSSProperties = {
  width: 5,
  height: 5,
  borderRadius: "var(--radius-pill)",
  background: "var(--accent-primary)",
  animation: "aegis-pulse-dot 1.4s ease-in-out infinite",
};
const ROW: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  padding: "8px 10px",
  borderBottom: "1px solid var(--gray-50)",
  minWidth: 0,
};
const CELL: CSSProperties = { fontSize: "12.5px", fontWeight: 500, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const MUTED: CSSProperties = { fontSize: "11px", color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" };
const CHIP: CSSProperties = {
  padding: "2px 8px",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-pill)",
  background: "var(--surface-card)",
  fontFamily: "var(--font-mono)",
  fontSize: "11px",
  color: "var(--text-secondary)",
  cursor: "pointer",
};
