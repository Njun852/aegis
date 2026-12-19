"use client";

import { useSyncExternalStore, type ComponentProps, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "@/components/ui";

/**
 * Records on file that match what is being typed, hung under the field, as on
 * the New Booking form. Picking one is a mousedown, so it lands before the
 * field's blur closes the list.
 */
export interface MatchOption {
  key: string;
  icon: string;
  title: string;
  detail?: string;
  tag?: string;
}

export function MatchList({
  id,
  label,
  options,
  active,
  onHover,
  onPick,
  above = false,
}: {
  id: string;
  label: string;
  options: MatchOption[];
  active: number;
  onHover: (index: number) => void;
  onPick: (index: number) => void;
  /** Hung over the field rather than under it. */
  above?: boolean;
}) {
  if (options.length === 0) return null;
  return (
    <div
      id={id}
      role="listbox"
      aria-label={label}
      style={{
        position: "absolute",
        [above ? "bottom" : "top"]: "calc(100% + 4px)",
        left: 0,
        right: 0,
        zIndex: 5,
        padding: 4,
        background: "var(--surface-card)",
        border: "1px solid var(--border-default)",
        borderRadius: "var(--radius-md)",
        boxShadow: "var(--shadow-popover)",
      }}
    >
      {options.map((option, index) => (
        <div
          key={option.key}
          role="option"
          aria-selected={index === active}
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(index);
          }}
          onMouseEnter={() => onHover(index)}
          className="flex items-center gap-2.5"
          style={{
            padding: "7px 9px",
            borderRadius: "var(--radius-sm)",
            cursor: "pointer",
            background: index === active ? "var(--surface-hover)" : "transparent",
          }}
        >
          <span style={{ color: "var(--text-muted)", flex: "0 0 auto" }}>
            <Icon name={option.icon} size={14} />
          </span>
          <span
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: "12.5px",
              fontWeight: 600,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {option.title}
            {option.detail && <span style={{ fontWeight: 400, color: "var(--text-muted)" }}> · {option.detail}</span>}
          </span>
          {option.tag && (
            <span style={{ flex: "0 0 auto", fontFamily: "var(--font-mono)", fontSize: "10.5px", color: "var(--text-muted)" }}>
              {option.tag}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** Its least width, so a narrow column still shows whole names. */
const FLOATING_WIDTH = 340;
/** A match's height, near enough to tell whether the list fits under the field. */
const OPTION_HEIGHT = 34;

const onMove = (changed: () => void) => {
  // Capture, so a scroll inside a panel is heard too.
  window.addEventListener("scroll", changed, true);
  window.addEventListener("resize", changed);
  return () => {
    window.removeEventListener("scroll", changed, true);
    window.removeEventListener("resize", changed);
  };
};

/**
 * The same list for a field inside a table that scrolls sideways, which would
 * cut it off: drawn over the page, following its field.
 */
export function FloatingMatchList({ anchor, ...list }: { anchor: HTMLElement | null } & Omit<ComponentProps<typeof MatchList>, "above">) {
  const place = useSyncExternalStore(
    onMove,
    () => {
      if (!anchor) return "";
      const { left, top, bottom, width } = anchor.getBoundingClientRect();
      return [left, top, bottom, width].map(Math.round).join();
    },
    () => "",
  );
  if (!place || list.options.length === 0) return null;
  const [left, top, bottom, width] = place.split(",").map(Number);
  const room = list.options.length * OPTION_HEIGHT + 16;
  const above = bottom + room > window.innerHeight && top > room;
  const wide = Math.min(Math.max(width, FLOATING_WIDTH), window.innerWidth - 16);
  return createPortal(
    <div style={{ position: "fixed", left: Math.max(8, Math.min(left, window.innerWidth - wide - 8)), top, width: wide, height: bottom - top, zIndex: 60, pointerEvents: "none" }}>
      <div style={{ pointerEvents: "auto" }}>
        <MatchList {...list} above={above} />
      </div>
    </div>,
    document.body,
  );
}

/**
 * Arrow keys move through the matches, Enter picks, Escape closes. Returns a
 * key handler for the field; Enter is only taken while a match is highlighted,
 * so it never swallows a normal keystroke.
 */
export function matchKeys(options: {
  count: number;
  active: number;
  setActive: (index: number) => void;
  onPick: (index: number) => void;
  onClose: () => void;
}) {
  return (event: KeyboardEvent<HTMLInputElement>) => {
    if (options.count === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      options.setActive((options.active + 1) % options.count);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      options.setActive(options.active <= 0 ? options.count - 1 : options.active - 1);
    } else if (event.key === "Enter" && options.active >= 0) {
      event.preventDefault();
      options.onPick(options.active);
    } else if (event.key === "Escape") {
      options.onClose();
    }
  };
}

/** The "Linked to … · Unlink" line under a group of fields filled from a record. */
export function LinkedNote({ children, onUnlink }: { children: ReactNode; onUnlink: () => void }) {
  return (
    <span className="flex flex-wrap items-center gap-1.5" style={{ fontSize: "11.5px", color: "var(--text-muted)" }}>
      <Icon name="check" size={12} />
      {children}
      <button
        type="button"
        onClick={onUnlink}
        style={{
          border: "none",
          background: "none",
          padding: 0,
          cursor: "pointer",
          fontFamily: "var(--font-body)",
          fontSize: "11.5px",
          color: "var(--text-accent)",
        }}
      >
        Unlink
      </button>
    </span>
  );
}
