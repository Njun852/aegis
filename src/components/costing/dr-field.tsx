"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setJobDrAction } from "@/app/actions/costing";
import { CELL } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";

/**
 * A job order's DR numbers, saved when the box is left. A number already on
 * another job order is asked about first: one DR sometimes covers two cars.
 * None can be added until every part is checked; one already there can still
 * be removed.
 */
export function DrField({
  jobRef,
  drNos,
  disabled,
  unchecked,
  finished = false,
}: {
  jobRef: string;
  drNos: string[];
  disabled?: boolean;
  /** Parts not checked yet. */
  unchecked: number;
  /** Its sale in Finance goes by this number, so it no longer changes. */
  finished?: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const saved = drNos.join(", ");
  const [text, setText] = useState(saved);
  // What the server last said, so a change made elsewhere shows without losing what is being typed here.
  const [seen, setSeen] = useState(saved);
  const [pending, startTransition] = useTransition();
  if (seen !== saved) {
    setSeen(saved);
    setText(saved);
  }

  const save = (confirmed = false) => {
    if (text.trim() === saved) return;
    startTransition(async () => {
      const result = await setJobDrAction(jobRef, text, confirmed);
      if (!result.ok) {
        if ("takenBy" in result && window.confirm(`${result.error} Put it on ${jobRef} too?`)) {
          save(true);
          return;
        }
        setText(saved);
        if (!("takenBy" in result)) toast({ tone: "error", title: "DR No. not saved", description: result.error, key: "dr-no" });
        return;
      }
      setText(result.drNos.join(", "));
      toast({
        tone: "success",
        title: result.drNos.length ? `DR No. ${result.drNos.join(", ")} on ${jobRef}` : `DR No. removed from ${jobRef}`,
        key: "dr-no",
      });
      router.refresh();
    });
  };

  return (
    <input
      style={{ ...CELL, width: 130, opacity: pending ? 0.7 : 1 }}
      value={text}
      maxLength={120}
      disabled={disabled || finished || (unchecked > 0 && drNos.length === 0)}
      placeholder="DR No."
      title={
        finished
          ? "Finished: its sale in Finance goes by this DR No."
          : unchecked > 0
          ? "Check every part before writing the DR No."
          : "The paper delivery receipt. More than one: 5067-69, or 3742, 3743"
      }
      aria-label={`DR No. of ${jobRef}`}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => save()}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setText(saved);
      }}
    />
  );
}
