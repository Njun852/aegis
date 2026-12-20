"use client";

import { useState } from "react";
import { Modal } from "@/components/forms/form-kit";
import { StockPicker } from "@/components/inventory/stock-picker";
import { Button } from "@/components/ui";
import { pickedUnits, startingPicks } from "@/lib/inventory-batches";
import { stockTakeRefusal } from "@/lib/job-orders";
import type { JobOrderLineView, StockChoice, StockPick } from "@/types";

/** Chooses which stock each waiting part of a job order is taken from. Starts on what was chosen when it was quoted. */
export function TakeStockModal({
  lines,
  choices,
  pending,
  onTake,
  onClose,
}: {
  /** The parts waiting for stock. */
  lines: JobOrderLineView[];
  /** The batches on hand, by SKU. */
  choices: Record<string, StockChoice[]>;
  pending: boolean;
  onTake: (picks: Record<string, StockPick[]>) => void;
  onClose: () => void;
}) {
  const choicesOf = (line: JobOrderLineView) => (line.sku && choices[line.sku]) || [];
  const [picks, setPicks] = useState<Record<string, StockPick[]>>(() =>
    Object.fromEntries(lines.map((line) => [line.id, startingPicks(choicesOf(line), line.qty, line.batchRef)])),
  );
  const picksOf = (line: JobOrderLineView) => picks[line.id] ?? [];
  const ready = Object.fromEntries(
    lines.filter((line) => !stockTakeRefusal(line) && pickedUnits(picksOf(line)) === line.qty).map((line) => [line.id, picksOf(line)]),
  );
  const count = Object.keys(ready).length;

  return (
    <Modal
      title="Choose the stock to use"
      icon="package"
      width={560}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
          <Button icon="package" disabled={pending || count === 0} onClick={() => onTake(ready)}>
            {count > 1 ? `Take ${count} parts from stock` : "Take from stock"}
          </Button>
        </>
      }
    >
      {lines.map((line) => {
        const refusal = stockTakeRefusal(line);
        // Two lines of the same part share its stock, so what one takes the other cannot.
        const others = lines.filter((other) => other.id !== line.id).flatMap(picksOf);
        const offered = choicesOf(line).map((choice) => ({
          ...choice,
          left: choice.left - pickedUnits(others.filter((pick) => pick.batchRef === choice.batchRef)),
        }));
        const short = line.qty - pickedUnits(picksOf(line));
        return (
          <div key={line.id} className="flex flex-col gap-2">
            <div className="flex items-baseline justify-between gap-3" style={{ fontSize: "13px" }}>
              <span style={{ fontWeight: 700, overflowWrap: "anywhere" }}>{line.description}</span>
              <span style={{ fontSize: "12px", color: "var(--text-secondary)", whiteSpace: "nowrap" }}>
                needs {line.qty} {line.unit}
              </span>
            </div>
            {refusal || offered.length === 0 ? (
              <span style={{ fontSize: "12px", color: "var(--text-muted)", textWrap: "pretty" }}>
                {refusal ?? "None on hand. Take it once the stock is in."}
              </span>
            ) : (
              <>
                <StockPicker
                  label={line.description}
                  choices={offered}
                  picks={picksOf(line)}
                  quantity={line.qty}
                  unit={line.unit}
                  onChange={(next) => setPicks({ ...picks, [line.id]: next })}
                />
                {short > 0 && short < line.qty && (
                  <span role="status" style={{ fontSize: "11.5px", color: "var(--status-warning)" }}>
                    {short} more needed. Tick another delivery, or wait for more stock.
                  </span>
                )}
              </>
            )}
          </div>
        );
      })}
    </Modal>
  );
}
