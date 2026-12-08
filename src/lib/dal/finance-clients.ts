import "server-only";

import { DOC_TYPE_LABEL, isDocType, type ClientDocType, type ClientSide } from "@/lib/finance-clients";
import { tenantScope } from "./tenant";
import { InputError } from "./refs";
import { logFinanceEvent } from "./finance";
import type { FinanceActor, FinanceClientDocument } from "@/types";

const financeClients = () => tenantScope<FinanceClientDocument>("financeClients");

/** The document type set for each client on one side, by client key. Clients never set are left out. */
export async function listClientDocTypes(side: ClientSide): Promise<Record<string, ClientDocType>> {
  const collection = await financeClients();
  const docs = await collection.find({ side }).toArray();
  return Object.fromEntries(docs.map((doc) => [doc.key, doc.docType]));
}

/**
 * Sets the one document a client's invoices or bills go by. Only the label of
 * their numbers follows it; no record is rewritten.
 */
export async function setClientDocType(side: ClientSide, key: string, docType: ClientDocType, actor: FinanceActor): Promise<void> {
  if (!isDocType(docType)) throw new InputError("Choose DR, CSI or SI.");
  if (!key.trim() || key.length > 200) throw new InputError("That client is not on record.");
  const collection = await financeClients();
  const before = await collection.findOne({ side, key });
  if (before?.docType === docType) return;
  await collection.updateOne(
    { side, key },
    { $set: { side, key, docType, updatedBy: actor.name, updatedAt: new Date() } },
    { upsert: true },
  );
  await logFinanceEvent(
    actor,
    "client.docType",
    key,
    before
      ? `${side === "receivables" ? "Customer" : "Supplier"} document changed from ${DOC_TYPE_LABEL[before.docType]} to ${DOC_TYPE_LABEL[docType]}.`
      : `${side === "receivables" ? "Customer" : "Supplier"} document set to ${DOC_TYPE_LABEL[docType]}.`,
  );
}
