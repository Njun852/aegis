import { notFound } from "next/navigation";
import { BusinessDetail } from "@/components/admin/business-detail";
import { MailAutoReplyPanel } from "@/components/admin/mail-auto-reply-panel";
import { MailboxPanel } from "@/components/admin/mailbox-panel";
import { MessengerPanel } from "@/components/admin/messenger-panel";
import { MetaAdsPanel } from "@/components/admin/meta-ads-panel";
import { OnlineBookingPanel } from "@/components/admin/online-booking-panel";
import { OwnerAlertsPanel } from "@/components/admin/owner-alerts-panel";
import { SmsSenderPanel } from "@/components/admin/sms-sender-panel";
import { readMetaAdsStatus } from "@/lib/dal/ad-account";
import { getBusinessForUser, readOnlineBookingStatus } from "@/lib/dal/businesses";
import { readAutoReplyPanel } from "@/lib/dal/mail-auto-reply";
import { readMailboxStatus } from "@/lib/dal/mailbox";
import { readOwnerAlertPanel } from "@/lib/dal/owner-alerts";
import { readSmsSenderStatus } from "@/lib/dal/sms-sender";
import { requireAdmin } from "@/lib/dal/session";

export default async function Page(props: PageProps<"/admin/businesses/[id]">) {
  await requireAdmin();

  const { id } = await props.params;
  // Confirms the business exists and is one this account may administer,
  // rather than leaving the client to discover an empty record.
  const business = await getBusinessForUser(id);
  if (!business) {
    notFound();
  }

  // Read on the server: `readMailboxStatus` is shaped so it cannot carry the
  // stored password, which is why the panel can be a client component at all.
  // Both shaped so they cannot carry a stored secret.
  const [mailbox, metaAds, onlineBooking, ownerAlerts, autoReply, smsSender] = await Promise.all([
    readMailboxStatus(id),
    readMetaAdsStatus(id),
    readOnlineBookingStatus(id),
    readOwnerAlertPanel(id),
    readAutoReplyPanel(id),
    readSmsSenderStatus(id),
  ]);

  return (
    // One column for the whole page, so the mailbox panel is the same width as
    // the panels above it and the group sits centred in the shell. The width
    // used to be set on BusinessDetail itself, which left anything added
    // alongside it running the full width of the screen.
    <div className="mx-auto flex w-full max-w-[1080px] flex-col gap-3.5">
      <BusinessDetail businessId={id} />
      <SmsSenderPanel businessId={id} businessName={business.name} status={smsSender} />
      <OwnerAlertsPanel businessId={id} businessName={business.name} data={ownerAlerts} />
      <OnlineBookingPanel
        businessId={id}
        businessName={business.name}
        status={onlineBooking}
      />
      <MailboxPanel
        businessId={id}
        businessName={business.name}
        status={mailbox}
      />
      <MailAutoReplyPanel
        businessId={id}
        businessName={business.name}
        data={autoReply}
      />
      <MetaAdsPanel
        businessId={id}
        businessName={business.name}
        status={metaAds}
      />
      <MessengerPanel
        businessId={id}
        businessName={business.name}
        status={metaAds}
      />
    </div>
  );
}
