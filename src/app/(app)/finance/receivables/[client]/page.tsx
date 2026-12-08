import { notFound, redirect } from "next/navigation";
import { ReceivableClient } from "@/components/finance/receivable-client";
import { ModulePage } from "@/components/modules/module-page";
import { manilaDateKey } from "@/lib/booking-slots";
import { can } from "@/lib/business-roles";
import { isModuleEnabled } from "@/lib/businesses";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { financeActor } from "@/lib/dal/finance";
import { listAccountSummaries } from "@/lib/dal/finance-accounts";
import { listFeeRules } from "@/lib/dal/finance-fees";
import { listCustomerOptions, listInvoiceNumbers, listInvoices, listUninvoicedJobs } from "@/lib/dal/finance-invoices";
import { verifySession } from "@/lib/dal/session";
import { listClientDocTypes } from "@/lib/dal/finance-clients";
import { clientKey, invoiceDocRecords, readClientKey, resolveDocTypes } from "@/lib/finance-clients";
import { loadTrail } from "../../load-trail";

/** One customer's receivables: every invoice billed to them and every collection on it. */
export default async function ReceivableClientPage(props: PageProps<"/finance/receivables/[client]">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!isModuleEnabled(business, "finance")) return <ModulePage moduleKey="finance" />;

  const key = readClientKey((await props.params).client);
  const params = await props.searchParams;
  const [session, actor] = await Promise.all([verifySession(), financeActor()]);
  const today = manilaDateKey(new Date());
  const has = (module: "quotes" | "crm") => business.modules.includes(module);

  const [invoices, accounts, customers, jobs, numbers, feeRules, stored] = await Promise.all([
    listInvoices(today),
    listAccountSummaries(today),
    has("crm") ? listCustomerOptions() : Promise.resolve([]),
    has("quotes") ? listUninvoicedJobs() : Promise.resolve([]),
    listInvoiceNumbers(),
    listFeeRules(),
    listClientDocTypes("receivables"),
  ]);
  const mine = invoices.filter((invoice) => clientKey(invoice.customerRef, invoice.customerName) === key);
  if (mine.length === 0) notFound();

  // The name as it was last written, and the customer record if any invoice has one.
  const latest = mine.reduce((best, invoice) => (invoice.invoiceDate > best.invoiceDate ? invoice : best));
  const customerRef = mine.find((invoice) => invoice.customerRef)?.customerRef ?? null;
  const openRef = typeof params.invoice === "string" && mine.some((invoice) => invoice.ref === params.invoice) ? params.invoice : null;
  const trail = await loadTrail(mine.find((invoice) => invoice.ref === openRef) ?? null);

  return (
    <ReceivableClient
      clientKey={key}
      name={latest.customerName}
      customerRef={customerRef}
      invoices={mine}
      jobs={jobs.filter((job) => clientKey(job.customerRef, job.customerName) === key)}
      accounts={accounts}
      customers={customers}
      numbers={numbers}
      docTypes={resolveDocTypes(stored, invoiceDocRecords(invoices), "si")}
      openRef={openRef}
      trail={trail}
      feeRules={feeRules}
      isAdmin={can(session, "financeBooks")}
      today={today}
      userName={actor.name}
    />
  );
}
