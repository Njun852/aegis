/**
 * Indexes Text Blast relies on, kept in one place so `scripts/seed.ts` (a fresh
 * database) and `scripts/text-blast-check.ts` (an existing one) create the same
 * set.
 */
export interface TextBlastIndex {
  collection: "smsMessages" | "smsSends";
  keys: Record<string, 1 | -1>;
  options?: { unique?: boolean };
}

export const TEXT_BLAST_INDEXES: TextBlastIndex[] = [
  { collection: "smsMessages", keys: { businessId: 1, ref: 1 }, options: { unique: true } },
  // The rule that makes automatic sending safe: one text per car per due date,
  // however many times, or from however many places, the sweep runs.
  {
    collection: "smsMessages",
    keys: { businessId: 1, vehicleRef: 1, dueKey: 1 },
    options: { unique: true },
  },
  { collection: "smsMessages", keys: { businessId: 1, status: 1, createdAt: -1 } },
  // The dispatcher: texts whose time has come, across every business.
  { collection: "smsMessages", keys: { status: 1, sendAt: 1 } },
  // History: the texts of one send, and the sends newest first.
  { collection: "smsMessages", keys: { businessId: 1, sendRef: 1 } },
  { collection: "smsSends", keys: { businessId: 1, ref: 1 }, options: { unique: true } },
  { collection: "smsSends", keys: { businessId: 1, createdAt: -1 } },
];
