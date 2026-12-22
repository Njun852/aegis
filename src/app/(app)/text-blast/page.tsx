import { redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { TextBlastWorkspace } from "@/components/text-blast/text-blast-workspace";
import { getActiveBusiness } from "@/lib/dal/businesses";
import {
  countTexts,
  listReminderRows,
  listSmsSends,
  listTextBlastRecipients,
  readTextBlastSettings,
} from "@/lib/dal/text-blast";
import { smsProviderLabelFor } from "@/lib/dal/sms-sender";

export default async function TextBlastPage() {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // Guarded here as well as in the sidebar, so the route stays locked when it
  // is reached by URL.
  if (!business.modules.includes("sms")) {
    return <ModulePage moduleKey="sms" />;
  }

  const now = new Date();
  const [settings, rows, sends, counts, recipients, providerName] = await Promise.all([
    readTextBlastSettings(business.id),
    listReminderRows(business.id, now),
    listSmsSends(business.id),
    countTexts(business.id, now),
    listTextBlastRecipients(business.id),
    smsProviderLabelFor(business.id),
  ]);

  return (
    <TextBlastWorkspace
      businessName={business.name}
      settings={settings}
      rows={rows}
      sends={sends}
      recipients={recipients}
      counts={counts}
      providerName={providerName}
      todayIso={now.toISOString()}
    />
  );
}
