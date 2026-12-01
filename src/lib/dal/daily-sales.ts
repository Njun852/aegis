import "server-only";

import { dailySales, saleLabel } from "@/lib/daily-sales";
import { formatAmount } from "@/lib/quotations";
import { invoices, payments } from "./finance";
import { tenantScope } from "./tenant";
import type { DailySale, DailySalesDay, DateKey, JobOrderDocument } from "@/types";

const jobOrders = () => tenantScope<JobOrderDocument>("jobOrders");

/**
 * The daily sales sheet over a range of days: every sale in Finance on the
 * day it was made, into whichever account. Paid is what was collected that
 * same day, gross of any fee; the rest is charged. What a charged customer
 * pays later is a collection, not another sale, so it adds no row.
 */
export async function loadDailySales(from: DateKey, to: DateKey): Promise<DailySalesDay[]> {
  const [invoiceCollection, paymentCollection, jobCollection] = await Promise.all([invoices(), payments(), jobOrders()]);
  const docs = await invoiceCollection
    // From the first of the month, for the running total. Opening balances were never sales here.
    .find({ status: "open", opening: { $ne: true }, invoiceDate: { $gte: `${from.slice(0, 7)}-01`, $lte: to } })
    .toArray();
  const refs = docs.map((doc) => doc.ref);
  const jobRefs = docs.flatMap((doc) => doc.jobOrderRef ?? []);
  const [collections, jobs] = await Promise.all([
    paymentCollection.find({ kind: "collection", status: "recorded", invoiceRef: { $in: refs } }).sort({ createdAt: 1 }).toArray(),
    jobRefs.length ? jobCollection.find({ ref: { $in: jobRefs } }).toArray() : Promise.resolve([]),
  ]);
  const jobByRef = new Map(jobs.map((job) => [job.ref, job]));

  const sales = docs.map((doc): DailySale => {
    const job = doc.jobOrderRef ? jobByRef.get(doc.jobOrderRef) : undefined;
    const sameDay = collections.filter((payment) => payment.invoiceRef === doc.ref && payment.paidOn === doc.invoiceDate);
    const paidCents = sameDay.reduce((sum, payment) => sum + payment.amountCents, 0);
    // Paid in parts by different ways: how much each was, as the sheet notes "CASH=1655".
    const parts = sameDay.length > 1 ? sameDay.map((payment) => `${payment.paymentType || "Paid"}=${formatAmount(payment.amountCents)}`) : [];
    // On an unpaid invoice the remarks are notes on collecting it; on a cash sale they say what it was.
    const said = doc.salesNote ?? (!job && paidCents === doc.amountCents ? doc.followUp.remarks : "");
    return {
      ref: doc.ref,
      dateKey: doc.invoiceDate,
      label: saleLabel(job?.drNos ?? [], doc.number),
      customer: doc.customerName,
      makeModel: job?.vehicle.makeModel ?? "",
      plate: job?.vehicle.plate ?? "",
      paymentType: [...new Set(sameDay.map((payment) => payment.paymentType ?? "").filter(Boolean))].join(" / "),
      paidCents,
      chargeCents: doc.amountCents - paidCents,
      remarks: [...parts, said.trim()].filter(Boolean).join(" · "),
      createdAt: doc.createdAt.toISOString(),
    };
  });
  return dailySales(sales, from, to);
}
