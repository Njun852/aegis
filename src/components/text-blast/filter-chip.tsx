"use client";

import { Icon } from "@/components/ui";

/** A pill that narrows a list, or picks one of a few ways, with how many are behind it. */
export function FilterChip({
  label,
  count,
  icon,
  active,
  onClick,
}: {
  label: string;
  count?: number;
  icon?: string;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        height: 30,
        padding: "0 12px",
        borderRadius: "var(--radius-pill)",
        border: `1px solid ${active ? "var(--blue-200)" : "var(--border-default)"}`,
        cursor: "pointer",
        fontFamily: "var(--font-body)",
        fontSize: "12px",
        whiteSpace: "nowrap",
        fontWeight: active ? 700 : 500,
        color: active ? "var(--text-accent)" : "var(--text-primary)",
        background: active ? "var(--accent-soft)" : "var(--surface-card)",
      }}
    >
      {icon && <Icon name={icon} size={13} />}
      {label}
      {count !== undefined && (
        <span style={{ color: active ? "inherit" : "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>{count.toLocaleString("en-US")}</span>
      )}
    </button>
  );
}
