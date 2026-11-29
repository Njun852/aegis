import { redirect } from "next/navigation";

/**
 * Receiving goods was its own step until 28 Nov 2026. Orders are now recorded
 * once the parts have arrived, and recording the delivery puts them into
 * stock, so old links go to the order instead.
 */
export default async function ReceivePage(props: PageProps<"/suppliers/receive">) {
  const po = (await props.searchParams).po;
  redirect(typeof po === "string" ? `/suppliers/orders/${encodeURIComponent(po)}` : "/suppliers/orders/new");
}
