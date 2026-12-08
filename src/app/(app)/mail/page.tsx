import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MailWorkspace } from "@/components/mail/mail-workspace";
import { ModulePage } from "@/components/modules/module-page";
import { isAiConfigured } from "@/lib/ai/client";
import { isModuleEnabled } from "@/lib/businesses";
import { getActiveBusiness } from "@/lib/dal/businesses";
import { listMessages } from "@/lib/dal/mail";
import { mailboxAddress } from "@/lib/integrations";

export const metadata: Metadata = {
  title: "Mail · AEGIS AI",
  description:
    "AI prioritization, summaries and suggested replies over the company inbox.",
};

export default async function MailPage(props: { searchParams: Promise<{ message?: string | string[] }> }) {
  const business = await getActiveBusiness();
  if (!business) redirect("/login");
  if (!isModuleEnabled(business, "mail")) return <ModulePage moduleKey="mail" />;

  const messages = await listMessages();
  const requested = (await props.searchParams).message;

  // Whether the install has a key at all, so Compose can offer to draft. Triage
  // runs in the automatic sync, never from rendering this page.
  return (
    <MailWorkspace
      // Bodies, attachments and links load as each message is opened (the
      // one asked for comes whole): they are most of the inbox's weight.
      messages={messages.map((message) =>
        message.id === requested ? message : { ...message, body: [], bodyLater: true, attachments: null, links: null },
      )}
      aiEnabled={isAiConfigured()}
      mailbox={await mailboxAddress()}
      initialMessageId={typeof requested === "string" ? requested : null}
    />
  );
}
