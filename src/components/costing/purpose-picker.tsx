"use client";

import { useId, useMemo, useState } from "react";
import { CELL, SELECT } from "@/components/forms/form-kit";
import { LinkedNote, MatchList, matchKeys } from "@/components/forms/match-list";
import { FOR_STOCK, USE_LABEL, matchJobLine, searchJobs } from "@/lib/costing";
import type { JobChoice, PurchasePurpose, PurchaseUse } from "@/types";

/** The most job orders the box lists at once. */
const MAX_JOB_MATCHES = 7;

/** "DR 6842 · SUMIFRU · HILUX / LAA-1007" */
export function jobLabel(job: JobChoice): string {
  return [
    job.drNos.length ? `DR ${job.drNos.join(", ")}` : job.ref,
    job.customer || "No name",
    [job.makeModel, job.plate].filter(Boolean).join(" / "),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** What a part is for, among the uses the screen offers. */
export function UseSelect({
  value,
  uses,
  onChange,
  disabled,
}: {
  value: PurchasePurpose;
  uses: PurchaseUse[];
  onChange: (value: PurchasePurpose) => void;
  disabled?: boolean;
}) {
  // One already saved as something else still shows as what it is.
  const offered = uses.includes(value.use) ? uses : [value.use, ...uses];
  return (
    <select
      aria-label="What it is for"
      style={{ ...SELECT, ...CELL, paddingRight: 28, backgroundColor: "var(--surface-card)" }}
      value={value.use}
      disabled={disabled}
      onChange={(event) => {
        const use = offered.find((entry) => entry === event.target.value);
        if (use) onChange({ ...FOR_STOCK, use });
      }}
    >
      {offered.map((use) => (
        <option key={use} value={use}>
          {USE_LABEL[use]}
        </option>
      ))}
    </select>
  );
}

/** Another job for a part already entered: found by DR No., plate, customer or job number, then its line. */
export function JobPicker({
  value,
  onChange,
  jobs,
  description,
  disabled,
}: {
  value: PurchasePurpose;
  onChange: (value: PurchasePurpose) => void;
  jobs: JobChoice[];
  /** The part's wording, to find its line on the DR. */
  description: string;
  disabled?: boolean;
}) {
  const listId = useId();
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = useMemo(() => (open ? searchJobs(jobs, text).slice(0, MAX_JOB_MATCHES) : []), [open, jobs, text]);
  const job = value.jobOrderRef ? (jobs.find((entry) => entry.ref === value.jobOrderRef) ?? null) : null;

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (index: number) => {
    const picked = matches[index];
    onChange({ ...value, jobOrderRef: picked.ref, jobLineId: matchJobLine(picked.lines, description) });
    setText("");
    close();
  };
  const keys = matchKeys({ count: matches.length, active, setActive, onPick: pick, onClose: close });

  if (value.jobOrderRef) {
    return (
      <div className="flex flex-col gap-2">
        <LinkedNote
          onUnlink={() => {
            if (!disabled) onChange({ ...value, jobOrderRef: null, jobLineId: null });
          }}
        >
          <span style={{ color: "var(--text-primary)" }}>{job ? jobLabel(job) : value.jobOrderRef}</span>
        </LinkedNote>
        {job && (
          <select
            aria-label="Charged on the DR as"
            style={{ ...SELECT, backgroundColor: "var(--surface-card)" }}
            value={value.jobLineId ?? ""}
            disabled={disabled}
            onChange={(event) => onChange({ ...value, jobLineId: event.target.value || null })}
          >
            <option value="">Not on the DR</option>
            {job.lines.map((line) => (
              <option key={line.id} value={line.id}>
                {line.description} × {line.qty}
                {line.section === "labor" ? " (labor)" : ""}
              </option>
            ))}
          </select>
        )}
      </div>
    );
  }

  return (
    <span className="relative">
      <input
        style={CELL}
        value={text}
        disabled={disabled}
        autoComplete="off"
        placeholder={jobs.length ? "Find the job: DR No., plate or customer" : "No job orders yet"}
        aria-label="Job it was bought for"
        role="combobox"
        aria-expanded={matches.length > 0}
        aria-controls={listId}
        onChange={(event) => {
          setText(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={close}
        onKeyDown={keys}
      />
      <MatchList
        id={listId}
        label="Job orders"
        options={matches.map((entry) => ({ key: entry.ref, icon: "wrench", title: jobLabel(entry), tag: entry.ref }))}
        active={active}
        onHover={setActive}
        onPick={pick}
      />
    </span>
  );
}
