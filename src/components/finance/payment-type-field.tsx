"use client";

import { useId, useState, type ReactNode } from "react";
import { Field, INPUT } from "@/components/forms/form-kit";
import { MatchList, matchKeys } from "@/components/forms/match-list";
import {
  PAYMENT_TYPE_MAX_LENGTH,
  paymentTypeForAccount,
  paymentTypeProblem,
  pickPaymentType,
  suggestPaymentTypes,
  tidyPaymentType,
} from "@/lib/payment-types";
import type { MoneyAccountSummary } from "@/types";

/** A payment type typed in, with the common ones (Cash, GCash, Credit card…) hung under it to pick from. */
function PaymentTypeBox({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const matches = open ? suggestPaymentTypes(value) : [];

  const close = () => {
    setOpen(false);
    setActive(-1);
  };
  const show = () => {
    setOpen(true);
    setActive(-1);
  };
  const pick = (index: number) => {
    onChange(pickPaymentType(value, matches[index]));
    close();
  };
  const keys = matchKeys({ count: matches.length, active, setActive, onPick: pick, onClose: close });

  return (
    <Field label="Payment type" required hint="Pick one or type your own. Paid two ways? Type both, such as GCASH/QR. Printed on the account's PDF.">
      <div className="relative">
        <input
          style={INPUT}
          value={value}
          maxLength={PAYMENT_TYPE_MAX_LENGTH}
          placeholder="Cash, GCash, Credit card…"
          autoComplete="off"
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          onFocus={show}
          onClick={show}
          onBlur={() => {
            close();
            onChange(tidyPaymentType(value));
          }}
          onChange={(event) => {
            onChange(event.target.value);
            show();
          }}
          onKeyDown={keys}
        />
        {/* Inside the label: without this, picking would click the box and open the list again. */}
        <div onClick={(event) => event.preventDefault()}>
          <MatchList
            id={listId}
            label="Payment types"
            options={matches.map((type) => ({ key: type, icon: "wallet", title: type }))}
            active={active}
            onHover={setActive}
            onPick={pick}
          />
        </div>
      </div>
    </Field>
  );
}

/**
 * How money in was paid. A cash box or a GCash wallet starts it on its own
 * type; a bank account starts empty, since a card, QR or transfer can all
 * reach it. Every form that takes money in uses it.
 */
export function usePaymentType(
  /** The account the money goes into. */
  account: Pick<MoneyAccountSummary, "type" | "name" | "institution"> | undefined,
  /** The type read off a scanned receipt, when there is one. */
  initial: string | null = null,
): { paymentType: string; problem: string | null; field: ReactNode; suggest: (type: string | null) => void } {
  // Null until a person (or a scan) fills it; until then the account decides.
  const [typed, setTyped] = useState<string | null>(initial);
  const suggested = paymentTypeForAccount(account) ?? "";
  const value = typed ?? suggested;

  return {
    paymentType: tidyPaymentType(value),
    problem: paymentTypeProblem(value),
    field: (
      <PaymentTypeBox
        value={value}
        // Leaving the box as the account suggested it lets a change of account still suggest another.
        onChange={(next) => setTyped(typed === null && next === suggested ? null : next)}
      />
    ),
    suggest: (type) => {
      if (type) setTyped(type);
    },
  };
}
