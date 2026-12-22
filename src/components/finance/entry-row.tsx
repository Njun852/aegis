"use client";

import type { ReactNode } from "react";
import { SHEET_LINK } from "./sheet-style";

/**
 * A sheet's row that opens its entry beside the sheet. The whole row takes the
 * click; the name in it is a button (`EntryName`) for the keyboard, whose
 * click the row hears.
 */
export function EntryRow({ entryRef, onOpen, children }: { entryRef: string | null; onOpen: (ref: string) => void; children: ReactNode }) {
  if (!entryRef) return <tr>{children}</tr>;
  return (
    <tr className="cursor-pointer hover:bg-[#eef3fd]" onClick={() => onOpen(entryRef)}>
      {children}
    </tr>
  );
}

export function EntryName({ entryRef, children }: { entryRef: string | null; children: string }) {
  if (!entryRef) return children;
  return (
    <button
      type="button"
      title={`Open ${entryRef}`}
      style={{ ...SHEET_LINK, border: "none", background: "none", padding: 0, font: "inherit", textAlign: "left", cursor: "pointer", overflowWrap: "anywhere" }}
    >
      {children}
    </button>
  );
}
