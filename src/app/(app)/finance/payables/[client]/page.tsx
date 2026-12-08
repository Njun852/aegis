import { notFound, redirect } from "next/navigation";
import { PayableClient } from "@/components/finance/payable-client";
import { ModulePage } from "@/components/modules/module-page";
import { manilaDateKey } from "@/lib/booking-slots";
import { can } from "@/lib/business-roles";
import { isModuleEnabled } from "@/lib/businesses";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { financeActor } from "@/lib/dal/finance";
import { listAccountSummaries } from "@/lib/dal/finance-accounts";
import { listBills, listPayees, listUnbilledReceipts } from "@/lib/dal/finance-bills";
import { listFeeRules } from "@/lib/dal/finance-fees";
import { verifySession } from "@/lib/dal/session";
import { listClientDocTypes } from "@/lib/dal/finance-clients";
import { billDocRecords, clientKey, readClientKey, resolveDocTypes } from "@/lib/finance-clients";
import { loadTrail } from "../../load-trail";

/** One supplier's payables: every bill from them and every payment on it. */
export default async function PayableClientPage(props: PageProps<"/finance/payables/[client]">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!isModuleEnabled(business, "finance")) return <ModulePage moduleKey="finance" />;

  const key = readClientKey((await props.params).client);
  const params = await props.searchParams;
  const [session, actor] = await Promise.all([verifySession(), financeActor()]);
  const today = manilaDateKey(new Date());
  const suppliers = business.modules.includes("suppliers");

  const [bills, accounts, payees, receipts, feeRules, stored] = await Promise.all([
    listBills(today),
    listAccountSummaries(today),
    suppliers ? listPayees() : Promise.resolve([]),
    suppliers ? listUnbilledReceipts() : Promise.resolve([]),
    listFeeRules(),
    listClientDocTypes("payables"),
  ]);
  const mine = bills.filter((bill) => clientKey(bill.supplierRef, bill.payee) === key);
  if (mine.length === 0) notFound();

  // The name as it was last written, and the supplier record if any bill has one.
  const latest = mine.reduce((best, bill) => (bill.billDate > best.billDate ? bill : best));
  const supplierRef = mine.find((bill) => bill.supplierRef)?.supplierRef ?? null;
  const openRef = typeof params.bill === "string" && mine.some((bill) => bill.ref === params.bill) ? params.bill : null;
  const trail = await loadTrail(mine.find((bill) => bill.ref === openRef) ?? null);

  return (
    <PayableClient
      clientKey={key}
      name={latest.payee}
      supplierRef={supplierRef}
      bills={mine}
      receipts={receipts.filter((receipt) => clientKey(receipt.supplierRef, receipt.supplierName) === key)}
      accounts={accounts}
      payees={payees}
      docTypes={resolveDocTypes(stored, billDocRecords(bills), null)}
      openRef={openRef}
      trail={trail}
      feeRules={feeRules}
      isAdmin={can(session, "financeBooks")}
      today={today}
      userName={actor.name}
    />
  );
}
