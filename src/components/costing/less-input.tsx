"use client";

import { useState } from "react";
import { NUMBER_CELL } from "@/components/forms/form-kit";

/**
 * A discount off each unit, as a fixed amount or a percentage. The value is
 * the text `readDiscount` reads ("22.32", "5%"); the button switches which,
 * and typing a % does too.
 */
export function LessInput({
  value,
  onChange,
  label,
  invalid,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  /** For screen readers: what the discount is on. */
  label: string;
  invalid?: boolean;
  disabled?: boolean;
}) {
  // Remembered while the box is empty, so switching first and typing after works.
  const [chosen, setChosen] = useState<"amount" | "percent">(value.includes("%") ? "percent" : "amount");
  const kind = value.trim() === "" ? chosen : value.includes("%") ? "percent" : "amount";
  const number = value.replace(/%/g, "").trim();
  const emit = (text: string, next: "amount" | "percent") => onChange(text && next === "percent" ? `${text}%` : text);

  return (
    <span
      className="flex min-w-0 items-stretch"
      style={{
        border: `1px solid ${invalid ? "var(--status-negative)" : "var(--border-default)"}`,
        borderRadius: "var(--radius-sm)",
        background: "var(--surface-card)",
        overflow: "hidden",
      }}
    >
      <input
        aria-label={`Less on ${label}, ${kind === "percent" ? "percentage" : "pesos off each"}`}
        style={{ ...NUMBER_CELL, flex: 1, width: "100%", border: "none", borderRadius: 0, background: "transparent" }}
        inputMode="decimal"
        value={number}
        maxLength={11}
        placeholder="Less"
        disabled={disabled}
        onChange={(event) => {
          const typed = event.target.value;
          const next = typed.includes("%") ? "percent" : kind;
          setChosen(next);
          emit(typed.replace(/%/g, "").trim(), next);
        }}
      />
      <button
        type="button"
        disabled={disabled}
        title={kind === "percent" ? "Percentage. Click for a fixed amount" : "Fixed amount off each. Click for a percentage"}
        aria-label={kind === "percent" ? "Percentage; switch to a fixed amount" : "Fixed amount; switch to a percentage"}
        // Keeps the focus in the box, so switching does not count as leaving it.
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const next = kind === "percent" ? "amount" : "percent";
          setChosen(next);
          emit(number, next);
        }}
        style={{
          flex: "0 0 26px",
          border: "none",
          borderLeft: "1px solid var(--border-default)",
          background: "var(--accent-soft)",
          color: "var(--text-accent)",
          fontFamily: "var(--font-body)",
          fontSize: "12px",
          fontWeight: 700,
          padding: 0,
          cursor: disabled ? "default" : "pointer",
        }}
      >
        {kind === "percent" ? "%" : "₱"}
      </button>
    </span>
  );
}
