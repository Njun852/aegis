"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { INPUT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";

const VOID = { ask: "Why is this being voided?", confirm: "Void it", busy: "Voiding…", done: "voided", failed: "Not voided" };

/**
 * A small inline "why" form, so a void has its reason on record. The action
 * decides whether one is needed: deleting an expense goes without. `target`
 * is the ref being voided, or null when closed. `words` says it another way,
 * such as Delete for an expense.
 */
export function useVoid(
  action: (ref: string, reason: string) => Promise<{ ok: true } | { ok: false; error: string }>,
  done: string,
  { words = VOID, onDone }: { words?: typeof VOID; onDone?: () => void } = {},
) {
  const router = useRouter();
  const toast = useToast();
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [pending, startTransition] = useTransition();
  const confirm = () => {
    if (!target) return;
    startTransition(async () => {
      const result = await action(target, reason);
      if (!result.ok) {
        toast({ tone: "error", title: words.failed, description: result.error, key: "finance-void" });
        return;
      }
      toast({ tone: "success", title: `${target} ${words.done}`, description: done, key: "finance-void" });
      setTarget(null);
      setReason("");
      onDone?.();
      router.refresh();
    });
  };
  const form = (
    <div className="flex flex-wrap items-center gap-2" style={{ marginTop: 8 }}>
      <input style={{ ...INPUT, flex: 1, minWidth: 180 }} value={reason} maxLength={300} placeholder={words.ask} aria-label={words.ask} onChange={(event) => setReason(event.target.value)} />
      <Button size="sm" variant="secondary" onClick={confirm} disabled={pending}>
        {pending ? words.busy : words.confirm}
      </Button>
      <Button size="sm" variant="ghost" onClick={() => setTarget(null)} disabled={pending}>
        Keep
      </Button>
    </div>
  );
  return { target, setTarget, form };
}
