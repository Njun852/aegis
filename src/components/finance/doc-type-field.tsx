"use client";

import { useState, type ReactNode } from "react";
import { Field } from "@/components/forms/form-kit";
import { DOC_TYPE_LABEL, DOC_TYPE_NAME, DOC_TYPES, type ClientDocType } from "@/lib/finance-clients";

/**
 * The one document a client goes by, in an invoice or bill form. A client
 * who already has one keeps it, shown and not changeable here (it is changed
 * on their page); a new client's is picked once, with their first record.
 */
export function useDocType({
  known,
  initial,
  who,
}: {
  /** The client's document, or null for a new client or one never set. */
  known: ClientDocType | null;
  /** A first guess for a new client, such as what a scan read. */
  initial: ClientDocType | null;
  /** "customer" or "supplier", for the hints. */
  who: string;
}): { type: ClientDocType | null; isNew: boolean; choose: (type: ClientDocType) => void; field: ReactNode } {
  const [chosen, setChosen] = useState<ClientDocType | null>(initial);
  const type = known ?? chosen;

  const field = (
    <Field
      label="Document"
      required
      hint={
        known
          ? `This ${who} always gets ${DOC_TYPE_LABEL[known]}. Change it on the ${who}'s page.`
          : `New ${who}: pick the one document they get. Every record after uses the same.`
      }
    >
      <span role="radiogroup" aria-label="Document" className="flex flex-wrap items-center gap-1.5">
        {DOC_TYPES.map((entry) => {
          const on = type === entry;
          return (
            <button
              key={entry}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={Boolean(known) && !on}
              onClick={() => setChosen(entry)}
              title={DOC_TYPE_NAME[entry]}
              style={{
                height: 32,
                padding: "0 12px",
                border: `1px solid ${on ? "var(--accent-primary)" : "var(--border-default)"}`,
                borderRadius: "var(--radius-sm)",
                cursor: known ? "default" : "pointer",
                fontFamily: "var(--font-body)",
                fontSize: "12.5px",
                fontWeight: on ? 700 : 500,
                color: on ? "var(--text-accent)" : "var(--text-secondary)",
                background: on ? "var(--accent-soft)" : "var(--surface-card)",
                opacity: known && !on ? 0.45 : 1,
              }}
            >
              {DOC_TYPE_LABEL[entry]}
              <span style={{ fontWeight: 400, color: "var(--text-muted)", marginLeft: 6, fontSize: "11.5px" }}>{DOC_TYPE_NAME[entry]}</span>
            </button>
          );
        })}
      </span>
    </Field>
  );

  return { type, isNew: !known, choose: (next) => (known ? undefined : setChosen(next)), field };
}
