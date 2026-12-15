import type { CSSProperties } from "react";

/**
 * The look of the shop's spreadsheets, shared by the petty cash sheet and the
 * sheets of the other expenses: a sheet of paper, the same in either theme,
 * under a black header.
 */
export const SHEET_RED = "#C00000";

export const SHEET_TABLE: CSSProperties = {
  width: "100%",
  minWidth: 820,
  borderCollapse: "collapse",
  background: "#fff",
  color: "#111",
  fontSize: "12.5px",
  fontVariantNumeric: "tabular-nums",
};

export const SHEET_CELL: CSSProperties = { border: "1px solid #d9d9d9", padding: "4px 8px", textAlign: "center", whiteSpace: "nowrap" };

export const SHEET_HEAD: CSSProperties = {
  ...SHEET_CELL,
  border: "1px solid #444",
  background: "#111",
  fontSize: "12px",
  fontWeight: 700,
  color: "#fff",
  whiteSpace: "normal",
  lineHeight: "15px",
  padding: "6px 8px",
};

/** Particulars read from the left and wrap. */
export const SHEET_TEXT: CSSProperties = { ...SHEET_CELL, textAlign: "left", whiteSpace: "normal", overflowWrap: "anywhere" };

/** Amounts sit in the middle of their column, as on the sheet. */
export const SHEET_AMOUNT: CSSProperties = { ...SHEET_CELL, fontSize: "13px" };

/** A day's totals, under a ruled line. */
export const SHEET_RULED: CSSProperties = { ...SHEET_AMOUNT, borderTop: "2px solid #111" };

/** A record's name opens it, without looking like anything but the sheet. */
export const SHEET_LINK: CSSProperties = { color: "inherit", textDecoration: "none" };
