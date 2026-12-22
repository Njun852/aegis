"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";

/**
 * Opens an entry, or the history, beside the sheet being read. Both are part
 * of the address, so the sheet keeps its section, month and days behind them
 * and what is open is loaded again after every change.
 */
export function useExpenseView() {
  const router = useRouter();
  const params = useSearchParams();
  const [opening, startOpening] = useTransition();
  const set = (key: "entry" | "history", value: string | null) => {
    const query = new URLSearchParams(params);
    if (value) query.set(key, value);
    else query.delete(key);
    startOpening(() => router.replace(`/finance?${query}`, { scroll: false }));
  };
  return {
    /** Until what was clicked is on screen. */
    opening,
    openEntry: (ref: string) => set("entry", ref),
    closeEntry: () => set("entry", null),
    openHistory: () => set("history", "1"),
    closeHistory: () => set("history", null),
  };
}
