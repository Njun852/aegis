"use client";

import { useEffect, useState } from "react";
import { searchClientsAction } from "@/app/actions/finance";

/** How long typing must pause before the records are searched. */
const PAUSE_MS = 250;

/**
 * The Payables or Receivables tab's search through the records it was not
 * sent. Null while there is no query or the answer is on its way; otherwise
 * the client keys with a matching bill or invoice. Names match on the tab
 * itself straight away, so typing never waits on this.
 */
export function useClientSearch(side: "payables" | "receivables", query: string): { keys: Set<string> | null; searching: boolean } {
  const typed = query.trim();
  const [answer, setAnswer] = useState<{ query: string; keys: Set<string> } | null>(null);

  useEffect(() => {
    if (!typed) return;
    let current = true;
    const timer = setTimeout(() => {
      searchClientsAction(side, typed)
        .then((result) => {
          if (current) setAnswer({ query: typed, keys: new Set(result.ok ? result.keys : []) });
        })
        .catch(() => {
          if (current) setAnswer({ query: typed, keys: new Set() });
        });
    }, PAUSE_MS);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [side, typed]);

  const keys = typed && answer?.query === typed ? answer.keys : null;
  return { keys, searching: typed !== "" && keys === null };
}
