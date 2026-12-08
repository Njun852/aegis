import type { Metadata } from "next";
import { AdsSummaryCard } from "@/components/dashboard/ads-summary-card";
import { AiInsightsCard } from "@/components/dashboard/ai-insights-card";
import { AlertsCard } from "@/components/dashboard/alerts-card";
import { BookingsCard } from "@/components/dashboard/bookings-card";
import { DashboardHeader } from "@/components/dashboard/dashboard-header";
import { DashboardRangeProvider } from "@/components/dashboard/dashboard-range-provider";
import { EmailSummaryCard } from "@/components/dashboard/email-summary-card";
import { emailSummary } from "@/lib/mail";
import { KpiGrid } from "@/components/dashboard/kpi-grid";
import { RevenueCard } from "@/components/dashboard/revenue-card";
import { isAiConfigured } from "@/lib/ai/client";
import { cachedDailyReport } from "@/lib/ai/daily-report";
import { cachedInsight } from "@/lib/ai/insight";
import { redirect } from "next/navigation";
import { homePath, isModuleEnabled } from "@/lib/businesses";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { loadDashboard } from "@/lib/dal/dashboard";
import { listMessages } from "@/lib/dal/mail";
import { DATE_RANGES } from "@/lib/data/dashboard";
import type { DateRange } from "@/types";

export const metadata: Metadata = {
  title: "Dashboard · AEGIS AI",
  description:
    "Revenue, purchases, bookings, ads and alerts from the business's own records, with AI commentary.",
};

export default async function DashboardPage() {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  // Everyone is sent here after signing in; a role without the Dashboard goes
  // on to its own first screen instead.
  if (!isModuleEnabled(business, "dashboard")) redirect(homePath(business));

  // Every figure on the page comes from the business's own records; the
  // ranges are month-aligned, so one set of monthly aggregations answers all three.
  const messages = await listMessages();
  const dashboard = await loadDashboard(business, messages);

  // Cache reads only — `cachedInsight` cannot start a billable request, so it
  // is safe on the render path. Anything missing is fetched by the card, for
  // the one range the visitor is actually looking at.
  const cachedInsights: Partial<Record<DateRange, string>> = {};
  for (const range of DATE_RANGES) {
    const text = await cachedInsight(range);
    if (text) cachedInsights[range] = text;
  }

  return (
    <DashboardRangeProvider ranges={dashboard.ranges} alerts={dashboard.alerts} ads={dashboard.ads}>
      <div className="flex flex-col gap-4">
        <DashboardHeader />
        <KpiGrid />

        {/* minmax(0,…) keeps long card content from stretching its own track. */}
        <div className="grid grid-cols-1 items-stretch gap-4 wide:grid-cols-[minmax(0,1.72fr)_minmax(0,1fr)]">
          <RevenueCard />
          <BookingsCard />
        </div>

        <div className="grid grid-cols-1 items-stretch gap-4 wide:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.95fr)_minmax(0,0.95fr)]">
          <EmailSummaryCard summary={emailSummary(messages)} />
          <AlertsCard />
          <AdsSummaryCard />
          <AiInsightsCard cached={cachedInsights} cachedDaily={await cachedDailyReport()} aiEnabled={isAiConfigured()} />
        </div>
      </div>
    </DashboardRangeProvider>
  );
}
