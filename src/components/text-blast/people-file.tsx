"use client";

import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import { DropOverlay, useFileDrop } from "@/components/forms/file-drop";
import { CELL, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { FilterChip } from "@/components/text-blast/filter-chip";
import { Badge, Button, Icon } from "@/components/ui";
import type { BadgeTone } from "@/components/ui";
import { FILE_ACCEPT, MAX_FILE_ROWS, reviewPeople, showMobile, type RecipientFile, type ReviewedPerson, type RowState } from "@/lib/recipient-file";

/** A file as the person has it now: what was read, what they corrected, and who they left out. */
export interface PickedFile {
  file: File;
  read: RecipientFile;
  /** Numbers corrected on screen, by row. */
  fixes: Record<number, string>;
  /** Rows unticked. */
  without: ReadonlySet<number>;
}

const STATE: Record<RowState, { chip: string; badge: string; tone: BadgeTone; icon: string }> = {
  ok: { chip: "Will get it", badge: "Will get it", tone: "positive", icon: "check" },
  invalid: { chip: "Wrong number", badge: "Wrong number", tone: "negative", icon: "circle-alert" },
  missing: { chip: "No number", badge: "No number", tone: "negative", icon: "circle-alert" },
  duplicate: { chip: "Repeated", badge: "Repeated", tone: "neutral", icon: "copy" },
  "opted-out": { chip: "Opted out", badge: "Opted out", tone: "neutral", icon: "minus" },
};
const STATES = Object.keys(STATE) as RowState[];
const ROWS_SHOWN = 150;

export const reviewPicked = (picked: PickedFile | null): ReviewedPerson[] =>
  picked ? reviewPeople(picked.read.people, picked.read.optedOut, picked.fixes) : [];

/**
 * Fills the recipients from a list: choose or drop a file, and every row of it
 * is shown with what will happen to it. Nothing is sent from here. A wrong
 * number can be typed right in its row, and anyone can be unticked.
 */
export function PeopleFile({ picked, rows, onChange }: { picked: PickedFile | null; rows: ReviewedPerson[]; onChange: (next: PickedFile | null) => void }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [view, setView] = useState<RowState | "all">("all");
  const [all, setAll] = useState(false);

  const read = async (file: File, how: { sheet?: number; numberColumn?: number; nameColumn?: number } = {}) => {
    setReading(true);
    try {
      const form = new FormData();
      form.set("file", file);
      for (const [key, value] of Object.entries(how)) if (value !== undefined) form.set(key, String(value));
      const response = await fetch("/api/text-blast/import", { method: "POST", body: form });
      const answer = (await response.json()) as RecipientFile | { error: string };
      if ("error" in answer) {
        toast({ tone: "error", title: "File not used", description: answer.error, key: "text-blast-file", durationMs: 9_000 });
        return;
      }
      onChange({ file, read: answer, fixes: {}, without: new Set() });
      setView("all");
      setAll(false);
    } catch {
      toast({ tone: "error", title: "File not used", description: "It could not be read. If it is open in Excel, save it, then choose it again.", key: "text-blast-file" });
    } finally {
      setReading(false);
    }
  };

  const { over, dropProps } = useFileDrop({
    accept: FILE_ACCEPT,
    disabled: reading,
    disabledReason: "Still reading the last file.",
    onFiles: ([file]) => void read(file),
  });
  const picker = (
    <input
      ref={input}
      type="file"
      accept={FILE_ACCEPT}
      hidden
      onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void read(file);
      }}
    />
  );

  if (!picked) {
    return (
      <div
        {...dropProps}
        className="relative flex flex-col items-center gap-2.5 text-center"
        style={{ padding: "26px 16px", border: "1px dashed var(--border-strong)", borderRadius: "var(--radius-md)" }}
      >
        {picker}
        <Icon name="upload" size={22} color="var(--accent-primary)" />
        <span style={{ fontSize: "13px", fontWeight: 600 }}>Drop your list here and the numbers fill in by themselves</span>
        <Button variant="secondary" icon="file-text" busy={reading} onClick={() => input.current?.click()}>
          {reading ? "Reading…" : "Choose a file"}
        </Button>
        <span style={{ ...SMALL, maxWidth: 420, textWrap: "pretty" }}>
          Excel (.xlsx), Word (.docx), .csv or .txt, with a name and a mobile number on each row. You check the list before anything is sent.
        </span>
        {over && <DropOverlay label="Drop to read the list" />}
      </div>
    );
  }

  const { read: list } = picked;
  const count = (state: RowState) => rows.filter((row) => row.state === state).length;
  const inView = rows.filter((row) => view === "all" || row.state === view);
  const shown = all ? inView : inView.slice(0, ROWS_SHOWN);
  const toggle = (row: number) => {
    const without = new Set(picked.without);
    if (!without.delete(row)) without.add(row);
    onChange({ ...picked, without });
  };
  const again = (how: { sheet?: number; numberColumn?: number; nameColumn?: number }) => void read(picked.file, { sheet: list.sheet, ...how });

  return (
    <div {...dropProps} className="relative flex flex-col gap-2.5" aria-busy={reading}>
      {picker}
      <div className="flex flex-wrap items-center gap-2">
        <Icon name="file-text" size={16} color="var(--accent-primary)" />
        <strong style={{ fontSize: "12.5px", overflowWrap: "anywhere" }}>{list.fileName}</strong>
        <span className="ml-auto flex gap-1.5">
          <Button size="sm" variant="secondary" busy={reading} onClick={() => input.current?.click()}>
            Use another file
          </Button>
          <Button size="sm" variant="outline" icon="x" disabled={reading} onClick={() => onChange(null)}>
            Remove
          </Button>
        </span>
      </div>

      <div className="flex flex-wrap gap-2.5" style={{ padding: "10px 12px", borderRadius: "var(--radius-md)", background: "var(--surface-inset)" }}>
        {list.sheets.length > 1 && (
          <Pick label="Sheet" value={list.sheet} disabled={reading} options={list.sheets.map((label, value) => ({ label, value }))} onPick={(sheet) => void read(picked.file, { sheet })} />
        )}
        <Pick
          label="Names from"
          value={list.nameColumn ?? -1}
          disabled={reading}
          options={[{ label: "No names", value: -1 }, ...list.columns.map((label, value) => ({ label, value })).filter((column) => column.value !== list.numberColumn)]}
          onPick={(nameColumn) => again({ numberColumn: list.numberColumn, nameColumn })}
        />
        <Pick
          label="Numbers from"
          value={list.numberColumn}
          disabled={reading}
          options={list.columns.map((label, value) => ({ label, value }))}
          onPick={(numberColumn) => again({ numberColumn })}
        />
      </div>
      {(list.hiddenRows > 0 || list.notRead > 0) && (
        <span role="status" style={{ ...SMALL, color: "var(--status-warning)" }}>
          {list.hiddenRows > 0 && `${list.hiddenRows} hidden ${list.hiddenRows === 1 ? "row was" : "rows were"} left out. Unhide them in Excel if they should be texted. `}
          {list.notRead > 0 && `Only the first ${MAX_FILE_ROWS.toLocaleString("en-US")} rows were read; ${list.notRead.toLocaleString("en-US")} more are in the file.`}
        </span>
      )}

      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Rows of the file">
        <FilterChip label="All rows" count={rows.length} active={view === "all"} onClick={() => setView("all")} />
        {STATES.filter((state) => count(state) > 0).map((state) => (
          <FilterChip key={state} icon={STATE[state].icon} label={STATE[state].chip} count={count(state)} active={view === state} onClick={() => setView(state)} />
        ))}
      </div>

      <div style={{ border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", maxHeight: 340, overflowY: "auto" }}>
        {shown.map((person) => {
          const going = person.state === "ok" && !picked.without.has(person.row);
          const fixable = person.state === "invalid" || person.state === "missing" || person.row in picked.fixes;
          const badge = STATE[person.state];
          return (
            <div key={person.row} className="flex items-start gap-2.5" style={{ padding: "7px 10px", borderBottom: "1px solid var(--border-subtle)", opacity: person.state === "ok" && !going ? 0.55 : 1 }}>
              <input
                type="checkbox"
                aria-label={`Text ${person.name || `row ${person.row}`}`}
                checked={going}
                disabled={person.state !== "ok"}
                onChange={() => toggle(person.row)}
                style={{ marginTop: 3 }}
              />
              <span style={{ ...SMALL, width: 32, flex: "0 0 auto", paddingTop: 1, fontVariantNumeric: "tabular-nums" }} title="Row in the file">
                {person.row}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span style={{ fontSize: "12.5px", fontWeight: 500, overflowWrap: "anywhere" }}>{person.name || "No name"}</span>
                {fixable ? (
                  <input
                    aria-label={`Mobile number for ${person.name || `row ${person.row}`}`}
                    inputMode="tel"
                    value={picked.fixes[person.row] ?? person.raw}
                    placeholder="0917 123 4567"
                    onChange={(event) => onChange({ ...picked, fixes: { ...picked.fixes, [person.row]: event.target.value } })}
                    style={{ ...CELL, width: 160, marginTop: 3, padding: "4px 8px" }}
                  />
                ) : (
                  <span style={{ ...SMALL, fontVariantNumeric: "tabular-nums" }}>{person.to ? showMobile(person.to) : person.raw}</span>
                )}
              </span>
              <span className="flex flex-col items-end gap-0.5" style={{ maxWidth: "48%" }}>
                <Badge tone={person.state === "ok" && !going ? "neutral" : badge.tone} icon={person.state === "ok" && !going ? "minus" : badge.icon}>
                  {person.state === "ok" && !going ? "Left out" : badge.badge}
                </Badge>
                {person.note && <span style={{ ...SMALL, textAlign: "right", textWrap: "pretty" }}>{person.note}</span>}
              </span>
            </div>
          );
        })}
        {inView.length === 0 && <div style={{ ...SMALL, padding: "18px 10px", textAlign: "center" }}>No rows here.</div>}
        {inView.length > shown.length && (
          <div style={{ padding: 8, textAlign: "center" }}>
            <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
              Show all {inView.length.toLocaleString("en-US")} rows
            </Button>
          </div>
        )}
      </div>
      {over && <DropOverlay label="Drop to use this list instead" />}
    </div>
  );
}

function Pick({
  label,
  value,
  options,
  disabled,
  onPick,
}: {
  label: string;
  value: number;
  options: { label: string; value: number }[];
  disabled: boolean;
  onPick: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-2" style={{ fontSize: "11.5px", color: "var(--text-secondary)" }}>
      {label}
      <select value={value} disabled={disabled} onChange={(event) => onPick(Number(event.target.value))} style={{ ...SELECT, width: "auto", maxWidth: 200, fontSize: "12px", padding: "4px 28px 4px 9px" }}>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const SMALL: CSSProperties = { fontSize: "11px", lineHeight: "16px", color: "var(--text-muted)" };
