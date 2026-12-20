"use client";

import { useId, useState, type CSSProperties } from "react";
import { LessInput } from "@/components/costing/less-input";
import { FloatingMatchList, matchKeys, type MatchOption } from "@/components/forms/match-list";
import { Button, Icon } from "@/components/ui";
import {
  amountInput,
  descriptionKey,
  emptyLine,
  formatAmount,
  lineAmountCents,
  parseAmount,
  parseQty,
  priceFromCost,
} from "@/lib/quotations";
import { CELL, ColumnLabel, NUMBER_CELL, Panel, SELECT } from "@/components/forms/form-kit";
import { discountInput, readNetCost } from "@/lib/purchasing";
import { checkLineCost, costNow, findCostSource, markupOf, supplierOnChoice, type CostCheck } from "@/lib/quote-costing";
import type { QuoteCostSource, QuoteLine, QuoteLineOrigin, QuotePriceItem, QuoteSection } from "@/types";

/** A line as the editor holds it: the numbers kept as typed until the save reads them. */
export interface EditorLine extends QuoteLine {
  qtyText: string;
  priceText: string;
  /** The cost before any discount, and the discount: "5%" or "22.32". */
  costText: string;
  lessText: string;
}

const GRID =
  "grid items-start gap-2 grid-cols-[64px_minmax(180px,1fr)_60px_64px_100px_100px_96px_60px_28px]";

/** The most suggestions listed at once, as the customer box does, and how much is typed before any show. */
const MAX_MATCHES = 6;
const MIN_TYPED = 2;

const ORIGIN_NOTE: Partial<Record<QuoteLineOrigin, { text: string; color: string }>> = {
  "price-list": { text: "Price from the price list", color: "var(--text-muted)" },
  photo: { text: "Read from the photo. Check it", color: "var(--status-info)" },
  suggested: { text: "AI suggestion. Check the work and price", color: "var(--status-warning)" },
};

export interface QuoteLinesProps {
  section: QuoteSection;
  title: string;
  noun: string;
  lines: EditorLine[];
  priceItems: QuotePriceItem[];
  /** What parts cost now. Empty for labor. */
  costSources: QuoteCostSource[];
  markupPercent: number;
  /** A line with no cost says so, as one with no price does. */
  costNeeded: boolean;
  /** Its job order, which has taken the parts already. */
  jobOrderRef: string | null;
  onChange: (lines: EditorLine[]) => void;
}

export function QuoteLines({
  section,
  title,
  noun,
  lines,
  priceItems,
  costSources,
  markupPercent,
  costNeeded,
  jobOrderRef,
  onChange,
}: QuoteLinesProps) {
  const known = priceItems.filter((item) => item.section === section);
  // Parts on record in Inventory or Suppliers but never quoted yet are offered too.
  const knownKeys = new Set(known.map((item) => descriptionKey(item.description)));
  const costed = costSources.filter((source) => !knownKeys.has(descriptionKey(source.label)));

  const icon = section === "parts" ? "package" : "wrench";
  const suggestions: MatchOption[] = [
    ...known.map((item) => ({ key: item.description, icon, title: item.description, detail: `Last price ${formatAmount(item.unitPriceCents)}` })),
    ...costed.map((source) => ({
      key: `cost-${source.label}`,
      icon,
      title: source.label,
      detail: costRange(source),
      tag: source.sku ?? undefined,
    })),
  ];

  const patch = (id: string, change: Partial<EditorLine>) =>
    onChange(lines.map((line) => (line.id === id ? { ...line, ...change } : line)));

  const setDescription = (line: EditorLine, description: string) => {
    const change: Partial<EditorLine> = { description };
    // Choosing a remembered line fills the unit and cost still empty. Anything
    // already typed is the person's and stays, and the unit price is theirs to write.
    const match = known.find((item) => descriptionKey(item.description) === descriptionKey(description));
    if (match) {
      if (line.unit.trim() === "") change.unit = match.unit;
      if (line.costText.trim() === "" && match.costCents !== null) {
        change.costText = amountInput(match.costLess?.listCents ?? match.costCents);
        change.lessText = discountInput(match.costLess);
      }
    }
    // The cost comes from what the part costs now when it is on record: the
    // stock chosen, else the supplier. It replaces a remembered cost, which
    // may be months old, but never one the person typed by hand. With stock
    // from several deliveries it stays empty until one is chosen.
    const source = findCostSource(description, costSources);
    const typedByHand = line.costText.trim() !== "" && !line.costNote;
    if (source && !typedByHand) {
      const kept = line.sku === source.sku ? (line.batchRef ?? null) : null;
      const now = costNow(source, kept);
      change.costText = now ? amountInput(now.costCents) : "";
      // The same cost filled again as the wording is finished keeps its discount.
      if (change.costText !== line.costText) change.lessText = "";
      change.costNote = now?.note ?? "";
      change.sku = source.sku;
      change.batchRef = now ? now.batchRef : kept;
      // Still the same stock, so a supplier corrected by hand stays.
      const same = now !== null && now.batchRef !== null && now.batchRef === kept;
      change.supplier = (same && line.supplier) || (now?.supplierName ?? "");
      if ((change.unit ?? line.unit).trim() === "") change.unit = source.unit;
    } else if (!source && (line.costNote || (line.sku && !typedByHand)) && change.costText === undefined) {
      // The wording no longer names the part the cost was filled from.
      change.costText = "";
      change.lessText = "";
      change.costNote = "";
      change.sku = null;
      change.batchRef = null;
      change.supplier = "";
    }
    patch(line.id, change);
  };

  /** Takes the cost on record, and with `reprice` the price at the markup over it. */
  const takeCurrentCost = (line: EditorLine, { source, batchRef }: CostCheck, reprice: boolean) =>
    patch(line.id, {
      costText: amountInput(source.costCents),
      lessText: "",
      costNote: source.note,
      sku: source.sku,
      batchRef,
      ...(source.supplierName ? { supplier: source.supplierName } : {}),
      ...(reprice
        ? { priceText: amountInput(priceFromCost(source.costCents, markupPercent)), origin: "typed" as const }
        : {}),
    });

  /** Takes the line from the delivery chosen, with its cost and supplier, or from none: then both are the person's to write. */
  const chooseStock = (line: EditorLine, source: QuoteCostSource, batchRef: string | null) => {
    const now = batchRef ? costNow(source, batchRef) : null;
    if (now) {
      patch(line.id, {
        costText: amountInput(now.costCents),
        lessText: "",
        costNote: now.note,
        sku: source.sku,
        batchRef,
        supplier: supplierOnChoice(line, source, now.supplierName),
        ...(line.unit.trim() === "" ? { unit: source.unit } : {}),
      });
    } else {
      patch(line.id, {
        sku: null,
        batchRef: null,
        supplier: supplierOnChoice(line, source, ""),
        ...(line.costNote ? { costText: "", lessText: "", costNote: "" } : {}),
      });
    }
  };

  const add = () => {
    const line = emptyLine(section);
    onChange([...lines, { ...line, qtyText: "1", priceText: "", costText: "", lessText: "" }]);
  };

  const remove = (id: string) => {
    const rest = lines.filter((line) => line.id !== id);
    // Keep one row to type into rather than an empty table.
    onChange(rest.length > 0 ? rest : [{ ...emptyLine(section), qtyText: "1", priceText: "", costText: "", lessText: "" }]);
  };

  const subtotal = lines.reduce((sum, line) => {
    const qty = parseQty(line.qtyText);
    const price = parseAmount(line.priceText);
    return qty !== undefined && typeof price === "number"
      ? sum + lineAmountCents({ qty, unitPriceCents: price })
      : sum;
  }, 0);

  return (
    <Panel
      title={title}
      icon={section === "parts" ? "package" : "wrench"}
      action={
        <span style={{ fontSize: "12.5px", fontWeight: 600, fontVariantNumeric: "tabular-nums" }}>
          {formatAmount(subtotal)}
        </span>
      }
    >
      <div className="overflow-x-auto">
        <div className="flex min-w-[808px] flex-col gap-1.5">
          <div className={GRID} style={{ padding: "0 2px 6px", borderBottom: "1px solid var(--border-subtle)" }}>
            <ColumnLabel>P.O.</ColumnLabel>
            <ColumnLabel>Description</ColumnLabel>
            <ColumnLabel align="right">Qty</ColumnLabel>
            <ColumnLabel>Unit</ColumnLabel>
            <ColumnLabel align="right">Unit price</ColumnLabel>
            <ColumnLabel align="right">Amount</ColumnLabel>
            <ColumnLabel align="right">
              <span title="What it costs the business. Never printed or emailed.">
                Cost <Icon name="eye-off" size={10} style={{ verticalAlign: "-1px" }} />
              </span>
            </ColumnLabel>
            <ColumnLabel align="right">
              <span title="The price over the cost, as a share of the cost. Printed on the internal copy only.">
                Markup <Icon name="eye-off" size={10} style={{ verticalAlign: "-1px" }} />
              </span>
            </ColumnLabel>
            <span />
          </div>

          {lines.map((line) => {
            const qty = parseQty(line.qtyText);
            const price = parseAmount(line.priceText);
            const read = readNetCost(line.costText, line.lessText);
            const cost = read ? read.netCents : undefined;
            const described = line.description.trim() !== "";
            const amount =
              qty !== undefined && typeof price === "number" ? lineAmountCents({ qty, unitPriceCents: price }) : null;
            const note = ORIGIN_NOTE[line.origin];
            const costMissing = costNeeded && described && line.costText.trim() === "";
            const loss =
              typeof price === "number" && typeof cost === "number" && price < cost;
            const markup = typeof price === "number" && typeof cost === "number" ? markupOf(price, cost) : null;
            const onRecord = section === "parts" && described ? findCostSource(line.description, costSources) : null;
            const stock = onRecord && onRecord.batches.length > 0 ? onRecord : null;
            const check =
              described && price !== undefined && cost !== undefined
                ? checkLineCost(
                    { section, description: line.description, unitPriceCents: price, costCents: cost, costLess: read?.less, batchRef: line.batchRef },
                    costSources,
                  )
                : null;

            return (
              <div key={line.id} className={GRID} style={{ padding: "0 2px" }}>
                <input
                  aria-label="P.O."
                  style={CELL}
                  value={line.po}
                  maxLength={30}
                  onChange={(event) => patch(line.id, { po: event.target.value })}
                />
                <span className="flex min-w-0 flex-col gap-1">
                  <DescriptionField
                    label={`${title} description`}
                    placeholder={`Add a ${noun}`}
                    value={line.description}
                    suggestions={suggestions}
                    onChange={(description) => setDescription(line, description)}
                  />
                  {note && described && (
                    <span style={{ fontSize: "10.5px", color: note.color, paddingLeft: 2 }}>{note.text}</span>
                  )}
                  {stock && (
                    <StockSelect
                      line={line}
                      source={stock}
                      qty={qty}
                      jobOrderRef={jobOrderRef}
                      onChoose={(batchRef) => chooseStock(line, stock, batchRef)}
                    />
                  )}
                  {!stock && line.costNote && described && typeof cost === "number" && (
                    <span style={{ fontSize: "10.5px", color: "var(--text-muted)", paddingLeft: 2 }}>
                      Cost: {line.costNote}
                    </span>
                  )}
                  {section === "parts" && described && (
                    <input
                      aria-label="Supplier, internal"
                      title="Who it is bought from. Never printed. Costing takes it from here."
                      style={{ ...CELL, fontSize: "11.5px", padding: "4px 8px", background: "var(--gray-25)", borderStyle: "dashed" }}
                      value={line.supplier ?? ""}
                      maxLength={120}
                      placeholder="Supplier (internal)"
                      onChange={(event) => patch(line.id, { supplier: event.target.value })}
                    />
                  )}
                </span>
                <input
                  aria-label="Quantity"
                  style={invalid(NUMBER_CELL, described && qty === undefined)}
                  inputMode="decimal"
                  value={line.qtyText}
                  onChange={(event) => patch(line.id, { qtyText: event.target.value })}
                />
                <input
                  aria-label="Unit"
                  style={CELL}
                  value={line.unit}
                  maxLength={20}
                  placeholder={section === "parts" ? "pc" : ""}
                  onChange={(event) => patch(line.id, { unit: event.target.value })}
                />
                <input
                  aria-label="Unit price"
                  style={
                    described && price === null
                      ? { ...NUMBER_CELL, border: "1px solid var(--status-warning)", background: "var(--status-warning-soft)" }
                      : invalid(NUMBER_CELL, price === undefined)
                  }
                  inputMode="decimal"
                  placeholder={described ? "Price?" : "0.00"}
                  value={line.priceText}
                  onChange={(event) =>
                    patch(line.id, {
                      priceText: event.target.value,
                      origin: line.origin === "suggested" ? "suggested" : "typed",
                    })
                  }
                />
                <span
                  style={{
                    ...NUMBER_CELL,
                    border: "1px solid transparent",
                    background: "var(--surface-inset)",
                    color: amount === null ? "var(--text-muted)" : "var(--text-primary)",
                  }}
                >
                  {amount === null ? "-" : formatAmount(amount)}
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <input
                    aria-label="Cost, internal"
                    title={loss ? "The price is below the cost." : "What it costs the business. Never printed."}
                    style={{
                      ...(costMissing
                        ? { ...NUMBER_CELL, border: "1px dashed var(--status-warning)", background: "var(--status-warning-soft)" }
                        : {
                            ...invalid({ ...NUMBER_CELL, border: "1px dashed var(--border-default)" }, parseAmount(line.costText) === undefined),
                            background: "var(--gray-25)",
                          }),
                      ...(loss ? { color: "var(--status-negative)" } : {}),
                    }}
                    inputMode="decimal"
                    placeholder={costMissing ? "Cost?" : "—"}
                    value={line.costText}
                    // A cost typed by hand is the person's own; it no longer says where it came from.
                    onChange={(event) => patch(line.id, { costText: event.target.value, costNote: "" })}
                  />
                  {section === "parts" && described && (
                    <LessInput
                      value={line.lessText}
                      label={`the cost of ${line.description}`}
                      invalid={read === undefined && parseAmount(line.costText) !== undefined}
                      disabled={line.costText.trim() === ""}
                      onChange={(lessText) => patch(line.id, { lessText })}
                    />
                  )}
                  {read?.less && (
                    <span style={{ fontSize: "10.5px", color: "var(--text-muted)", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                      Net {formatAmount(read.netCents as number)}
                    </span>
                  )}
                </span>
                <span
                  aria-label="Markup, internal"
                  title={markup === null ? "Needs a price and a cost." : `The business markup is ${markupPercent}%.`}
                  style={{
                    ...NUMBER_CELL,
                    border: "1px solid transparent",
                    background: "var(--gray-25)",
                    color:
                      markup === null
                        ? "var(--text-muted)"
                        : markup < 0
                          ? "var(--status-negative)"
                          : markup < markupPercent
                            ? "var(--status-warning)"
                            : "var(--text-primary)",
                  }}
                >
                  {markup === null ? "—" : `${markup}%`}
                </span>
                <button
                  type="button"
                  aria-label={`Remove ${line.description || noun}`}
                  onClick={() => remove(line.id)}
                  style={{
                    width: 28,
                    height: 31,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    border: "none",
                    background: "transparent",
                    color: "var(--text-muted)",
                    cursor: "pointer",
                    borderRadius: "var(--radius-sm)",
                  }}
                >
                  <Icon name="x" size={14} />
                </button>
                {check && (
                  <CostNotice
                    check={check}
                    markupPercent={markupPercent}
                    priceCents={typeof price === "number" ? price : null}
                    onUseCost={() => takeCurrentCost(line, check, false)}
                    onReprice={() => takeCurrentCost(line, check, true)}
                  />
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div>
        <Button variant="secondary" size="sm" icon="plus" onClick={add}>
          Add {noun}
        </Button>
      </div>
    </Panel>
  );
}

/** "Cost 500.00", or "Cost 500.00 to 540.00" when the deliveries on hand differ. */
function costRange(source: QuoteCostSource): string {
  const costs = source.batches.length ? source.batches.map((batch) => batch.unitCostCents) : [source.costCents];
  const [low, high] = [Math.min(...costs), Math.max(...costs)];
  return low === high ? `Cost ${formatAmount(low)}` : `Cost ${formatAmount(low)} to ${formatAmount(high)}`;
}

const NO_STOCK = "none";

/**
 * Which delivery in stock the part is to come from, under its description.
 * Never chosen for the person when there is more than one. Internal, like the
 * cost it sets.
 */
function StockSelect({
  line,
  source,
  qty,
  jobOrderRef,
  onChoose,
}: {
  line: EditorLine;
  source: QuoteCostSource;
  qty: number | undefined;
  jobOrderRef: string | null;
  /** Null for a part that is not to come from stock. */
  onChoose: (batchRef: string | null) => void;
}) {
  const linked = line.sku === source.sku;
  const only = source.batches.length === 1 ? source.batches[0].batchRef : "";
  const value = !line.sku ? NO_STOCK : linked ? line.batchRef || only : "";
  const chosen = source.batches.find((batch) => batch.batchRef === value);
  // Chosen, but nothing is left of it: used by another job, or by this one's own job order.
  const usedUp = linked && Boolean(line.batchRef) && !chosen;
  const asking = !jobOrderRef && (value === "" || usedUp);
  let hint: string | null = null;
  if (usedUp && !jobOrderRef) hint = "None left of the stock chosen. Choose another.";
  else if (chosen && !jobOrderRef && qty !== undefined && qty > chosen.left) {
    hint = `Only ${chosen.left} left of it. Choose stock with enough, or choose the rest on the job order.`;
  }
  return (
    <>
      <select
        aria-label={`Stock to use for ${line.description}`}
        title="Which delivery in stock it comes from. Never printed for the customer."
        style={{
          ...SELECT,
          fontSize: "11.5px",
          padding: "4px 28px 4px 8px",
          textOverflow: "ellipsis",
          border: `1px dashed ${asking ? "var(--status-warning)" : "var(--border-default)"}`,
          backgroundColor: asking ? "var(--status-warning-soft)" : "var(--gray-25)",
        }}
        value={value}
        onChange={(event) => onChoose(event.target.value === NO_STOCK ? null : event.target.value)}
      >
        {value === "" && (
          <option value="" disabled>
            {jobOrderRef ? `Stock as taken on ${jobOrderRef}` : "Choose which stock to use"}
          </option>
        )}
        {usedUp && (
          <option value={value} disabled>
            {line.costNote?.replace(/^Stock: /, "") || "The stock chosen before"} · none left
          </option>
        )}
        {source.batches.map((batch) => (
          <option key={batch.batchRef} value={batch.batchRef}>
            {batch.label} · {batch.left} left · {formatAmount(batch.unitCostCents)}
          </option>
        ))}
        <option value={NO_STOCK}>Not from stock</option>
      </select>
      {hint && <span style={{ fontSize: "10.5px", color: "var(--status-warning)", paddingLeft: 2, textWrap: "pretty" }}>{hint}</span>}
    </>
  );
}

/** A line's description, with the parts or jobs on record hung under it as it is typed, as the customer box does. */
function DescriptionField({
  label,
  placeholder,
  value,
  suggestions,
  onChange,
}: {
  label: string;
  placeholder: string;
  value: string;
  suggestions: MatchOption[];
  onChange: (description: string) => void;
}) {
  const id = useId();
  const [field, setField] = useState<HTMLInputElement | null>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const typed = value.trim().toLowerCase();
  const words = typed.split(/\s+/);
  const found =
    open && typed.length >= MIN_TYPED
      ? suggestions.filter((option) => words.every((word) => option.title.toLowerCase().includes(word))).slice(0, MAX_MATCHES)
      : [];
  // Nothing to offer once the box already holds the only match.
  const matches = found.length === 1 && found[0].title.toLowerCase() === typed ? [] : found;
  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const pick = (index: number) => {
    onChange(matches[index].title);
    close();
  };
  const keys = matchKeys({ count: matches.length, active, setActive, onPick: pick, onClose: close });

  return (
    <>
      <input
        ref={setField}
        aria-label={label}
        style={CELL}
        value={value}
        maxLength={160}
        placeholder={placeholder}
        autoComplete="off"
        role="combobox"
        aria-expanded={matches.length > 0}
        aria-controls={id}
        onChange={(event) => {
          onChange(event.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onBlur={close}
        onKeyDown={keys}
      />
      {matches.length > 0 && (
        <FloatingMatchList anchor={field} id={id} label={`${label}: on record`} options={matches} active={active} onHover={setActive} onPick={pick} />
      )}
    </>
  );
}

function invalid(style: CSSProperties, bad: boolean): CSSProperties {
  return bad ? { ...style, border: "1px solid var(--status-negative)" } : style;
}

/**
 * Spans the row under a part line whose cost on record has moved past it, or
 * which has no cost while one is on record. Offers the new cost, and the price
 * at the business's markup over it; neither is applied without a click.
 */
function CostNotice({
  check,
  markupPercent,
  priceCents,
  onUseCost,
  onReprice,
}: {
  check: CostCheck;
  markupPercent: number;
  priceCents: number | null;
  onUseCost: () => void;
  onReprice: () => void;
}) {
  const { source } = check;
  const newPrice = priceFromCost(source.costCents, markupPercent);
  const cost = formatAmount(source.costCents);
  let message: string;
  if (check.risen) {
    message =
      priceCents !== null && check.markupNow !== null
        ? `Cost is now ${cost} (${source.note}). At ${formatAmount(priceCents)} your markup is ${check.markupNow}%, not ${check.markupWas ?? markupPercent}%.`
        : `Cost is now ${cost} (${source.note}).`;
  } else {
    message =
      check.markupNow !== null
        ? `Cost on record: ${cost} (${source.note}), a markup of ${check.markupNow}% at this price.`
        : `Cost on record: ${cost} (${source.note}).`;
  }
  return (
    <div
      className="flex flex-wrap items-center gap-2"
      style={{
        gridColumn: "2 / -1",
        padding: "6px 9px",
        borderRadius: "var(--radius-sm)",
        background: check.risen ? "var(--status-warning-soft)" : "var(--surface-inset)",
        fontSize: "11px",
        color: "var(--text-primary)",
      }}
    >
      {check.risen && <Icon name="alert-triangle" size={12} color="var(--status-warning)" />}
      <span style={{ flex: 1, minWidth: 200, textWrap: "pretty" }}>{message}</span>
      <Button size="sm" variant="secondary" onClick={onUseCost}>
        Use this cost
      </Button>
      {priceCents !== newPrice && (
        <Button size="sm" variant="secondary" onClick={onReprice}>
          Price at {markupPercent}%: {formatAmount(newPrice)}
        </Button>
      )}
    </div>
  );
}
