import { redirect } from "next/navigation";
import { CostingWorkspace, type CostingTab } from "@/components/costing/costing-workspace";
import { ModulePage } from "@/components/modules/module-page";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { loadCosting, loadInventorySheet, monthOfJob } from "@/lib/dal/costing";
import { rangeProblem } from "@/lib/costing-sheets";
import { manilaDateKey } from "@/lib/quotations";

const TABS: CostingTab[] = ["jobs", "records", "sheets"];

export default async function CostingPage(props: PageProps<"/costing">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // Guarded here as well as in the sidebar, so the route stays locked when it
  // is reached by URL.
  if (!business.modules.includes("costing")) return <ModulePage moduleKey="costing" />;

  const params = await props.searchParams;
  // The costing sheet itself is Finance's now.
  if (params.tab === "sheets" && params.layout === "purchases") redirect("/finance?tab=expenses&section=costing");
  const tab = TABS.find((entry) => entry === params.tab) ?? "jobs";
  // From a job order: its month, showing only it.
  const job = typeof params.job === "string" ? params.job.slice(0, 20) : null;
  const month = (job ? await monthOfJob(job) : null) ?? (typeof params.month === "string" ? params.month : null);
  // The Inventory sheet's days: this month until others are chosen.
  const today = manilaDateKey(new Date());
  const days = { from: String(params.from ?? ""), to: String(params.to ?? "") };
  const { from, to } = rangeProblem(days.from, days.to) ? { from: `${today.slice(0, 7)}-01`, to: today } : days;
  const [data, sheet] = await Promise.all([loadCosting(month), tab === "sheets" ? loadInventorySheet(from, to) : null]);

  return (
    <CostingWorkspace
      key={job ?? ""}
      data={data}
      sheet={sheet}
      today={today}
      tab={tab}
      search={job ?? (typeof params.q === "string" ? params.q.slice(0, 60) : "")}
      // Costing is everyone's; the screens it links to are not.
      suppliersEnabled={business.modules.includes("suppliers")}
      quotesEnabled={business.modules.includes("quotes")}
    />
  );
}
