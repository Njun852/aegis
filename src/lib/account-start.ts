import { lowestBalance, type StandingPayment } from "@/lib/finance";
import { formatMoney, formatSignedMoney } from "@/lib/format";
import { formatQuoteDay } from "@/lib/quotations";
import type { DateKey, MoneyAccount } from "@/types";

/**
 * Moving an account's start to an earlier day, so older records can be
 * entered. The balance it was first recorded with stays true on its own day
 * (`knownBalance`), whatever is entered before it: `accountRows` shows what
 * the older records do not explain yet as one line on that day. So balances,
 * counts and reports from that day on never move. Pure, so the form, the
 * server and `scripts/finance-check.ts` read the same rule.
 */

/** The day and balance nothing can change once money has moved: where the account was first started. */
export function fixedStart(account: Pick<MoneyAccount, "openingBalanceCents" | "openingDate" | "knownBalance">): { cents: number; dateKey: DateKey } {
  return account.knownBalance ?? { cents: account.openingBalanceCents, dateKey: account.openingDate };
}

/** Why a record dated before the account's start is refused, and what to do about it. */
export function notStartedText(account: Pick<MoneyAccount, "name" | "openingDate">): string {
  return `${account.name} starts on ${formatQuoteDay(account.openingDate)} in AEGIS, so nothing on it can be dated earlier. Check the date. To enter older records, an administrator can move its start earlier: Accounts, ${account.name}, Edit.`;
}

/**
 * The account with its new start, or why it cannot start there. For an
 * account money has moved through or that has been counted; any other can
 * simply be corrected.
 */
export function moveStart(
  account: MoneyAccount,
  start: { openingBalanceCents: number; openingDate: DateKey },
  payments: StandingPayment[],
  countDays: DateKey[],
): { account: MoneyAccount } | { problem: string } {
  const fixed = fixedStart(account);
  const undone = start.openingDate === fixed.dateKey && start.openingBalanceCents === fixed.cents;
  if (start.openingDate >= fixed.dateKey && !undone) {
    return {
      problem: `${account.name} held ${formatMoney(fixed.cents)} at the start of ${formatQuoteDay(fixed.dateKey)}. That is fixed, since money has moved through it or it has been counted; its start can only move to an earlier day.`,
    };
  }
  const counted = countDays.filter((day) => day < fixed.dateKey).sort()[0];
  if (counted) return { problem: `${account.name} was counted on ${formatQuoteDay(counted)}, so its start can no longer change.` };
  const first = payments
    .filter((payment) => payment.status === "recorded" && (payment.accountRef === account.ref || payment.toAccountRef === account.ref))
    .map((payment) => payment.paidOn)
    .sort()[0];
  if (first && first < start.openingDate) {
    return { problem: `Money is already recorded on ${formatQuoteDay(first)}, so ${account.name} must start on or before that day.` };
  }
  const moved: MoneyAccount = { ...account, ...start, knownBalance: undone ? undefined : fixed };
  const lowest = lowestBalance(moved, payments, start.openingDate, fixed.dateKey);
  if (lowest.cents < 0) {
    return { problem: `Starting with that balance would take ${account.name} below zero (${formatSignedMoney(lowest.cents)} on ${formatQuoteDay(lowest.dateKey)}).` };
  }
  return { account: moved };
}
