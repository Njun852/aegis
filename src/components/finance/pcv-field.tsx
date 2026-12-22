"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { nextPcvAction } from "@/app/actions/finance";
import { Field, INPUT } from "@/components/forms/form-kit";
import { PCV_MAX_LENGTH, formatPcv, normalizePcv, pcvProblem } from "@/lib/pcv";
import type { MoneyAccountSummary } from "@/types";

/**
 * The petty cash voucher for money out of a cash account: shown only when the
 * account paying is cash, filled in with the voucher after the last one used,
 * and checked before saving. Every form that pays money out uses it, so the
 * PCV No. reads the same everywhere.
 */
export function usePcv(
  /** The account the money leaves. */
  account: Pick<MoneyAccountSummary, "type"> | undefined,
  /** Money is actually leaving it (money out, or a bill paid now). */
  paying: boolean,
  /** The voucher on a cash payment being edited ("" when it never had one); nothing is suggested then. */
  initial?: string,
): { isCash: boolean; pcvNo: string; problem: string | null; field: ReactNode } {
  const isCash = paying && account?.type === "cash";
  const [typed, setTyped] = useState(initial ?? "");
  const asked = useRef(initial !== undefined);

  // The next voucher is suggested once, the first time petty cash pays; anything typed stays.
  useEffect(() => {
    if (!isCash || asked.current) return;
    let live = true;
    void nextPcvAction().then((result) => {
      if (!live) return;
      asked.current = true;
      if (result.ok && result.pcvNo) setTyped((current) => current || (result.pcvNo as string));
    });
    return () => {
      live = false;
    };
  }, [isCash]);

  if (!isCash) return { isCash: false, pcvNo: "", problem: null, field: null };
  const normal = normalizePcv(typed);
  return {
    isCash: true,
    pcvNo: normal ?? typed.trim(),
    problem: pcvProblem(typed),
    field: (
      <Field
        label="PCV No."
        required
        hint={
          normal && normal !== typed.trim()
            ? `Saved as ${normal}.`
            : "Petty cash voucher, from the PCV booklet. Each number is used once."
        }
      >
        <input
          style={INPUT}
          value={typed}
          maxLength={PCV_MAX_LENGTH}
          placeholder={formatPcv(896)}
          onChange={(event) => setTyped(event.target.value)}
        />
      </Field>
    ),
  };
}
