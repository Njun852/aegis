import { redirect } from "next/navigation";
import { ModulePage } from "@/components/modules/module-page";
import { TextBlastWorkspace } from "@/components/text-blast/text-blast-workspace";
import { getActiveBusiness } from "@/lib/dal/businesses";
import {
  countSentSince,
  listReminderRows,
  listSmsMessages,
  listSmsSends,
  listTextBlastRecipients,
  readTextBlastSettings,
} from "@/lib/dal/text-blast";
import { smsProviderLabelFor } from "@/lib/dal/sms-sender";
import { startOfManilaDay } from "@/lib/text-blast";

export default async function TextBlastPage() {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");

  // Guarded here as well as in the sidebar, so the route stays locked when it
  // is reached by URL.
  if (!business.modules.includes("sms")) {
    return <ModulePage moduleKey="sms" />;
  }

  const now = new Date();
  const today = startOfManilaDay(now);
  const [settings, rows, messages, sends, sentToday, sent7, sent30, recipients, providerName] = await Promise.all([
    readTextBlastSettings(business.id),
    listReminderRows(business.id, now),
    listSmsMessages(business.id),
    listSmsSends(business.id),
    countSentSince(business.id, today),
    // Today and the six days before it.
    countSentSince(business.id, new Date(today.getTime() - 6 * 86_400_000)),
    countSentSince(business.id, new Date(today.getTime() - 29 * 86_400_000)),
    listTextBlastRecipients(business.id),
    smsProviderLabelFor(business.id),
  ]);

  return (
    <TextBlastWorkspace
      businessName={business.name}
      settings={settings}
      rows={rows}
      messages={messages}
      sends={sends}
      recipients={recipients}
      sent={{ today: sentToday, last7: sent7, last30: sent30 }}
      providerName={providerName}
      todayIso={now.toISOString()}
    />
  );
}
