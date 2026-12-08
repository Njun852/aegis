"use client";

import { useMemo, useState } from "react";
import type { CSSProperties } from "react";
import { Badge, Button, SearchInput } from "@/components/ui";
import {
  CUSTOM_PLACEHOLDERS,
  MAX_CUSTOM_RECIPIENTS,
  MAX_TEMPLATE_LENGTH,
  countSegments,
  parseNumbers,
  renderTemplate,
  toE164,
  unknownPlaceholders,
} from "@/lib/text-blast";
import type { TextBlastRecipient } from "@/types";

export interface ComposeMessageProps {
  businessName: string;
  recipients: TextBlastRecipient[];
  providerName: string | null;
  pending: boolean;
  /** Sends; calls `done` once it went through, so the form can clear. */
  onSend: (input: { body: string; customerRefs: string[]; numbers: string }, done: () => void) => void;
}

/**
 * A message written by hand: pick customers from CRM, type any other numbers,
 * write the text, send. Goes out at once, whatever the automatic switch says.
 */
export function ComposeMessage({ businessName, recipients, providerName, pending, onSend }: ComposeMessageProps) {
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [numbers, setNumbers] = useState("");
  const [body, setBody] = useState("");

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return recipients.filter(
      (customer) => !term || customer.name.toLowerCase().includes(term) || customer.phone.includes(term),
    );
  }, [recipients, search]);

  const textable = (customer: TextBlastRecipient) => customer.mobile && !customer.optedOut;
  const typed = parseNumbers(numbers);

  // The count the server will reach: one text per distinct number.
  const destinations = new Set<string>(typed.valid);
  for (const customer of recipients) {
    if (!picked.has(customer.ref) || !textable(customer)) continue;
    const to = toE164(customer.phone);
    if (to) destinations.add(to);
  }
  const count = destinations.size;

  const firstPicked = recipients.find((customer) => picked.has(customer.ref) && textable(customer));
  const preview = renderTemplate(body, {
    name: firstPicked?.name || (typed.valid.length > 0 ? "" : "Juan"),
    business: businessName,
    vehicle: "",
    plate: "",
    due: "",
    link: "",
  });
  const size = countSegments(preview);
  const unknown = unknownPlaceholders(body, CUSTOM_PLACEHOLDERS);

  const shownTextable = shown.filter(textable);
  const allShownPicked = shownTextable.length > 0 && shownTextable.every((customer) => picked.has(customer.ref));

  const toggle = (ref: string) =>
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(ref)) next.delete(ref);
      else next.add(ref);
      return next;
    });

  const toggleShown = () =>
    setPicked((current) => {
      const next = new Set(current);
      for (const customer of shownTextable) {
        if (allShownPicked) next.delete(customer.ref);
        else next.add(customer.ref);
      }
      return next;
    });

  const blocked =
    pending ||
    count === 0 ||
    count > MAX_CUSTOM_RECIPIENTS ||
    !body.trim() ||
    unknown.length > 0 ||
    typed.invalid.length > 0;

  const send = () => {
    const texts = count * Math.max(size.segments, 1);
    const confirmed = window.confirm(
      providerName
        ? `Send this message to ${count} ${count === 1 ? "person" : "people"} now? That is about ${texts} ${texts === 1 ? "text" : "texts"} on ${providerName}. It cannot be taken back once sent.`
        : `No SMS provider is connected, so the message will be written for ${count} ${count === 1 ? "person" : "people"} and shown as Not sent yet. Continue?`,
    );
    if (!confirmed) return;
    onSend({ body, customerRefs: [...picked], numbers }, () => {
      setPicked(new Set());
      setNumbers("");
      setBody("");
    });
  };

  return (
    <div className="grid items-start gap-3.5 wide:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" style={{ paddingTop: 4 }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span style={FIELD_LABEL}>
            Customers · {picked.size} picked
          </span>
          <SearchInput placeholder="Search name, phone..." value={search} onChange={setSearch} width={200} />
        </div>

        <div style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", overflow: "hidden" }}>
          <label
            style={{ ...ROW, background: "var(--surface-inset)", cursor: shownTextable.length ? "pointer" : "default" }}
          >
            <input
              type="checkbox"
              checked={allShownPicked}
              disabled={shownTextable.length === 0}
              onChange={toggleShown}
            />
            <span style={{ fontSize: "12px", fontWeight: 600 }}>
              {allShownPicked ? "Clear" : "Pick"} all {search.trim() ? "shown" : ""} ({shownTextable.length})
            </span>
          </label>
          <div style={{ maxHeight: 320, overflowY: "auto" }}>
            {shown.map((customer) => {
              const ok = textable(customer);
              return (
                <label
                  key={customer.ref}
                  style={{ ...ROW, cursor: ok ? "pointer" : "default", opacity: ok ? 1 : 0.6 }}
                  title={ok ? undefined : customer.optedOut ? "This customer switched reminders off." : "No mobile number on file."}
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
                {recipients.length === 0 ? "No customers on file yet. Type numbers below instead." : "No customers match this search."}
              </div>
            )}
          </div>
        </div>

        <label style={FIELD}>
          <span style={FIELD_LABEL}>Other numbers</span>
          <textarea
            rows={2}
            value={numbers}
            placeholder="0917 123 4567, 0918 765 4321"
            onChange={(event) => setNumbers(event.target.value)}
            style={{ ...INPUT, resize: "vertical", lineHeight: "19px" }}
          />
          <span style={{ fontSize: "11px", color: typed.invalid.length ? "var(--status-negative)" : "var(--text-muted)" }}>
            {typed.invalid.length
              ? `Not a mobile number: ${typed.invalid.slice(0, 3).join(", ")}`
              : "One per line or separated by commas. Philippine mobiles only."}
          </span>
        </label>
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
        <label style={FIELD}>
          <span style={FIELD_LABEL}>Message</span>
          <textarea
            rows={6}
            value={body}
            maxLength={MAX_TEMPLATE_LENGTH}
            placeholder={`Hi {name}, ${businessName} is open this Sunday...`}
            onChange={(event) => setBody(event.target.value)}
            style={{ ...INPUT, resize: "vertical", lineHeight: "19px" }}
          />
        </label>
        <div className="flex flex-wrap items-center gap-1.5">
          {CUSTOM_PLACEHOLDERS.map((name) => (
            <button
              key={name}
              type="button"
              title={`Insert {${name}}`}
              onClick={() => setBody((current) => `${current}${current.endsWith(" ") || current === "" ? "" : " "}{${name}}`)}
              style={CHIP}
            >
              {`{${name}}`}
            </button>
          ))}
          <span style={{ fontSize: "11px", color: "var(--text-muted)" }}>
            {"{name}"} is left out for numbers typed in by hand.
          </span>
        </div>
        {unknown.length > 0 && (
          <span role="alert" style={{ fontSize: "11.5px", color: "var(--status-negative)" }}>
            A message written here can use only {CUSTOM_PLACEHOLDERS.map((name) => `{${name}}`).join(" and ")}, not{" "}
            {unknown.map((name) => `{${name}}`).join(", ")}.
          </span>
        )}

        <div style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--surface-inset)", display: "flex", flexDirection: "column", gap: 6 }}>
          <span style={FIELD_LABEL}>Preview{firstPicked ? ` · ${firstPicked.name}` : ""}</span>
          <span style={{ fontSize: "12.5px", lineHeight: "19px", overflowWrap: "anywhere" }}>{preview || "—"}</span>
          <span style={{ fontSize: "11px", color: size.segments > 1 ? "var(--status-warning)" : "var(--text-muted)" }}>
            {size.characters} characters · {size.segments} {size.segments === 1 ? "text" : "texts"} per person
            {size.unicode ? " · contains a special character, which shortens each text to 70" : ""}
          </span>
        </div>

        {count > MAX_CUSTOM_RECIPIENTS && (
          <span role="alert" style={{ fontSize: "11.5px", color: "var(--status-negative)" }}>
            One message can go to at most {MAX_CUSTOM_RECIPIENTS} people. Send it in parts.
          </span>
        )}

        <Button variant="primary" icon="send" disabled={blocked} onClick={send}>
          {count === 0 ? "Pick who to send to" : `Send to ${count} ${count === 1 ? "person" : "people"}`}
        </Button>
        <span style={{ fontSize: "11px", lineHeight: "16px", color: "var(--text-muted)", textWrap: "pretty" }}>
          {providerName
            ? `Sent at once through ${providerName}, whether or not automatic reminders are on. Customers who opted out are never texted.`
            : "No SMS provider is connected, so the message is written and shown as Not sent yet."}
        </span>
      </div>
    </div>
  );
}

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
const FIELD: CSSProperties = { display: "flex", flexDirection: "column", gap: 5 };
const FIELD_LABEL: CSSProperties = { fontSize: "11px", fontWeight: 600, color: "var(--text-muted)" };
const INPUT: CSSProperties = {
  font: "inherit",
  fontSize: "12.5px",
  color: "var(--text-primary)",
  background: "var(--surface-card)",
  border: "1px solid var(--border-default)",
  borderRadius: "var(--radius-md)",
  padding: "8px 11px",
  outline: "none",
};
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
