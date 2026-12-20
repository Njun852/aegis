import { descriptionKey, matchPriceItem } from "@/lib/quotations";
import type { QuoteCostSource, QuoteLine } from "@/types";

/**
 * Pure rules joining quotations to costs: which recorded cost a part line
 * means, what markup a price gives over a cost, and when a line's cost has
 * fallen behind what the part costs now. The sources themselves are built on
 * the server (`src/lib/dal/quote-costing.ts`); nothing here reads a database.
 *
 * Costing applies to parts only. Labor has no supplier and no stock.
 */

/** The recorded cost a description means, or null. Exact wording first, then a cautious fuzzy match. */
export function findCostSource(description: string, sources: QuoteCostSource[]): QuoteCostSource | null {
  const key = descriptionKey(description);
  if (!key) return null;
  const exact = sources.find((source) => source.keys.includes(key));
  if (exact) return exact;
  const entries = sources.flatMap((source) =>
    source.keys.map((wording) => ({ section: "parts" as const, description: wording, source })),
  );
  return matchPriceItem(description, "parts", entries)?.source ?? null;
}

/**
 * What a part on record costs for one line. A part in stock costs what the
 * batch chosen for the line cost; the only batch there is needs no choosing.
 * Null while there are several and none is chosen, or the one chosen is used
 * up: no cost is assumed for the person.
 */
export function costNow(
  source: QuoteCostSource,
  batchRef: string | null | undefined,
): { costCents: number; note: string; batchRef: string | null; supplierName: string } | null {
  if (source.batches.length === 0) {
    return { costCents: source.costCents, note: source.note, batchRef: null, supplierName: source.supplierName };
  }
  const chosen = batchRef
    ? source.batches.find((batch) => batch.batchRef === batchRef)
    : source.batches.length === 1
      ? source.batches[0]
      : undefined;
  return chosen
    ? { costCents: chosen.unitCostCents, note: `Stock: ${chosen.label}`, batchRef: chosen.batchRef, supplierName: chosen.supplier }
    : null;
}

/**
 * The supplier on a line once its stock is changed: the one the stock now
 * chosen came from. Where that is not on record, what a person typed stays,
 * and only the name filled in from the stock chosen before is cleared.
 */
export function supplierOnChoice(
  line: Pick<QuoteLine, "supplier" | "batchRef">,
  source: QuoteCostSource,
  chosenSupplier: string,
): string {
  if (chosenSupplier) return chosenSupplier;
  const before = costNow(source, line.batchRef)?.supplierName;
  return line.supplier === before ? "" : (line.supplier ?? "");
}

/** The markup a price gives over a cost, as the settings express it: cost 500, price 750 is 50%. */
export function markupOf(priceCents: number, costCents: number): number | null {
  if (costCents <= 0) return null;
  return Math.round(((priceCents - costCents) / costCents) * 100);
}

export interface CostCheck {
  /** With the cost, note and supplier of the batch chosen for the line. */
  source: QuoteCostSource;
  batchRef: string | null;
  /** The line has no cost yet and one is on record. */
  available: boolean;
  /** The recorded cost is above the line's. What eats a margin unnoticed. */
  risen: boolean;
  /** Markup at the line's price over the cost now, when the line has a price. */
  markupNow: number | null;
  /** Markup at the line's price over the line's own cost. */
  markupWas: number | null;
}

/**
 * Compares one part line with what the part costs now. Returns null when
 * there is nothing to say: labor, no recorded cost, stock still to be chosen,
 * or the line already carries the current cost (or a higher one, which errs
 * safe).
 */
export function checkLineCost(
  line: Pick<QuoteLine, "section" | "description" | "unitPriceCents" | "costCents" | "costLess" | "batchRef">,
  sources: QuoteCostSource[],
): CostCheck | null {
  if (line.section !== "parts" || !line.description.trim()) return null;
  const found = findCostSource(line.description, sources);
  const now = found && costNow(found, line.batchRef);
  if (!now) return null;
  const source = { ...found, costCents: now.costCents, note: now.note, supplierName: now.supplierName };

  if (line.costCents === null) {
    return {
      source,
      batchRef: now.batchRef,
      available: true,
      risen: false,
      markupNow: line.unitPriceCents === null ? null : markupOf(line.unitPriceCents, source.costCents),
      markupWas: null,
    };
  }
  // A discount is off the list price, so the list price is what the supplier's is compared with.
  if (source.costCents <= (line.costLess?.listCents ?? line.costCents)) return null;
  return {
    source,
    batchRef: now.batchRef,
    available: false,
    risen: true,
    markupNow: line.unitPriceCents === null ? null : markupOf(line.unitPriceCents, source.costCents),
    markupWas: line.unitPriceCents === null ? null : markupOf(line.unitPriceCents, line.costCents),
  };
}

/**
 * Fills the cost of part lines that have none from the recorded costs. Used
 * for drafts the server writes (a photo read); in the editor the same happens
 * as a person types. A part in stock from several deliveries is linked but left
 * without a cost, for a person to choose which. The unit price is a person's
 * to write.
 */
export function applyCostSources(lines: QuoteLine[], sources: QuoteCostSource[]): QuoteLine[] {
  return lines.map((line) => {
    if (line.section !== "parts" || line.costCents !== null) return line;
    const source = findCostSource(line.description, sources);
    if (!source) return line;
    const now = costNow(source, null);
    return {
      ...line,
      costCents: now?.costCents ?? null,
      sku: source.sku,
      ...(now?.batchRef ? { batchRef: now.batchRef } : {}),
      costNote: now?.note ?? "",
      supplier: line.supplier || now?.supplierName || "",
      unit: line.unit || source.unit,
    };
  });
}
