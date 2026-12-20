"use client";

import { togglePick } from "@/lib/inventory-batches";
import { formatPeso } from "@/lib/quotations";
import type { StockChoice, StockPick } from "@/types";

/**
 * The deliveries a part is in stock from, to tick the one to use. One with
 * fewer units than needed gives what it has, and the rest comes from another.
 */
export function StockPicker({
  label,
  choices,
  picks,
  quantity,
  unit,
  onChange,
}: {
  /** The part, for a screen reader. */
  label: string;
  choices: StockChoice[];
  picks: StockPick[];
  quantity: number;
  unit: string;
  onChange: (picks: StockPick[]) => void;
}) {
  return (
    <div role="group" aria-label={`Stock to use for ${label}`} className="flex flex-col gap-1.5">
      {choices.map((choice) => {
        const pick = picks.find((entry) => entry.batchRef === choice.batchRef);
        const none = choice.left <= 0 && !pick;
        return (
          <label
            key={choice.batchRef}
            className="flex items-center gap-2.5"
            style={{
              padding: "8px 10px",
              border: `1px solid ${pick ? "var(--blue-200)" : "var(--border-default)"}`,
              background: pick ? "var(--accent-soft)" : "var(--surface-card)",
              borderRadius: "var(--radius-md)",
              cursor: none ? "default" : "pointer",
              opacity: none ? 0.55 : 1,
            }}
          >
            <input
              type="checkbox"
              checked={Boolean(pick)}
              disabled={none}
              onChange={() => onChange(togglePick(picks, choice, quantity))}
              style={{ width: 16, height: 16, flex: "0 0 auto", margin: 0, accentColor: "var(--accent-primary)" }}
            />
            <span className="flex min-w-0 flex-1 flex-col" style={{ lineHeight: 1.35 }}>
              <span style={{ fontSize: "12.5px", fontWeight: 600, overflowWrap: "anywhere" }}>{choice.label}</span>
              <span style={{ fontSize: "11px", color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
                {choice.left} {unit} left
                {pick && pick.quantity > 0 && pick.quantity < quantity ? ` · uses ${pick.quantity}` : ""}
              </span>
            </span>
            <span style={{ fontSize: "12.5px", fontWeight: 600, fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
              {formatPeso(choice.unitCostCents)}
            </span>
          </label>
        );
      })}
    </div>
  );
}
