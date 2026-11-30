import { redirect } from "next/navigation";
import { CostingWorkspace, type CostingTab } from "@/components/costing/costing-workspace";
import { ModulePage } from "@/components/modules/module-page";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { loadCosting, monthOfJob } from "@/lib/dal/costing";

const TABS: CostingTab[] = ["jobs", "records"];

export default async function CostingPage(props: PageProps<"/costing">) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // Guarded here as well as in the sidebar, so the route stays locked when it
  // is reached by URL.
  if (!business.modules.includes("costing")) return <ModulePage moduleKey="costing" />;

  const params = await props.searchParams;
  const tab = TABS.find((entry) => entry === params.tab) ?? "jobs";
  // From a job order: its month, showing only it.
  const job = typeof params.job === "string" ? params.job.slice(0, 20) : null;
  const month = (job ? await monthOfJob(job) : null) ?? (typeof params.month === "string" ? params.month : null);
  const data = await loadCosting(month);

  return (
    <CostingWorkspace
      key={job ?? ""}
      data={data}
      tab={tab}
      search={job ?? (typeof params.q === "string" ? params.q.slice(0, 60) : "")}
      // Costing is everyone's; the screens it links to are not.
      suppliersEnabled={business.modules.includes("suppliers")}
      quotesEnabled={business.modules.includes("quotes")}
    />
  );
}
