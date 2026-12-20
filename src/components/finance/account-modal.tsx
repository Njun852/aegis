"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createAccountAction, updateAccountAction } from "@/app/actions/finance";
import { Field, INPUT, Modal, Notice, SELECT } from "@/components/forms/form-kit";
import { useToast } from "@/components/layout/toast-provider";
import { Button } from "@/components/ui";
import { fixedStart } from "@/lib/account-start";
import { MIN_CORRECTION_REASON, accountInputProblem } from "@/lib/finance";
import { formatMoney } from "@/lib/format";
import { amountInput, formatQuoteDay, parseAmount } from "@/lib/quotations";
import { locked } from "./locked";
import type { BankAccountKind, MoneyAccountSummary, MoneyAccountType } from "@/types";

type Choice = "cash" | "bank-account" | "passbook" | "ewallet";

const CHOICES: { value: Choice; label: string }[] = [
  { value: "cash", label: "Cash on hand" },
  { value: "bank-account", label: "Bank account" },
  { value: "passbook", label: "Passbook" },
  { value: "ewallet", label: "E-wallet" },
];

function split(choice: Choice): { type: MoneyAccountType; bankKind: BankAccountKind | null } {
  if (choice === "bank-account") return { type: "bank", bankKind: "account" };
  if (choice === "passbook") return { type: "bank", bankKind: "passbook" };
  return { type: choice, bankKind: null };
}

/** Adds an account, or corrects one when `account` is given, with a reason. Administrators only. */
export function AccountModal({
  account,
  today,
  onClose,
  onSaved,
}: {
  account: MoneyAccountSummary | null;
  today: string;
  onClose: () => void;
  onSaved: (ref: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [choice, setChoice] = useState<Choice>("cash");
  const [name, setName] = useState(account?.name ?? "");
  const [institution, setInstitution] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [opening, setOpening] = useState(account ? amountInput(account.openingBalanceCents) : "");
  const [openingDate, setOpeningDate] = useState(account?.openingDate ?? today);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const { type, bankKind } = split(choice);
  // Once money has moved, the balance on the day it first started is fixed; the start itself can still move earlier.
  const fixed = account?.hasActivity ? fixedStart(account) : null;
  const earlier = Boolean(fixed && openingDate && openingDate < fixed.dateKey);
  const balanceLocked = Boolean(fixed) && !earlier;

  const changeDate = (next: string) => {
    setOpeningDate(next);
    if (!fixed) return;
    if (!next || next >= fixed.dateKey) setOpening(amountInput(fixed.cents));
    // A balance typed for the earlier day stays; the fixed day's is not that day's.
    else if (balanceLocked) setOpening("");
  };

  const save = () => {
    const openingBalanceCents = parseAmount(opening) ?? 0;
    if (parseAmount(opening) === undefined) {
      setError("The opening balance must be an amount, such as 25000 or 25,000.00.");
      return;
    }
    if (earlier && !opening.trim()) {
      setError(`Enter the balance at the start of ${formatQuoteDay(openingDate)}. Enter 0 if it was empty or not used yet.`);
      return;
    }
    if (!account) {
      const problem = accountInputProblem({ type, bankKind, name, institution, accountNumber, openingBalanceCents, openingDate }, today);
      if (problem) {
        setError(problem);
        return;
      }
    } else if (reason.trim().length < MIN_CORRECTION_REASON) {
      setError("Say why this account is being changed.");
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = account
        ? { ...(await updateAccountAction(account.ref, { name, openingBalanceCents, openingDate }, reason)), ref: account.ref }
        : await createAccountAction({ type, bankKind, name, institution, accountNumber, openingBalanceCents, openingDate });
      if (!result.ok) {
        setError(result.error);
        toast({ tone: "error", title: "Account not saved", description: result.error, key: "finance-account" });
        return;
      }
      toast({
        tone: "success",
        title: account ? `${name.trim()} saved` : `${name.trim()} added`,
        description: account ? undefined : `Saved as ${result.ref}.`,
        key: "finance-account",
      });
      router.refresh();
      onSaved(result.ref);
    });
  };

  return (
    <Modal
      title={account ? `Edit ${account.name}` : "New account"}
      icon="wallet"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button icon="check" onClick={save} disabled={pending}>
            {pending ? "Saving…" : account ? "Save" : "Add account"}
          </Button>
        </>
      }
    >
      {error && <Notice tone="error">{error}</Notice>}
      {!account && (
        <Field
          label="Kind"
          required
          hint={
            choice === "passbook" || choice === "bank-account"
              ? "A passbook and the bank account it records are the same money. Enter each real account once, as whichever you check it with."
              : undefined
          }
        >
          <select style={SELECT} value={choice} onChange={(event) => setChoice(event.target.value as Choice)}>
            {CHOICES.map((entry) => (
              <option key={entry.value} value={entry.value}>
                {entry.label}
              </option>
            ))}
          </select>
        </Field>
      )}
      <Field label="Name" required>
        <input
          style={INPUT}
          value={name}
          maxLength={80}
          placeholder={type === "cash" ? "Petty cash" : type === "bank" ? "BDO savings" : "GCash"}
          onChange={(event) => setName(event.target.value)}
        />
      </Field>
      {!account && type !== "cash" && (
        <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
          <Field label={type === "bank" ? "Bank" : "Provider"} required>
            <input
              style={INPUT}
              value={institution}
              maxLength={80}
              placeholder={type === "bank" ? "BDO" : "GCash"}
              onChange={(event) => setInstitution(event.target.value)}
            />
          </Field>
          <Field
            label={type === "bank" ? "Account number" : "Mobile number"}
            required
            hint="Used to stop the same account being added twice. Only the last four digits are kept."
          >
            <input
              style={INPUT}
              inputMode="numeric"
              autoComplete="off"
              value={accountNumber}
              maxLength={40}
              onChange={(event) => setAccountNumber(event.target.value)}
            />
          </Field>
        </div>
      )}
      <div className="grid grid-cols-1 gap-3.5 wide:grid-cols-2">
        <Field
          label="Opening balance"
          required
          hint={balanceLocked ? "Fixed: money has moved through this account or it has been counted." : undefined}
        >
          <input
            style={locked(INPUT, balanceLocked)}
            inputMode="decimal"
            value={opening}
            disabled={balanceLocked}
            placeholder="0.00"
            onChange={(event) => setOpening(event.target.value)}
          />
        </Field>
        <Field label="Balance as of" required hint={balanceLocked ? "To enter older records, pick an earlier day." : "The start of this day, before anything that day."}>
          <input
            style={INPUT}
            type="date"
            value={openingDate}
            max={fixed?.dateKey ?? today}
            onChange={(event) => changeDate(event.target.value)}
          />
        </Field>
      </div>
      {fixed && earlier && (
        <Notice tone="info">
          The balance from {formatQuoteDay(fixed.dateKey)} on stays as it is: {formatMoney(fixed.cents)} at the start of that day. Then enter the older
          records, money in first. Until they explain that balance, the difference shows as one line on {formatQuoteDay(fixed.dateKey)}.
        </Notice>
      )}
      {account && (
        <Field label="Reason for the change" required hint="Kept in the account's history with the old and new values.">
          <input style={INPUT} value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        </Field>
      )}
    </Modal>
  );
}
