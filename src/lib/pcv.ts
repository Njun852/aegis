/**
 * Petty cash vouchers. Every payment out of a cash account (petty cash) is
 * numbered with the PCV from the paper voucher booklet, written the way the
 * shop's petty cash sheet writes it: "PCV.N0.0000896". Pure, so the forms and
 * the server agree on the format and on the next number.
 */

export const PCV_PREFIX = "PCV.N0.";
/** The booklet's numbers are seven digits, zero-padded. */
export const PCV_DIGITS = 7;
/** The longest PCV No. a person can type: the prefix and a long number. */
export const PCV_MAX_LENGTH = 24;

/** "896" or "PCV.N0.0000896" as a voucher number, with the number padded. */
export function formatPcv(number: number): string {
  return `${PCV_PREFIX}${String(number).padStart(PCV_DIGITS, "0")}`;
}

/**
 * A typed PCV No. in the sheet's format, or null when it is not one. Takes
 * just the number ("896", "0000896") or the full form with a letter O or a
 * zero, dots, dashes or spaces ("PCV NO 896", "pcv.no.0000896").
 */
export function normalizePcv(text: string): string | null {
  const value = text.trim();
  if (!value) return null;
  const match = /^(?:PCV[\s.\-#]*N[O0][\s.\-#]*)?(\d{1,12})$/i.exec(value);
  if (!match) return null;
  const number = Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ? formatPcv(number) : null;
}

/** The number on a PCV No., or null when it is not one. */
export function pcvNumber(pcv: string): number | null {
  const normal = normalizePcv(pcv);
  return normal ? Number(normal.slice(PCV_PREFIX.length)) : null;
}

/** The voucher after the highest one used, or null when none has been. */
export function nextPcv(used: string[]): string | null {
  const numbers = used.map(pcvNumber).filter((number): number is number => number !== null);
  return numbers.length ? formatPcv(Math.max(...numbers) + 1) : null;
}

/** Why a typed PCV No. cannot be used, or null when it can. */
export function pcvProblem(text: string): string | null {
  if (!text.trim()) return "Enter the PCV No. from the petty cash voucher.";
  if (text.trim().length > PCV_MAX_LENGTH || !normalizePcv(text)) {
    return `Write the PCV No. as on the voucher, like ${formatPcv(896)}, or just the number.`;
  }
  return null;
}
