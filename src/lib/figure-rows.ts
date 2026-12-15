import type { Figure, FigureSource } from "@/types";

/**
 * Lazy drill-down rows. Every figure on a report carries the records that
 * make it up, which is what lets it open into them; a bank balance over a few
 * years is thousands of them. Rather than send all of that with every page,
 * a figure with more than `INLINE_ROWS` keeps only its total and count, and
 * the drill-down fetches the rows when someone opens it.
 */
export const INLINE_ROWS = 150;

function isFigure(value: unknown): value is Figure {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as Figure).cents === "number" &&
    Array.isArray((value as Figure).rows)
  );
}

/** How many records a figure is made of, whether or not they were sent. */
export function rowCount(figure: Figure): number {
  return figure.later?.count ?? figure.rows.length;
}

/**
 * The same figures with every long list of rows left behind. `prefix` is the
 * value's place in `source`, so each figure's path finds it again there.
 * Nothing else changes: totals, counts and short lists stay as they are.
 */
export function holdRows<T>(value: T, source: FigureSource, prefix: string): T {
  if (isFigure(value)) {
    if (value.rows.length <= INLINE_ROWS) return value;
    return { ...value, rows: [], later: { count: value.rows.length, source, path: prefix } };
  }
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) return value.map((inner, index) => holdRows(inner, source, `${prefix}.${index}`)) as T;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value)) out[key] = holdRows(inner, source, `${prefix}.${key}`);
  return out as T;
}

/** The figure at a path such as "standing.bank" or "income.byCategory.rent", or null. */
export function figureAt(root: unknown, path: string): Figure | null {
  let value: unknown = root;
  for (const key of path.split(".")) {
    if (typeof value !== "object" || value === null || !Object.hasOwn(value, key)) return null;
    value = (value as Record<string, unknown>)[key];
  }
  return isFigure(value) ? value : null;
}
