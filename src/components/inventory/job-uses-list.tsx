"use client";

import { useMemo, useRef, useState } from "react";
import { InventoryForm } from "@/components/costing/inventory-form";
import { Chip } from "@/components/costing/records-panel";
import { INPUT, Modal } from "@/components/forms/form-kit";
import { Button } from "@/components/ui";
import { quickRanges } from "@/lib/account-periods";
import { jobUseRow, jobUsesShown, rangeHeading, rangeProblem } from "@/lib/costing-sheets";
import { formatPeso } from "@/lib/quotations";
import type { DateKey, JobPartUse } from "@/types";

/**
 * Inventory's "Used on jobs": every part taken from stock for a job order over
 * the days chosen, on the shop's paper Inventory form, which it prints. A part
 * opens its job order. What they cost stays under the form, never on it.
 */
export function JobUsesPanel({ uses, today, search }: { uses: JobPartUse[]; /** The Manila day. */ today: DateKey; search: string }) {
  const ranges = quickRanges(today);
  const [days, setDays] = useState<{ from: string; to: string }>(() => ranges.find((range) => range.label === "This month") ?? { from: today, to: today });
  const [printing, setPrinting] = useState(false);
  const problem = rangeProblem(days.from, days.to);
  const { shown, returned } = useMemo(
    () => (problem ? { shown: [], returned: 0 } : jobUsesShown(uses, { from: days.from, to: days.to, search })),
    [uses, days, search, problem],
  );
  const jobOf = new Map(shown.map((use) => [use.moveRef, use.jobOrderRef]));
  const params = new URLSearchParams({ from: days.from, to: days.to });
  if (search.trim()) params.set("q", search.trim());

  return (
    <>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2.5">
        <label className="flex flex-col gap-1" style={LABEL}>
          From
          <input style={DAY} type="date" value={days.from} max={days.to || today} onChange={(event) => setDays({ ...days, from: event.target.value })} />
        </label>
        <label className="flex flex-col gap-1" style={LABEL}>
          To
          <input style={DAY} type="date" value={days.to} min={days.from} max={today} onChange={(event) => setDays({ ...days, to: event.target.value })} />
        </label>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Quick ranges">
          {ranges.map((range) => (
            <Chip
              key={range.label}
              label={range.label}
              active={range.from === days.from && range.to === days.to}
              onClick={() => setDays({ from: range.from, to: range.to })}
            />
          ))}
        </div>
        <span className="ml-auto flex items-center gap-2.5">
          <span role="status" style={{ fontSize: "11.5px", color: problem ? "var(--status-negative)" : "var(--text-muted)" }}>
            {problem ?? `${shown.length} ${shown.length === 1 ? "part" : "parts"} used`}
          </span>
          <Button size="sm" icon="file-text" disabled={problem !== null} onClick={() => setPrinting(true)}>
            Print
          </Button>
        </span>
      </div>

      <InventoryForm
        rows={shown.map(jobUseRow)}
        range={problem ? "" : rangeHeading(days.from, days.to)}
        empty={
          uses.length === 0
            ? "No parts have been taken for a job order yet. They are taken when a job order is made or recorded."
            : "No parts used on jobs match these days and search."
        }
        hrefOf={(row) => `/quotations/jobs/${encodeURIComponent(jobOf.get(row.ref) ?? row.documentRef)}`}
      />

      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1" style={{ padding: "2px 10px", fontSize: "11.5px", color: "var(--text-muted)" }}>
        <span style={{ textWrap: "pretty" }}>
          In-charge is the technician on the job order; blank ones are left to sign.
          {returned > 0 && ` ${returned} put back in stock ${returned === 1 ? "is" : "are"} not listed.`}
        </span>
        {shown.length > 0 && (
          <span style={{ fontSize: "12.5px" }} title="Not printed">
            Cost of parts used{" "}
            <b style={{ color: "var(--text-primary)", fontVariantNumeric: "tabular-nums" }}>
              {formatPeso(shown.reduce((sum, use) => sum + use.costCents, 0))}
            </b>
          </span>
        )}
      </div>

      {printing && <PrintModal url={`/api/inventory/used?${params}`} onClose={() => setPrinting(false)} />}
    </>
  );
}

/** The form as it will print, seen before it goes to the printer. */
function PrintModal({ url, onClose }: { url: string; onClose: () => void }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [ready, setReady] = useState(false);
  const print = () => {
    try {
      const view = frame.current?.contentWindow;
      view?.focus();
      view?.print();
    } catch {
      // A browser that cannot print a framed PDF opens it in a tab to print from there.
      window.open(url, "_blank", "noopener");
    }
  };
  const download = () => {
    // The response is an attachment, so the page stays where it is.
    window.open(`${url}&download=1`, "_self");
  };
  return (
    <Modal
      title="Print used on jobs"
      icon="file-text"
      width={880}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button variant="secondary" icon="arrow-down" onClick={download}>
            Download PDF
          </Button>
          <Button icon="file-text" disabled={!ready} onClick={print}>
            Print
          </Button>
        </>
      }
    >
      <iframe
        ref={frame}
        src={url}
        title="Used on jobs, as it prints"
        onLoad={() => setReady(true)}
        style={{ width: "100%", height: "65vh", border: "1px solid var(--border-default)", borderRadius: "var(--radius-md)", background: "#fff" }}
      />
    </Modal>
  );
}

const LABEL = { fontSize: "11px", color: "var(--text-muted)" } as const;
const DAY = { ...INPUT, width: 145, padding: "5px 9px" };
