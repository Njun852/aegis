import "server-only";

import { randomInt } from "node:crypto";
import { CODE_ALPHABET, CODE_LENGTH } from "@/lib/booking-slots";
import { BOOKING_PAGE_INDEXES } from "@/lib/data/booking-page";
import { getDb } from "./db";
import { isDuplicateKey } from "./refs";
import type { BookingDocument } from "@/types";

/**
 * Every booking has a code like AB7K-3Q9P, whoever made it. Online requests
 * got theirs from the booking page; the rest are given one here.
 */

/**
 * Production databases are never seeded, and "one booking per code" rests on
 * the unique index, so it is made sure of before the first code is given out.
 * `createIndex` is a no-op when the index is already there; this runs once per
 * server process.
 */
let indexesReady: Promise<void> | null = null;
export function ensureBookingIndexes(): Promise<void> {
  indexesReady ??= (async () => {
    const db = await getDb();
    for (const index of BOOKING_PAGE_INDEXES) {
      await db.collection(index.collection).createIndex(index.keys, index.options ?? {});
    }
  })().catch((error) => {
    indexesReady = null;
    throw error;
  });
  return indexesReady;
}

export function newBookingCode(): string {
  let code = "";
  for (let index = 0; index < CODE_LENGTH; index += 1) {
    code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Gives a code to each of these bookings that was made before codes were. An
 * online request keeps the one its customer already has. The write only lands
 * where there is still no code, so two people opening the book at once cannot
 * change a code either of them has been shown.
 */
export async function assignMissingCodes(docs: BookingDocument[]): Promise<BookingDocument[]> {
  const missing = docs.filter((doc) => !doc.code);
  if (missing.length === 0) return docs;

  await ensureBookingIndexes();
  const db = await getDb();
  const collection = db.collection<BookingDocument>("bookings");
  const codes = new Map<string, string>();

  await Promise.all(
    missing.map(async ({ businessId, ref, request }) => {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = request?.code ?? newBookingCode();
        try {
          const saved = await collection.findOneAndUpdate(
            { businessId, ref, code: { $exists: false } },
            { $set: { code } },
            { returnDocument: "after" },
          );
          const stored = saved ?? (await collection.findOne({ businessId, ref }));
          if (stored?.code) codes.set(ref, stored.code);
          return;
        } catch (error) {
          if (!isDuplicateKey(error)) throw error;
        }
      }
    }),
  );

  return docs.map((doc) => (doc.code ? doc : { ...doc, code: codes.get(doc.ref) }));
}
