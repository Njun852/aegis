import { notFound, redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { ReceiptView } from "@/components/suppliers/receipt-view";
import { can } from "@/lib/business-roles";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { findReceipt } from "@/lib/dal/purchasing";
import { verifySession } from "@/lib/dal/session";

export default async function ReceiptPage(props: PageProps<"/suppliers/receipts/[ref]">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!business.modules.includes("suppliers")) return <ModulePage moduleKey="suppliers" />;
  const [session, receipt] = await Promise.all([verifySession(), findReceipt(decodeURIComponent((await props.params).ref))]);
  if (!receipt) notFound();
  // Saying a receipt needs a bill after all is done in Finance, by those who keep the books.
  const canWaive = can(session, "financeBooks");
  return <ReceiptView receipt={receipt} canWaive={canWaive} />;
}
