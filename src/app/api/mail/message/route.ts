import { getActiveBusiness } from "@/lib/dal/businesses";
import { findMessage } from "@/lib/dal/mail";
import { isModuleEnabled } from "@/lib/businesses";

/**
 * One email's body and its stored attachments and links: `?id=<message id>`.
 * The inbox is sent without them, and they are read here when a message is
 * opened. A plain request rather than a server action, so opening a message
 * never waits behind marking it read in Gmail. Within the signed-in
 * business's own inbox only.
 */
export async function GET(request: Request) {
  const business = await getActiveBusiness();
  if (!business || !isModuleEnabled(business, "mail")) {
    return new Response("Mail is not available for this account.", { status: 403 });
  }
  const id = (new URL(request.url).searchParams.get("id") ?? "").slice(0, 500);
  const message = id ? await findMessage(id) : null;
  if (!message) return new Response("That email is not in this inbox.", { status: 404 });
  return Response.json(
    { body: message.body, attachments: message.attachments, links: message.links },
    // The business's own mail.
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
