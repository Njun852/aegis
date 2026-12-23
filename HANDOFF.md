# AEGIS handoff

Written 26 September 2026, last updated 15 October 2026 after the quotation
workflow, job orders and owner text alerts. Read this first, then
`DATABASE_AND_AUTH_doc.md` for the database, authentication, authorization and
integration detail.

**Latest work (15 Oct 2026): Quotation & Costing completed against the Final
Completion checklist, job orders, bookings following their job orders, and
owner text alerts.** See the last three sections.

---

## What AEGIS is

A multi-business operations app for AUTOBLITZ (an auto service shop in Davao)
and the other businesses the owner runs. Next.js 16 (App Router, Turbopack),
MongoDB, NextAuth v5, OpenAI. One codebase and one database serve every tenant.

It is built against a **frozen acceptance checklist** in three paid stages:
Stage 1 development progress (passed), Stage 2 integrated v1.0, Stage 3
sixty-day retention. The checklist is at
`C:\Users\njunj\Downloads\AEGIS_Final_Development_Payment_Acceptance_Checklist.pdf`.
New requirements are meant to be agreed by both parties, so say plainly when
something falls outside it.

The current scope is `C:\Users\njunj\Downloads\AEGIS Final Completion & Demo
Checklist.pdf` (frozen): Meta → Messenger → Booking, Meta performance, the
booking workflow, system status and security, backup and handover, **Quotation
& Costing (required)**, and the final demo sequence: Meta Ad → Messenger →
Booking Request → Staff Confirmation → Confirmed Booking → Quotation →
Customer Approval → Job Order. It says no new features before these are done
unless the owner approves, and that Quotation & Costing must never be left out
of a completion summary.

## Ground rules, learned the hard way

- **Never present invented figures as real.** Sample data is labelled DEMO
  DATA; live data states its source and when it was last read. Numbers that
  cannot be compared (different result types) read "mixed" rather than being
  added together.
- **Read-only toward Meta.** One GET-only client (`src/lib/meta/client.ts`),
  and an ESLint rule fails the build if any other file names the Graph API
  host. AEGIS cannot change an ad, send a Messenger message, or spend money.
- **The AI never commits the business.** It drafts and summarises; a person
  clicks send, confirms a slot, agrees a price.
- **Every action gives visible feedback**, through the toast system.
- **Secrets** are encrypted at rest under `MAIL_CREDENTIAL_KEY` and never
  returned to a browser: status shapes have no field that could carry one.
  Next's server-function logging is switched off because it printed tokens.
- **Tenant isolation** runs through `tenantScope()` (`src/lib/dal/tenant.ts`).
  The one path without a session (the Meta webhook) resolves its business
  explicitly and writes nothing for an unknown Page.
- **Comments explain why, not what.** Match the surrounding prose.

## Where things stand

Working, on real data:

- **Ads.** The company Meta account (`act_1057367675322276`, PHP, Asia/Manila)
  is connected read-only, per business. 138 rows synced: campaigns, ad sets and
  ads with spend, results, cost per result and budgets, over today, yesterday,
  7 days, 30 days or all time. Sync is a button with a two-minute cooldown. The
  AI commentary reads the real figures. See "Ads: Today and Yesterday" below.
- **Mail.** A company Gmail is connected per business over IMAP and SMTP. 62
  messages, AI triage (priority, category, summary, action required, deadline,
  suggested reply), approval guardrails, and sending only on a person's click.
  **13 Nov 2026:** Compose's Send did nothing (it only closed the window, and
  its Cc box was never used); it now sends through `sendEmailAction`
  (`src/app/actions/mail.ts`) with To, Cc and Bcc, each box checked by
  `readRecipients` (`src/lib/mail-recipients.ts`: commas or semicolons, "Name
  <address>", each address once, at most 20 people), a confirmation naming
  everyone, and toasts either way. Replies take Cc and Bcc too (the reply
  itself still goes only to the sender). The inert Attach and Schedule buttons
  and the "Draft saved" label were removed; nothing is saved until sent, and
  Gmail keeps the copy in its Sent folder. A failed send now says nothing was
  sent (`explainSendFailure`), including for quotations and automatic replies,
  and the server log keeps Gmail's own reason (`[mail] send failed …`).
  `mail:check` covers the address rules. The mailbox's SMTP sign-in was
  checked working; replies had been sending all along.
  **Attachments and links (13 Nov 2026):** each email records its attachments
  (name, type, size; not the bytes) and its links (`readLinks`,
  `src/lib/mail-links.ts`: real targets, each once, at most 40, only http(s)
  and mailto) when it is read in (`readMailExtras`, `src/lib/mail/extras.ts`).
  Older mail is read from Gmail once, the first time it is opened
  (`loadMailExtrasAction`; `fetchOne` opens INBOX read-only, so nothing is
  marked read). A file opens through `/api/mail/attachment?message=…&index=n`:
  from Gmail the first time, then from `mailAttachmentCache` (files up to
  8 MB, 30-day expiry; one Gmail read per email however many photos load at
  once). Photos and PDFs show in place, sandboxed; every other type downloads.
  The message shows photo thumbnails, file chips, a links list showing each
  link's real host, and clickable web addresses in the text. Tiny inline images
  (a newsletter's logos, under 12 KB) are counted but not shown.
- **Bookings, inventory, the revenue ledger, dashboard, users, business
  management and system status** all work on stored data.
- **Messenger.** The webhook (`src/app/api/meta/webhook/route.ts`) is built and
  proven by `npm run messenger:simulate`: Meta's signature checked, retries
  stored once, ad credit resolved to a campaign and never overwritten later,
  unknown Pages ignored. The Autoblitz Page (`111974377156493`) is connected.
  No real chat has arrived yet.

- **Online booking page.** `/book/<link>` lets customers request an
  appointment without an account; see the section below.

**Reversed (4 Oct 2026):** the 30 Sep drop of Messenger → booking requests and
the 1 Oct removal of the ads ↔ bookings link were both reversed by the owner's
*Meta-to-Bookings Final Acceptance Checklist* (Nicole). Requests are now made by
staff from a Messenger inbox, with no AI; see "Meta to Bookings" at the end.

- **Quotations and job orders.** The full workflow the Final Completion
  checklist asks for: statuses, special pricing approval, customer approval,
  revisions, the customer PDF and conversion to a job order. Checked in the
  browser by the developer on 15 Oct 2026. See "Quotation workflow" below.

Not done (none of it code, all of it on the Final Completion checklist):
production deployment on a company-controlled server and domain (the booking
page and the permanent Meta webhook both need a real address); automatic
backups and an actual restore test; Meta App Review; restart, deploy, restore
and troubleshooting procedures; the end-to-end acceptance demo, which depends
on all of these.

Local snags worth knowing: Meta reaches this laptop through a temporary
`cloudflared tunnel --url http://localhost:3000`, whose address changes on each
restart and must be re-entered in Meta. The demo accounts `ahmed.ben` and
`rosa.marin` still exist with the seeded password and should be deleted. The
business has no internet domain, which blocks Meta business verification.

## Working conventions

- Run the dev server through the Browser pane's `preview_start` (`aegis-dev` in
  `.claude/launch.json`), never a raw shell.
- Before finishing: `npx tsc --noEmit`, `npx eslint src scripts`,
  `npx next build`, plus the check for each area touched: `npm run ads:check`,
  `npm run messenger:simulate`, `npm run quote:check` (quotations, job orders
  and the booking sync), `npm run alerts:check` (owner text alerts).
- A new route under `src/app` needs `npx next typegen` before `tsc` knows its
  `PageProps` type; `next dev` and `next build` regenerate it too.
- Verify in the browser wherever a change is visible. The developer signs in;
  Claude does not type passwords.
- Owner reports are PDFs built with reportlab
  (`C:\Users\njunj\AppData\Local\Python\bin\python.exe`), one page where it
  fits, **bold only, no colour, no em dashes, plain words**.
- The developer commits. Do not commit unless asked. The last commit is
  `f52de24`; the quotation workflow, job orders and owner text alerts were
  uncommitted on top of it as of 15 Oct 2026.

## Map

```
src/app/(app)/…            screens: dashboard, mail, ads, bookings, inventory, fleet,
                           crm, quotations (and quotations/jobs/[ref], the job orders),
                           suppliers, text-blast, account, admin/businesses, admin/users,
                           status, modules/[key]
src/app/actions/…          server actions, one file per area
src/app/api/meta/webhook   the only unauthenticated route; Meta's signature is its auth
src/lib/dal/…              all database access: session, tenant, and per-area modules
src/lib/meta/…             client (GET only), failures, mapping, fetch, sync, ranges, webhook
src/lib/ai/…               client, generate (cache and monthly budget), triage, reply, insights
src/lib/data/…             seed fixtures and static design data
src/components/…           screens by area, plus ui/ design system
src/app/book/…             the public booking page, outside the app shell
scripts/                   seed, reconcile, mail-check, ads-check, messenger-simulate,
                           fleet-check, crm-check, booking-page-check, report-check,
                           calendar-check, text-blast-check, text-blast-run, quote-check,
                           supplier-check, booking-attribution-check, owner-alerts-check
```

Types live in `src/types/*` and are re-exported from `@/types`.

---

## Fleet and CRM

**11 Nov 2026: Fleet was removed as a module and folded into CRM.** The owner
asked for CRM with basic car information per customer, keeping the service
reminders working. What changed:

- **Cars live on the customer.** The CRM profile has a Cars section: plate,
  make, model, year, colour, odometer, notes, with Add car and Edit
  (`src/components/crm/customer-cars.tsx`, `saveCarAction` in
  `src/app/actions/cars.ts`). Each car shows its next service date and status.
  New cars start on the default interval; CRM never asks for one. There is no
  manual service log any more: history comes from completed bookings.
- **Service due still runs behind the scenes** (same `vehicles` and
  `serviceRecords` collections, same rules in `src/lib/fleet.ts`, internal
  file names kept): Text Blast reminders, the dashboard's overdue alert, the
  Owner Board's "Service due" section (each car opens its owner's profile), the
  report's "Customer cars" card and the assistant's service-due tool all now
  need CRM instead of Fleet.
- **Bookings and quotations** still pick and add cars; they need CRM for it.
- **`/fleet` redirects to `/crm`.** The Fleet screen, its drawer, new-vehicle
  form and `src/app/actions/fleet.ts` are deleted.
- **Old grants:** a business stored with `"fleet"` reads as having CRM
  (`normalizeModules`, `src/lib/data/businesses.ts`), everywhere grants are
  read, including the Text Blast sweep and the Owner Board. Saving a
  business's modules in Business Management writes the clean list. Nothing
  had to be migrated.
- **Roles:** Accounting and Service Advisor had Fleet and not CRM; both now
  have CRM in its place, so they keep seeing cars (and now the customer list).
- Checks: `roles:check` covers the new role lists and the Fleet-to-CRM
  reading; `sms:check` runs its sweep against a business stored with
  `"fleet"`; `fleet:check` and `crm:check` unchanged.

The notes below describe the two modules as they were built.

Both are optional modules, both are **outside the frozen acceptance checklist**
(it has no Fleet or CRM requirement; "fleet" appears only as an email category
in the five-email test), so treat them as agreed extras, not Stage 2 items.
AUTOBLITZ has both switched on; Northgate has neither.

The owner's definitions:

- **Fleet = customer vehicles**, not the shop's own. Plate, make, model, owner,
  service history and next service due by date and by km, whichever first.
  "Reminders" are a due list only (Overdue, Due in 30 days); nothing is sent.
- **CRM = Customer 360.** A customer list and profile: contact details, their
  vehicles, their bookings, booked value over twelve months, and recent emails
  from their address. No follow-up tasks or deals pipeline yet; both were
  offered and deferred.

One shared spine: `customers` (CU-…), owned by `src/lib/dal/customers.ts`.
Fleet creates owners through it; CRM lists and edits them. Vehicles (VH-…)
point at a customer; service records (SR-…) point at a vehicle.

How the pieces join:

- **Bookings carry `vehicleRef` and `customerRef`.** The New Booking form has a
  Vehicle picker (with Fleet) and a Customer record picker (with CRM: not
  linked, a new customer from the typed details, or an existing one). A
  booking for a car always belongs to the car's owner, enforced on the server.
- **History comes from bookings plus a manual log.** Completing a booking for a
  car writes one service line; reopening removes it; rescheduling moves it.
  Staff can log past or walk-in work with a km reading.
- **Old bookings are never matched to customers automatically.** Most of the
  17 on file are seed fixtures or tests; the booking drawer has a Link control.
- **Booked value is labelled as booked value,** not revenue, and leaves
  cancellations out, in line with the dashboard honesty rule.
- **Links:** booking drawer to the customer's profile (`/crm?customer=CU-…`),
  Fleet owner to the same, CRM vehicles to Fleet.

Checks: `npm run fleet:check` and `npm run crm:check` assert the due rules,
the phone/email match keys, monthly value bucketing, and the database
guarantees (one car per plate, one history line per booking), and create the
indexes on an existing database. They cannot reach the session-bound DAL, so
the flows themselves need the browser.

Left to do:

- **Browser verification of both modules has not been done yet.** It needs the
  developer signed in to the Browser pane; the checklist is in the plan
  (add a car, duplicate plate refused, log service, mileage cannot go backwards,
  complete and reopen a linked booking, duplicate customer warning, link an old
  booking, profile contents, Northgate locked).
- Follow-up tasks and a deals pipeline, if the owner wants them later.
- Money shows in pesos everywhere since 4 Oct 2026: `formatMoney` (`src/lib/format.ts`) is the
  house currency, `HOUSE_CURRENCY = "PHP"`. Only the Ads sample rows, which are USD, show `$`.

## Online booking page

Customers request an appointment at `/book/<link>` (for example
`/book/autoblitz`) and check on it at `/book/<link>/status`. The form follows
the design the owner supplied: name, mobile, how they heard about the shop;
make, model, plate, year; service, preferred date and time, notes. This is
outside the frozen acceptance checklist, like Fleet and CRM.

- **Switched on per business** in Business Management ("Online booking page"
  panel): off by default, needs the Bookings module, and asks before opening
  because it publishes a page anyone can reach.
- **Times:** Monday to Saturday, hourly starts 8:00 AM to 4:00 PM, up to 60
  days ahead, two bookings per slot at most, counting bookings staff make in
  the app. Asia/Manila throughout, built with a fixed +08:00 offset. The slot is
  re-counted on submit. Rules in `src/lib/booking-slots.ts`.
- **What arrives:** a Pending booking, "Website form", value 0,
  with an **Online** badge and a request block in the booking drawer (mobile,
  how they heard, vehicle as typed, code). Staff set value and duration
  with **Edit details** (the pen button; works on any booking), then use the
  request block to link or create the CRM customer and link or add the Fleet
  car. Matches by mobile and plate are offered first so nobody is added twice.
- **The customer's side:** a code like `AB7K-3Q9P` on success; with it and
  their mobile they see status, service, time and vehicle, nothing else.
- **Protections:** see "Two layers of route protection" in
  `DATABASE_AND_AUTH_doc.md` (explicit business resolution, honeypot, per-IP
  limits, same message for every failed lookup). Two submissions in the same
  instant can put one booking over a slot's capacity, since the local Mongo has
  no transactions; staff see and move it when confirming.
- **Check:** `npm run booking:check` (slot rules, codes, indexes, and, with the
  dev server running, that the page is public and the app is not).

Left to do: a public address. On this laptop the page is only reachable
through the cloudflared tunnel, whose address changes on every restart.

## Dashboard: full report

"View Full Report" on the dashboard's AI Insights card opens
`/dashboard/report?range=this-month|last-month|this-quarter`, for the range the
dashboard is showing. Built by `buildReport` (`src/lib/dal/report.ts`) from the
modules' own tenant-scoped reads; rendered by
`src/components/dashboard/report/`.

- **Sections:** financial overview (the four KPI tiles), booked revenue with a
  six-month table, bookings (by status, channel, top services and the count
  from the online booking page), ads, mail, inventory, fleet, customers. A module the
  business lacks has no section; an unconnected ad account or mailbox gets one
  line saying so, never sample rows.
- **No sample figures** since 4 Oct 2026: the report's tiles are the dashboard's
  real ones (see "Dashboard: real figures" at the end).
- **Ads cover the last 30 days,** whatever the report's period, because Meta
  reports rolling windows. The section says so and shows the last sync.
- **AI spend:** opening or reloading the report reads caches only. The longer
  summary (`src/lib/ai/report.ts`, kind `dashboard-report`) is written only by
  the "Write AI summary" button, through `generate()`, and cached on a hash of
  the real figures, so it is paid for once per set of numbers. No customer
  names, plates, phone numbers or email content are sent.
- **Print:** "Print or save PDF" uses the browser. Print rules in
  `src/styles/globals.css` drop the sidebar and top bar and let the page flow
  (the shell is otherwise a fixed-height scroll box).
- **Check:** `npm run report:check` (periods, booking sums, AI reply parsing).

The top bar's mail "Stale — last sync" pill was removed at the owner's request
(1 Oct 2026). The report's "Generated …" line and its ads and mail sync notes
are now where the dashboard side shows how current the data is; System Status
and the Ads screen still show their own.

## Bookings: calendar view

Bookings has a **List / Calendar** switch beside the search box
(`src/components/bookings/bookings-calendar.tsx`). The calendar is a month
grid, Sunday first: each day shows its first three bookings by start time with
a status dot (cancelled ones struck through, online requests marked), then
"+N more". Choosing a day lists all of its bookings beside the grid and offers
"New booking on this day", which opens the form on that date. Any booking opens
the same drawer as the list. The status chips and search narrow the calendar
too; the range picker is hidden there, because the month controls replace it,
and the stat tiles count the month shown.

Bookings are placed by `dateKey`, a calendar day the server stamps on each
booking next to its `day` and `time` strings (`dateKeyOf`,
`src/lib/booking-calendar.ts`), and the grid is built from keys alone, so the
server render and the browser agree whatever timezone either is in.
Check: `npm run calendar:check`.

## Bookings: codes, history and the day's list

- **Code:** every booking has one (`AB7K-3Q9P`), not only online requests.
  Bookings made before this are given theirs the first time the book is opened
  (`src/lib/dal/booking-codes.ts`); an online request keeps the code its
  customer already has. The public status page still answers online requests only.
- **Search** finds a booking by its code (dash optional, four characters or
  more) or its ref on any date and in any status.
- **History:** each change to a booking (made, status, moved, details, customer,
  vehicle, ad source) is written to `bookingEvents` with who and when, and shown
  in the booking drawer. It replaces the old Activity list, which was made up.
  Older bookings show only the date they were made, and say so.
- **Confirmed / booked** (the "0 / 7" tile, and each day's count in the
  calendar): confirmed appointments, in progress and completed included, over
  all of the day's appointments, pending ones included. Cancelled ones are in
  neither. It opens that day's bookings, each with its history.
- **No "Assigned to"** since 20 Dec 2026: gone from the list, calendar, drawer,
  Edit details and search. Names already saved stay on file (`staff`), unused.
- **Check:** `npm run calendar:check` (search), `npm run booking:check` (indexes).

## Text Blast: automatic service reminders by SMS

**Changed since:** Outbox is gone, messages can be timed, and written messages
go out through a dispatcher. See "Text Blast: one History, timed messages, lists
from a file" below.

A new optional module (`sms`, "Text Blast", `/text-blast`), outside the frozen
acceptance checklist like Fleet and CRM. **No SMS provider is connected. Not
one text has been sent to a phone.** The backend and the screen are built; the
provider's API is the remaining step.

What it does: each customer car gets one text when it falls due for service,
which is its last service plus its own interval (six months by default, the
same date Fleet shows). The owner chose **fully automatic** sending, so there
is no review step; the rules below are what keep that safe.

- **Off until switched on**, per business, on the Text Blast screen, with a
  confirmation. It needs Fleet.
- **One text per car per due date** (unique index on vehicle and due date), so
  the sweep can run any number of times.
- **No backlog blast:** only cars due within the last 30 days are texted on
  their own. Older ones show "Overdue, never reminded" with a Send reminder
  button.
- **Daytime only:** 9:00 AM to 6:00 PM, Asia/Manila.
- **Opt-out:** a Reminders on/off switch per customer, on this screen and in the
  CRM drawer. Off means the customer asked not to be texted.
- **Valid Philippine mobile only**; otherwise skipped with the reason shown.
- **Queue expires:** a text not sent within 14 days becomes Expired.

How it runs: `src/instrumentation.ts` starts a timer in the server process
(`src/lib/sms/timer.ts`) that every 15 minutes calls `runReminderSweep` for each
business with the module and the switch on. It logs
`[text-blast] reminder timer started` once at boot. On a host that does not keep
the server running, schedule `npm run sms:run` instead; it does the same pass.
The sweep is addressed by business id and uses no session
(`src/lib/dal/text-blast.ts`); the rules are pure, in `src/lib/text-blast.ts`.

The message is a template with `{name}`, `{vehicle}`, `{plate}`, `{due}`,
`{business}` and `{link}`. `{link}` is the public booking page and needs
`APP_PUBLIC_URL` set, because a timer has no request to read an address from.
The screen shows the character count and how many SMS parts each customer's
text takes, which is what a provider will bill.

**Connecting a provider later.** Only `src/lib/sms/provider.ts` changes:
`getSmsProvider()` returns an adapter with `send(to, body)` that reports
`{ ok: true, id }` only when the provider accepted the text, and
`{ ok: false, error }` otherwise. Credentials go in the environment. Before
switching it on for a real business: run `npm run sms:check` (it refuses to run
with a provider connected, so point it at a test configuration or adapt it),
send one text to the developer's own phone, and confirm with the owner that the
wording and the opt-out meet the local rules for commercial texts. From then on
each text costs money; the one-per-car-per-due-date rule and the segment count
are what bound it.

Not built: blasts to everyone on a fixed cycle, free-form campaigns, delivery
receipts, and replies (a customer texting STOP is not read; staff switch that
customer's Reminders off by hand).

**History tab.** Each send is recorded in `smsSends` (`SB-1001`): one press of
Send on New message, one reminder sent by hand, or one sweep run that wrote
texts. It keeps the message as written, who sent it (`sentBy`, null for the
sweep) and how many customers were left out; each text carries the send's ref
as `sendRef`. History lists sends newest first with their status counts, and
opening one loads its recipients on demand (`listSendRecipientsAction`). Texts
written before this have no `sendRef`; they are grouped by kind and the moment
they were written, shown as "Not recorded".

**AI suggestion on New message.** "Suggest" drafts a text from what is in the
Message box, steered by an optional line, the same way Mail suggests a reply:
on request only, through `generate` (kind `sms-draft`, `src/lib/ai/sms-draft.ts`),
shown beside the message with Use this, Edit and Dismiss. It is cleaned to
plain GSM text (`cleanSmsSuggestion`), may use only `{name}` and `{business}`,
and is refused past two SMS parts. Missing facts come back as `[date]`-style
blanks, and Send stays blocked until they are filled in.

Check: `npm run sms:check` (the rules, then the real sweep against a throwaway
business: off, night, one per car, queued and never sent, manual limits,
expiry, History, suggestion cleaning). With a Semaphore key in `.env.local` it
refuses to run; run it as `SEMAPHORE_API_KEY= npm run sms:check`.

## Quotations

An optional module (`quotes`, "Quotations", `/quotations`). It began outside
the first checklist; the Final Completion checklist (section 6) now makes it
**required**. It prints the shop's own quotation form as a PDF, emails it, and
drafts one from a photo. Granted to no business by default; an admin switches
it on in Business Management (AUTOBLITZ has it). The approval workflow, the
revisions and the job orders added in October are in "Quotation workflow"
below; this section is the document itself.

- **Data:** `quotations` (QT-…), `quotePriceItems` (the price list),
  `quotePhotos` (QP-…), all tenant-scoped through `src/lib/dal/quotations.ts`.
  The letterhead (logo, address, contact numbers, default notes, footer,
  markup) is `quotation` on the business record, edited from Settings on the
  Quotations screen. Bill To and the vehicle are copies, optionally linked to a
  CRM customer and a Fleet car, so editing a customer never changes a quotation
  already sent.
- **Totals are never stored.** `quoteTotals` (`src/lib/quotations.ts`) works
  them out from the lines everywhere: editor, list, PDF, email.
- **Cost and margin are internal.** Each line has an optional cost. **The unit
  price is always typed** (Dec 2026, the client's request): neither a cost nor
  the price list fills it in, on parts, labor or photo drafts. The markup (50%
  by default) only compares and prices on a click. The PDF component is never
  given costs, so it cannot print them.
- **Less on a part's cost** (`QuoteLine.costLess`, `LessInput`): the supplier's
  discount, pesos off each or a percentage. `costCents` stays the net cost, so
  everything that reads a cost is unchanged; `readNetCost` works it out and the
  server works it out again. **With Costing on, every part needs its cost
  before the quotation is given, emailed or recorded** (`uncostedCount`,
  `keepsCosting`; zero is allowed, for a part that cost nothing). Drafts save
  without. Ones sent before this rule can still become a job order; the cost is
  then added on the quotation before the part is ticked. The price list remembers it, and it goes with the
  job order (`quotedLess`) into the tick dialog and Costing.
- **Price list fills itself.** Saving a quotation upserts each priced line by
  its normalised wording; the description box suggests from it in the same
  list the customer box uses (`FloatingMatchList`, from two typed characters,
  drawn over the page so the table cannot cut it off), with the last price
  shown, not filled in. Photo
  lines are remembered only once a person saves the draft.
- **PDF:** `src/lib/quote-pdf.tsx` (`@react-pdf/renderer`, installed with
  `--legacy-peer-deps` because of the existing next-auth/nodemailer peer
  clash). Served by `/api/quotations/[ref]/pdf` for the preview and the
  download, and attached to the email, so all three are the same document.
  Built-in fonts: Latin-1 (Iñigo) prints, the peso sign does not, so amounts
  are plain numbers as on the paper form. A quotation with an unpriced line,
  or special pricing nobody approved, can be previewed but not downloaded or
  emailed. The form's **P.O.** column is a free-text box per line, kept
  because the paper form has it; it is not linked to Suppliers' purchase
  orders. The PDF prints "Rev 2" from the second revision and the Valid Until
  date in the row under Technician. `?rev=N` prints an earlier revision.
- **Signatures (11 Nov 2026):** each of the six boxes at the foot of the form
  prints a name, and beside it that person's signature image when one is
  saved. Service Advisor and Assigned Technician are the names on the
  quotation; Accounting, Head Technician and Manager are set once in Settings
  ("Signed by"); the customer's box prints their name and is signed by hand.
  Signatures are kept in Settings → Signatures (name plus image, up to 20, on
  the business record as `quotation.signers`), each saved the moment it is
  added, replaced or removed. The browser turns the uploaded photo into a
  trimmed PNG of the ink alone (`signatureImage`, `src/lib/image-resize.ts`:
  the paper made transparent from its own brightness). A box finds its
  signature by name, ignoring case, spacing and full stops (`signatureBoxes`,
  `signerFor` in `src/lib/quotations.ts`); the editor suggests the names that
  have one. Signatures print on every PDF made, including drafts and earlier
  revisions shown again. `quote:check` covers the matching and the boxes.
- **Email:** through the business's connected mailbox; `sendMail` now takes
  attachments. A person checks the address, subject and message and presses
  Send; the quotation is marked Sent only after SMTP accepts it. Gmail keeps
  the copy in its Sent folder; AEGIS does not add it to the Mail screen.
- **From a photo:** one vision call per upload (`src/lib/ai/quote-photo.ts`,
  kind `quote-photo`), classifying the photo (written estimate, supplier
  document, vehicle, other) and extracting lines. Prices come from the photo
  only; the price list (matched on the server, never sent to the model) gives
  units and costs, and the rest stay unpriced. A vehicle photo
  gives at most eight suggestions and the model may not price them. Every
  line is tagged with its source in the editor, and the photo sits beside
  the draft. A plate or phone links to an existing car or customer; nothing
  is created.
- **Photo spend:** the browser shrinks to about 1400px JPEG under 1 MB; the
  cache key is the photo's SHA-256, so a re-upload is free; at most
  `OPENAI_QUOTE_PHOTOS_PER_DAY` (10) billed reads per business per day; no
  reading once 80% of the monthly budget is used, keeping the rest for mail.
  The model is `OPENAI_MODEL_VISION` (default `gpt-4.1-mini`) because
  gpt-4o-mini bills an image at about 33 times its tokens (about 25,000 a
  photo). **Not yet run against the real API**: check the first call's
  input tokens on System Status before relying on the estimate of about
  2,500 per photo.
- **Privacy:** a photo of a written estimate may show a customer's name and
  phone, and it goes to OpenAI with the image. That is inherent to the feature
  and differs from the dashboard report, which sends no customer details.

Check: `npm run quote:check` (the owner's sample totals, markup, rounding,
typed amounts, price-list matching, photo reply validation and draft pricing
order, indexes and the price list's one-entry-per-wording rule).

Left to do: a first real photo read; VAT other than the printed "zero rated"
note, if the owner wants it; asking the owner what the shop writes in the
P.O. column.

## Inventory: stock batches (Suppliers & Costing, step 1)

Part of the Suppliers, Purchase Orders and Costing work the owner asked for
(3 Oct 2026), outside the frozen checklist. Steps still to come: suppliers and
the price book, record-only purchase orders and receiving, receipt photos,
quotation costing and low stock to draft POs.

- **Every stock in opens a batch** (`stockBatches`, BT-…): quantity received,
  quantity left, unit cost, supplier, delivery note, the movement that opened
  it. Goods received carries the cost paid; a customer return (whose amount is
  a credit, a price) and internal moves come in at the item's average.
- **A person chooses which batch a stock out uses (20 Dec 2026).** The owner
  did not want the oldest used by itself. With one batch on hand it is used;
  with more, `planDraw` refuses until they are picked (`StockPick[]`), and
  never tops up from a batch nobody chose. Chosen in three places: the
  quotation line (`batchRef`), **Choose stock** on the job order
  (`take-stock-modal.tsx`, which can mix batches), and the Stock Out dialog,
  which starts on the By PO row it was opened from. All use
  `stockChoices` / `StockPicker`, newest first. The movement stores which
  batches and at what cost (`batches`, `costCents`). The item's guarded
  `onHand` is still what stops two picks taking the last unit; the batches
  have their own guards, and a lost race puts back what was taken and asks
  again.
- **The item is the total:** on hand is the level, value is summed batch by
  batch, `unitCostCents` is now the weighted average (refreshed after every
  movement). The drawer shows the batches, newest first.
- **Existing stock converts itself:** the first read or write of a
  business's Inventory gives each stocked item without batches one opening
  batch (ref `OPEN-<sku>`, insert-only, so repeating it is harmless). Re-seeding
  deletes the seeded items' batches so they are rebuilt at the seeded levels.
- **Stock value changes** when this lands: it was on hand times a cost that
  never moved; it is now the batches' own costs.
- **PO No. on goods bought (10 Nov 2026):** a Goods received stock in must
  carry the shop's PO No. from the paper PO booklet (`poNumber`, free text,
  30 characters, e.g. "37345" or "37339-40", as in the owner's COSTING
  RECORDS sheet). It is stored on the movement and on the batch it opens, and
  shown in the item drawer. The Inventory dialog will not submit without it;
  the Suppliers receive form asks for it too, required when the goods go into
  stock and optional on a cost-only receipt, and passes it to every batch
  the receipt opens. Transfers, returns and count corrections carry none.
  The rule is `requiresPoNumber` / `poNumberProblem` in `src/lib/inventory.ts`,
  checked in the actions and again in `receiveGoods`. Older movements,
  batches and receipts simply have none. It is not linked to AEGIS purchase
  orders (PO-…), which stay record-only.
- **PO No. column on the Inventory list:** each item shows where its stock
  on hand was bought (`poStock`, units left per PO, oldest first, built in
  `batchStats` from the open batches; `groupPoStock` and `poColumn` in
  `src/lib/inventory.ts`). The column shows the earliest PO on the shelf,
  "+N" for other POs still on the shelf, and the full list with units left on
  hover. Stock with no PO reads "No PO" rather than being hidden. On a phone
  the PO goes on the line under the item name. Search matches PO numbers.
  That is now the **By item** view; the list opens **By PO**.
- **By PO (the default list):** one row per delivery still on the shelf, PO
  No. first, then item (SKU · supplier · invoice), received, left of
  received, the lot's own unit cost and value, and the item's status. Rows
  are grouped by PO, newest PO first and items A to Z within it; a PO's
  number is bold on its first row and greyed on the rows under it. Then
  stock with no PO, then items with nothing on hand (PO "—"), so an empty
  item stays in sight for reordering. Search finds rows by PO No., invoice,
  supplier or item, so a PO shows only its own lines. Status chips count
  rows. Built in the browser from the batches the page already loads
  (`poLines`, `filterPoLines` in `src/lib/inventory.ts`;
  `src/components/inventory/po-lines-list.tsx`). On a phone a row is PO,
  item (left/received and value first) and status; tapping it opens the item.
- **No SKU on screen (10 Nov 2026):** the shop does not use SKUs, so none is
  shown: not in either Inventory list, the item panel, the stock dialog, the
  Suppliers drawer and comparison, or the dashboard report. The SKU stays as
  the internal key every link uses, and typing one in search still works.
- **Today filter:** a Today chip beside the status chips. By PO it keeps the
  deliveries received today; by item, the items that moved in or out today
  (`receivedToday`, `movedToday`). The period picker also offers Today, for
  the movements tile. "Today" is the local day of the page's server time.
- **Sample stock from the costing sheet:** `npm run inventory:sample --
  --confirm --backup=<file.json> [--business=BIZ-1001]` clears a business's
  inventory items, moves, batches, inventory ledger entries, receipts,
  purchase orders and price book (writing them all to the backup first), then
  loads 14 parts from the owner's October 2026 COSTING RECORDS: real
  suppliers, PO booklet and invoice numbers, jobs by DR No. drawing oldest
  batch first and priced at the 50% markup. Oil filter C-110 holds stock from
  three POs and Gasket all has opening stock with no PO, to show the column.
  Local databases only. Supplier records and finance bills are kept; a bill
  made from a deleted receipt keeps its `receiptRef`. Run on the dev database
  10 Nov 2026 for AUTOBLITZ. Re-running `scripts/seed.ts` brings back its own
  fixture items (SKU-44xx to 48xx) beside these.

Check: `npm run supplier:check` (oldest-first maths, value, incoming cost,
indexes, a repeated conversion, a batch that cannot be over-drawn, and a
read-only report of any item whose level disagrees with its batches).

## Suppliers and the price book (Suppliers & Costing, step 2)

A new optional module (`suppliers`, "Suppliers", `/suppliers`), granted to no
business by default. Tabs: Suppliers, Compare costs, Cost changes.

- **Suppliers** (`suppliers`, SP-…): contact, phone, email, terms, usual
  delivery days, notes. One record per name (unique `nameKey`). A supplier no
  longer used is set aside, never deleted, so its history stays.
- **Price book** (`supplierItems`, SI-…): each part as one supplier sells it,
  in their wording, at their latest cost, optionally linked to an Inventory
  item. One entry per wording per supplier. **Every cost is written through
  `recordCost`** (`src/lib/dal/suppliers.ts`), which also writes the history
  line (`supplierCosts`) when the cost changed; purchases and receipt photos
  will call the same function.
- **Comparison** groups entries by Inventory item, or by wording when
  unlinked, cheapest first, and marks the **planning cost**: the preferred
  supplier's, else the most recently confirmed (`planningCost`,
  `src/lib/suppliers.ts`). Quotation costing will use that, not the cheapest.
  Costs older than 90 days are flagged.
- **From Inventory**: the supplier names typed on Inventory items can be made
  into supplier records after a person ticks them, optionally putting each
  supplier's items into its price book at the current average cost
  (source "inventory").
- Money on these screens is pesos (`formatPeso`).

Check: `npm run supplier:check` now also covers name matching, comparison
grouping, the planning cost, and the unique name and wording indexes.

## Quotation costing (Suppliers & Costing, pulled forward)

Quotation part lines now take their cost from what the part costs today.

- **Sources** (`listCostSources`, `src/lib/dal/quote-costing.ts`), built per
  editor load from the modules the business has: a part with stock on hand
  costs the **batch chosen on the line** (`costNow`; empty until one is
  chosen when there are several), and its supplier fills the line's supplier
  box. The P.O. box is left to the person: a PO there means it was bought for
  the job, which Costing counts; otherwise the supplier
  **planning cost** (preferred, else most recently confirmed). Each source
  carries every wording the part is known by, Inventory name and supplier
  wordings, so a receipt's "Inj. washer" finds Inventory's "Injector washer".
- **In the editor** (`quote-lines.tsx`): typing or picking a part fills the
  cost, says where it came from ("Cost: Supplier A · Oct 02, 2026"), and links
  the line to the Inventory item (`sku`). It never fills in the price. It replaces a cost remembered from an old quotation but never one
  typed by hand. The description box also offers stocked and supplier parts
  never quoted before.
- **Warnings:** a line whose cost on record has risen above its own cost shows
  the markup now against the markup it was priced at, with "Use this cost"
  and "Price at 50%" buttons; neither applies without a click. A line with no
  cost is told when one is on record.
- **Photo drafts** run the same rules on the server (`applyCostSources`) after
  the photo and the price list; they fill costs, never prices.
- Labor is never costed this way. The PDF and the email never show costs.

Check: `npm run quote:check` covers wording and plural matching, the risen-cost
markups, and draft costing.

## Purchase orders and receiving (Suppliers & Costing, step 3)

Two more tabs on Suppliers (Purchase orders, Receipts) and four routes:
`/suppliers/orders/new`, `/suppliers/orders/[ref]`, `/suppliers/receive`
(`?po=PO-…` to receive against an order), `/suppliers/receipts/[ref]`.

- **Orders are record-only** (`purchaseOrders`, PO-…): Draft → Ordered (how
  it was placed, when, expected delivery) → Partly received → Received, or
  Cancelled. AEGIS never contacts a supplier. Lines take whole units and an
  expected cost from the supplier's price book. Lines can change until the
  first delivery; after that the order is the record. An order nothing has
  arrived against can be cancelled; a partly received one is closed short.
- **Receipts** (`receipts`, GR-…), with or without an order. Posting each
  line calls `recordStockMove` (Goods received, which opens the batch at the
  cost paid, supplier and "GR-… · No. … · PO-…" as the delivery note), adds to
  the order line's received quantity (`$inc` by line id), and calls
  `recordCost` (price book and history). A line with no Inventory link
  creates the item on first receipt. Without the Inventory module a receipt
  records costs only.
- **Safe to repeat:** each line records its movement as soon as it is in
  stock, and a receipt left in "Posting" shows **Finish posting**, which skips
  posted lines. A short lock stops two requests posting one receipt at once.
- **Checks before writing:** the supplier matches the order, the order is
  ordered and open, nothing arrives beyond what is outstanding, and a supplier
  receipt number already recorded asks for confirmation.
- **Variance:** each receipt line shows actual against expected cost (from
  the order, or the price book without one), and the receipt the total.
- **Low stock → draft orders:** items at or below their reorder point, back
  up to target less what is already on open orders, one draft per supplier
  (preferred, else most recently costed, skipping suppliers no longer used).
  Items with no supplier are listed with the reason.

Check: `npm run supplier:check` now also covers order status, outstanding
quantities, variance, restock planning, the per-line received update and the
posting lock.

## Meta to Bookings (final acceptance checklist, 4 Oct 2026)

Built against `AEGIS_Meta_to_Bookings_Final_Acceptance_Checklist.Nicole.pdf`.
The checklist freezes scope: finish attribution, booking control, reporting and
production readiness only, and add nothing unrelated before acceptance.
(Quotations and Suppliers were built before it arrived; they are optional
modules granted to no business and change nothing here.)

- **Messenger inbox** (`/bookings/messenger`, a button on Bookings once a Page is
  connected): the stored chats, read only, with the ad and campaign each started
  from. **Create booking request** opens the New Booking form; the server reads
  the chat itself (`findConversation`) and copies its campaign onto the booking
  as `source` with `origin: "messenger"`, plus `messengerPsid`. Nothing the
  browser sends can set that credit. No AI is involved, by the owner's choice.
- **One request per chat:** the create action refuses a second booking for a
  chat unless staff tick "this is a separate booking" (`anotherFromChat`).
- **Locked attribution:** the webhook writes a chat's ad once
  (`storeMessage`); a booking's Messenger credit cannot be changed
  (`setManualSource` refuses it). Proven by `npm run messenger:simulate`.
- **Manual fallback:** an Ad source picker on the New Booking form and in the
  booking drawer, for calls, walk-ins and untracked messages, listing only real
  synced campaigns. A manual credit can be corrected.
- **Request vs confirmed:** a request is a Pending booking. Only Confirmed, In
  progress and Completed count as Confirmed Bookings (`CONFIRMED_STATUSES`,
  `src/lib/bookings.ts`); Pending and Cancelled never do.
- **Ads screen, "Ads to bookings" panel** (`campaign-funnel.tsx`, maths in
  `src/lib/ad-funnel.ts`): per campaign Spend, Conversations (Meta's messaging
  conversations started, only for campaigns optimised for them, otherwise "—"),
  Cost per Conversation, Confirmed Bookings, Cost per Booking, Conversation →
  Booking %. One window for all of them, Meta's own (`windowForRange`), printed
  as exact dates ("Sep 4 – Oct 3, 2026"). Bookings count on the day they were
  made. Clicking a campaign lists the bookings behind its number, counted and
  not, with AEGIS's own received-chat count for audit. At most one flag per
  campaign: spending with no bookings, cost per booking 1.5× the average, weak
  conversion, or clearly cheaper than average. Confirmed bookings from no ad are
  stated apart. Webhook and token details stay off this screen (they are in
  Business Management).
- **Bookings, booked vs served:** the Today tile reads served / booked; each
  calendar day shows "2/5 served"; the selected day shows Booked, Served, To
  serve, with cancellations left out of Booked and named separately.

Checks: `npm run attribution:check` (the checklist's own example, ₱288 per
booking and 8.4%, confirmed-only counting, windows and dates, flags, and the
real queries), `npm run calendar:check` (booked and served),
`npm run messenger:simulate` (signature, idempotency, locked credit).

**Not code, and still open for the PASS gate** (owner and developer actions):
- **Meta production approval.** Real customers' Messenger events only arrive
  once the app has the needed permissions approved in App Review; until then
  only people with a role on the app are delivered. Business verification is
  still blocked by the business having no internet domain.
- **Permanent webhook address.** The callback is still the temporary
  cloudflared tunnel. It must move to the production AEGIS address and survive
  restarts, which needs the production deployment.
- **The end-to-end acceptance test** (section 6) on a real or approved ad entry
  point, which depends on both of the above.

## Dashboard: real figures (4 Oct 2026)

The DEMO DATA tiles and cards are gone; every figure is read from the
business's records by `loadDashboard` (`src/lib/dal/dashboard.ts`), maths in
`src/lib/dashboard.ts`. `src/lib/data/dashboard.ts` holds only the range names.

- **Revenue:** the ledger, as before.
- **Expenses (purchases):** what was paid for goods received: every
  goods-received stock movement (typed into Inventory or posted from a supplier
  receipt) plus cost-only receipts for businesses without Inventory. Wages, rent
  and other running costs are not recorded anywhere in AEGIS, so they are not in
  it, and the label says purchases.
- **Revenue − purchases:** the two subtracted month by month. Named for what it
  is rather than "net profit", for the same reason.
- **Quoted:** quotation totals by quotation date, or **Stock value** for a
  business without Quotations. The old Total Balance tile is gone: AEGIS has no
  bank or cash account to read a balance from.
- **Bookings card:** bookings scheduled in the range, cancellations left out,
  by channel.
- **Ads Summary:** the connected Meta account's last 30 days (spend,
  conversations, confirmed bookings, cost per booking), labelled as such; a
  line saying none is connected otherwise.
- **Alerts:** worked out from the modules: urgent unread mail, bookings to
  confirm, stock at reorder point, cars overdue, supplier costs up in 30 days,
  late deliveries, draft quotations with unpriced lines. At most five, most
  pressing first; "Nothing needs attention" when empty.
- **Email "Awaiting reply":** messages the AI marked as needing action with no
  reply sent from AEGIS (a reply sent straight from Gmail is not seen).
- **AI Insights fallback** no longer shows invented commentary.

Check: `npm run report:check` covers purchases, net, the tile set, bookings by
channel and awaiting reply. It found and fixed a real fault: two buckets for
one month (purchases and cost-only receipts) were replaced instead of added.

## Quotation workflow (Final Completion checklist, section 6, 15 Oct 2026)

Everything section 6 asks for, on top of the document described under
"Quotations". Pure rules in `src/lib/quotations.ts`; data in
`src/lib/dal/quotations.ts`; actions in `src/app/actions/quotations.ts`.

- **The order of things:** booking (the appointment) → quotation (after the
  car is looked at) → customer approval → job order. The booking link is
  optional, so a walk-in or a price asked over the phone is quoted with no
  booking. A booking cannot be made from an approved quotation; that was
  discussed and left out as new scope.
- **Link to a booking:** a Booking picker in the editor (non-cancelled
  bookings from the last 120 days) fills in the customer and car where empty.
  The booking drawer lists its quotations and has "+ New quotation", which
  opens `/quotations/new?booking=BK-…` already filled in.
- **Statuses:** Draft, Sent, Approved, Partially Approved, Declined are
  stored. **Expired is never stored:** a Sent quotation past its
  `validUntil` reads as Expired (`effectiveStatus`). Validity defaults to the
  quote date plus Settings' "Valid for (days)" (30), editable per quotation.
  Sent means emailed from AEGIS, or "Mark as given" (printed, shown, sent
  from a phone).
- **Margin:** the editor's Totals panel shows the customer total and, in a
  grey "Internal · never printed" box, cost and gross profit with margin %.
  Margin % is profit over what the costed lines sell for, both after the
  discount (`quoteTotals().marginPercent`).
- **Discounts and special pricing:** a discount needs a written reason. A
  discount, or any line priced below its cost, is **special pricing** and
  needs an administrator's approval before the quotation can be emailed,
  downloaded or marked as given. The approval is stored with a key of the
  exact figures (`specialPricingKey`): change the discount or a below-cost
  line and it lapses; edit an ordinary line and it stands. Members can type a
  discount but not approve one.
- **Customer approval:** "Record answer" takes the outcome, the date and time
  (Manila), who answered, how, a note, and for a partial approval the lines
  agreed and the discount on them (never more than quoted). The approved
  amount is worked out on the server. "Undo" clears an answer recorded by
  mistake while no job order exists.
- **Who did what:** `preparedBy` (name at the time), the pricing approver,
  and who recorded the answer are stored. Every save, discount change,
  approval, send, answer and conversion is a line in `quoteEvents`
  (append-only), shown under History.
- **Revisions:** a Draft is edited in place, each save logged. Once a
  quotation has left the shop (any status but Draft), saving a change first
  copies the version the customer holds into `quotationRevisions` (written
  once; a unique index refuses a racing second save), then carries on as the
  next revision, a Draft again, with the answer and sent details cleared. Old
  revisions keep their own PDF. Only a first draft never sent can be deleted.
  Once a job order exists the quotation is locked.
- **The editor's layout:** one progress strip under the title (Draft → Sent →
  Customer answer → Job order) shows each step and the one next button;
  History is folded away at the bottom.

## Job orders and bookings (15 Oct 2026)

`jobOrders` (JO-…), made only from an approved quotation with **Make job
order**; there is no other way to create one. List: Quotations → Job orders
tab; page: `/quotations/jobs/[ref]`. Data in `src/lib/dal/job-orders.ts`; the
booking rules are pure, in `src/lib/job-orders.ts`.

- **What carries over:** the approved lines only, the approved discount and
  the customer-approved total, fixed at conversion, plus who approved and
  when. Each line keeps its quoted cost and an empty `actualCostCents`, and
  the job order has an empty `invoiceRef`, for Quoted Cost → Actual Cost →
  Invoice → Actual Gross Profit later.
- **One per quotation:** a unique index on `quotationRef`; a second click or a
  retry returns the first job order.
- **No duplicate revenue:** a job order posts nothing to the ledger. The sale
  stays the booking's single ledger entry: converting a quotation linked to a
  booking sets that booking's value to the approved amount (through
  `updateBookingDetails`, which upserts the same entry). A job order with no
  booking records no sale; invoicing will.
- **One job, tracked once:** the booking owns the appointment (Pending →
  Confirmed); once it has a job order, the job order owns the work (Open → In
  progress → Completed) and the booking follows: starting the job order makes
  the booking In progress, completing it makes it Completed (which writes the
  Fleet service line as before), reopening or going back to Open moves the
  booking back. Work cannot start on a booking still Pending. A booking with
  open work cannot be cancelled from Bookings; cancelling the job order
  leaves the booking Confirmed for staff to decide. With several job orders,
  the booking is Completed only when every one still standing is. In the
  drawer, Start/Complete becomes "Work on JO-…". `setBookingStatusAction`
  now returns refusals instead of throwing, because Next hides thrown
  messages in production.

Check: `npm run quote:check` covers margin %, special pricing keys, validity
and Expired, partial approval, Manila times, the booking sync rules, and the
unique indexes on revisions and job orders.

## Owner text alerts (15 Oct 2026)

Short SMS to the business's own people, set per business in Business
Management → **Owner text alerts**. **Outside the frozen checklist: needs the
owner's approval.** **No SMS provider is connected, so no alert has reached a
phone**; each is recorded as "Not sent". Connecting one is
`src/lib/sms/provider.ts`, the same single file Text Blast waits on.

- **Settings** (`ownerAlerts` on the business record): on/off, up to three
  named Philippine mobiles, which kinds, and a daily limit (20).
- **Kinds:** quotation sent / approved / partly approved / declined; approval
  needed (a member saved special pricing; an admin saving it is not texted);
  new bookings from the online booking page or a Messenger chat (staff-typed
  bookings are not); job order completed or cancelled. Hooks are in the
  quotation, booking and public booking actions.
- **Cost bounds:** one text per event per person (unique index on business,
  event key and number, written before sending); one GSM part at most
  (`fitSms` swaps the peso sign, dots and curly quotes, drops emoji, and cuts
  rather than splits); the daily limit, past which alerts are Skipped; and an
  alert recorded while no provider is connected is never sent later, so
  connecting one does not release a backlog.
- **Never in the way:** a failed alert is logged and the action that raised it
  carries on. The public booking page has no session, so it uses
  `notifyOwnerFor(businessId, …)`; the rest use `notifyOwner`.
- Data in `src/lib/dal/owner-alerts.ts` (`ownerAlerts`), wording in
  `src/lib/owner-alerts.ts`, panel `src/components/admin/owner-alerts-panel.tsx`.

Check: `npm run alerts:check` (every message one plain SMS part, the
character swaps, cutting, the mobile rule, and one text per event per person).

## Ask AEGIS (15 Oct 2026)

A floating bubble, bottom right on every signed-in screen, where staff ask
questions in plain words ("which quotations are waiting for an answer?").
**Outside the frozen checklist: needs the owner's approval.** Shown only when
`OPENAI_API_KEY` is set.

- **Actions, each confirmed.** Asked to do something, it proposes it as a
  card; nothing changes until the person presses Confirm, except `open`
  (go to a record or screen). Kinds: booking status, draft a quotation (saved
  as a Draft, lines tagged as suggested, never sent), mark a quotation as
  given, record a full approval or a decline, approve special pricing
  (administrators only), make a job order, move a job order. Each proposal
  is checked against the record as it is now and its card is written from
  that record, not from the model's words (`src/lib/dal/ask-actions.ts`).
  Confirm runs `runAskProposalAction` (`src/app/actions/ask.ts`), which calls
  the very server action the screen's own button uses, so every permission
  and rule applies unchanged. Not offered: sending email, partial approvals,
  editing prices; the assistant opens the screen for those instead. While an
  action runs, the bubble goes to the record, shows each step with a spinner
  then a check, refreshes the page, and a soft glow pulses round the screen.
  Every proposal and every confirmed run is logged in `askLog`.
- **Reads** go through the same tenant-scoped DAL functions the screens use
  (`src/lib/dal/ask-data.ts`). Tools: bookings,
  quotations, job orders, ads (the same `loadCampaignFunnel` the Ads screen now
  uses), money (the dashboard figures), inventory, customers and cars, service
  due, mail, and an app guide. A tool for a module the business lacks is not
  offered.
- **Two calls through `generate`** (`src/lib/ai/ask.ts`): a plan (fast model:
  which tools, which period, status or search; it sees no records) and an
  answer from what the tools returned. Figures reach the model already
  formatted, so it copies rather than calculates; it is told to say when the
  data does not hold the answer. Refs like QT-1004 in an answer become links.
- **Cost:** both steps cached (the same question over the same records is
  free); at most 60 questions per business per day (`OPENAI_ASK_PER_DAY`);
  paused at 75% of the monthly token budget, keeping the rest for mail triage;
  tool output cut to about 14,000 characters. Usage shows on System Status as
  "Ask AEGIS".
- **Privacy:** customer names, plates and amounts are sent to OpenAI when a
  question needs them; phone numbers and email addresses are not. Every
  question is logged in `askLog` with who asked, the tools used and the answer.
- **Not yet asked a real question** at the time of writing; the first one
  should be checked against the screen it describes.

Check: `npm run ask:check` (Manila periods, plan checking, ref links, the
index).

## Finance (16 Oct 2026, phase 1 of 9)

**12 Nov 2026: documents on Money In/Out, and a clearer account history.**

- **Money in / out** has an "Attach documents" field (photos or PDFs, up to 6)
  as well as the scan box; each is attached to the record the entry makes, as
  it is saved (the invoice for a sale, the bill for an expense, else the
  payment). A failed attachment has its own toast naming the record to attach
  it from.
- **The account drawer's history** (`AccountHistory`,
  `src/components/finance/account-history.tsx`, built by `loadAccountHistory`
  in `src/lib/dal/finance-accounts.ts`, only for the open account) is newest
  first. Each line shows what it was (Sale, Expense, Collection, Bill payment,
  Transfer in/out, Owner's money, Count adjustment…), with whom, its reference
  and fee, a link to its invoice or bill, the signed amount and the balance
  after it, who recorded it and when (the payment's `createdBy`, `createdAt`),
  and its documents (its own and its invoice's or bill's), each opening in a
  new tab. Any line can take a new document (Attach), which goes on its
  invoice or bill when it has one. Lines without a document say so. Void stays
  on transfers and adjustments, for administrators.

Built against the owner's *AEGIS Finance Reporting Checklist* (frozen
specification, printed): a Monthly Income Report and a Financial Standing
Report, kept separate, generated automatically after each month, archived with
revisions, every figure traceable. An optional module (`finance`, "Finance",
icon `wallet`), granted to no business, with no screen yet (no `href`, so it
shows as a module stub).

Decided with the developer on 16 Oct 2026:

- **Sales are invoices** (INV-…), by invoice date, made from a completed job
  order or typed in; a cash sale is an invoice paid at once. Unpaid invoices
  are AR. The old `transactions` ledger is not a source: it counts Pending
  bookings, and `revenueByMonth` groups by UTC month, so a sale before 8 AM on
  the 1st lands in the previous month.
- **Costs are bills** (BL-…), by bill date, in the nine categories of the
  spec. Parts count when bought (a bill from a supplier receipt), not when
  used. Unpaid bills are AP.
- **Payments** (PY-…) move account balances and settle invoices and bills; they
  are never income or expense. Transfers between own accounts are two legs.
- **A passbook is a bank account,** a kind of `bank`; a unique `accountKey`
  (institution plus number) stops one account being entered twice.
- **The month closes automatically on the 1st** (Manila) as Revision 1; later
  entries dated in a closed month need an admin-approved correction, which
  makes the next revision.
- **Members enter, admins own:** the owner screen, corrections and
  reconciliation differences are for administrators.
- Assumed until told otherwise: critical overdue AP is more than 30 days past
  due; AR ages from the invoice date, so 90+ starts on day 91.

Phase 1 (done): types (`src/types/finance.ts`), Manila periods
(`src/lib/finance-periods.ts`), the pure rules (`src/lib/finance.ts`: income,
standing, drill-down rows, aging, the 90+ control, AP groups, reconciliation,
report titles), indexes (`src/lib/data/finance.ts`, also created by the seed).
Check: `npm run finance:check` (the spec's September example, a hand total,
the independent position, no double-counted passbook, AP not yet due, aging,
the 90+ control, AP groups, Manila month turnover, and the unique indexes).

Phase 2 (built, checked in the browser on AUTOBLITZ on 16 Oct 2026, which now
has the Finance module): `/finance`, the Accounts screen. Browser-checked:
add cash and bank accounts, a passbook for the same BDO number typed
differently refused, a transfer too large refused, a transfer recorded, a count
with a difference shown on the screen and the dashboard, a short explanation
refused, explaining with and without adjusting the book, setting aside a
non-empty account refused, voiding a transfer. The test records (MA-1001,
MA-1002, PY-1001, PY-1002, RC-1001, RC-1002 and their nine audit lines) were
deleted afterwards at the developer's request, so AUTOBLITZ's Finance is empty
and the next account it gets will be MA-1001 again. The
shared `Modal` (`form-kit.tsx`) moved from z-60 to z-80 so it opens above side
drawers; before that, any form-kit modal opened from a drawer (including
Suppliers' Edit details) sat behind it. Data in `src/lib/dal/finance-accounts.ts` (accounts, transfers, counts)
and `src/lib/dal/finance.ts` (collections, `financeEvents` audit log); actions
in `src/app/actions/finance.ts`; screen in `src/components/finance/`.

- **Accounts** (MA-…): cash, bank account, passbook, e-wallet, each with an
  opening balance as of a day. A bank, passbook or e-wallet needs its number:
  it is hashed with the bank into `accountKey` (unique index) and only the last
  four digits are kept, so the same account cannot be entered twice, as a bank
  account and again as a passbook. Balances are never stored; each is opening
  plus payments since, and the drawer lists those rows with their total.
  The opening balance is fixed once money has moved or the account was
  counted. An account is set aside only when empty.
- **Transfers** are one payment (PY-…) out of one account and into another
  (`toAccountRef`), not two legs, since the local Mongo has no transactions.
  Refused if it would take the source below zero on that day or any later day
  (`lowestBalance`). Transfers and adjustments can be voided (kept, with the
  reason) unless that would leave an account below zero.
- **Counts** (RC-…): a cash count or passbook/statement balance for a day,
  entered blind (the form does not show the book figure). The server records
  the book for that day and the difference. A difference stays open, on the
  Finance screen and as a dashboard alert, until an administrator explains it,
  optionally adjusting the book by an `other` payment that moves the balance
  only and is never income or expense.
- **Members enter, admins own:** anyone with the module records transfers and
  counts; accounts, voids and resolving differences are for administrators.

Phase 3 (built, checked in the browser on AUTOBLITZ on 17 Oct 2026): the
**Payables** tab (`/finance?tab=payables`), bills and Accounts Payable. Data in
`src/lib/dal/finance-bills.ts`; rules (`termsDays`, `billInputProblem`,
`billPaymentProblem`, `billPayState`) in `src/lib/finance.ts`; screen in
`src/components/finance/payables-panel.tsx`, `bill-modal.tsx`,
`bill-drawer.tsx`, `pay-bill-modal.tsx`. The Finance page now has tabs
(`finance-workspace.tsx`); the old Accounts content is `accounts-panel.tsx`.

- **Bills** (BL-…): payee, optional supplier link, invoice/reference,
  invoice date (the month the cost belongs to), due date, amount, one of the
  nine categories, responsible person, remarks. Paid, outstanding and status
  are worked out from payments, never stored. A bill can be entered as
  already paid (a cash expense); the payment is checked before the bill is
  written, so a refused payment never leaves an unpaid bill behind.
- **From a supplier receipt:** posted receipts with no bill are listed (and
  warned about on the tab), and "Make bill" fills in the supplier, receipt
  number, date, total, category Parts / Materials, and the due date from the
  supplier's terms when they read as days ("30 days", "Cash"). One live bill
  per receipt (unique index); voiding a bill moves its link to
  `voidedReceiptRef` so the receipt can be billed again.
- **Payments** (PY-…, kind `bill`): full or part, never more than is owed,
  never before the bill or in the future, never taking the account below
  zero on any later day. Amount, date and category lock once anything is
  paid. Voiding a payment or a bill is for administrators and keeps the
  record with its reason; a bill with payments must have them voided first.
- **The AP screen** lists every outstanding bill, due or not, grouped Critical
  overdue (over 30 days), Overdue, Due today, Due within 7 days, Due within 30
  days, Due later, with all twelve columns the spec asks for; Paid and Void
  are filters.
- **Dashboard alerts:** overdue bills and bills due within 7 days, with the
  amounts, beside the count-difference alert.

Browser-checked: three bills landing in Critical overdue, Due within 7 days
and Due later; an overpayment refused; a part payment; the locked fields
(now greyed out); a bill entered as paid, and one refused for taking cash
below zero with nothing written; the receipt prefill (opened, not saved);
both dashboard alerts; voiding a payment then its bill; the cash account
showing the bill payment by payee. The test records (MA-1001, BL-1001 to
BL-1004, PY-1001, PY-1002 and nine audit lines) were deleted afterwards at the
developer's request; AUTOBLITZ's Finance is empty again. The four real posted
supplier receipts (GR-1001 to GR-1004) still have no bill.

Phase 4 (built, checked in the browser on AUTOBLITZ on 18 Oct 2026): the
**Receivables** tab (`/finance?tab=receivables`), invoices and Accounts
Receivable. Data in `src/lib/dal/finance-invoices.ts`; rules
(`nextInvoiceNumber`, `invoiceInputProblem`, `collectionProblem`, `isOver90`,
`followUpProblems`) in `src/lib/finance.ts`; screen in
`receivables-panel.tsx`, `invoice-modal.tsx`, `invoice-drawer.tsx`,
`collect-modal.tsx`. Tabs are now Accounts, Receivables, Payables.

- **Invoices** (INV-…): customer or company (optionally a CRM customer),
  invoice number (unique; the next one is suggested, keeping prefix and
  width), invoice date (the month the sale belongs to), due date (quick
  buttons: on receipt, 15, 30 days), amount. Collected, outstanding, days
  outstanding and aging are worked out, never stored. A cash sale is an
  invoice collected in full when issued, checked before anything is written.
- **From a completed job order:** completed job orders with no live invoice
  are listed and warned about; "Invoice" fills in who is billed (company, else
  name), the CRM link and the customer-approved total, and writes the job
  order's `invoiceRef`. One live invoice per job order; voiding the invoice
  frees the job order (`voidedJobOrderRef`) and clears its `invoiceRef`.
- **Collections** (PY-…, kind `collection`): into an account, full or part,
  never more than is owed, never before the invoice or in the future.
  Amount and invoice date lock once anything is collected. Voids are for
  administrators and keep the record and reason.
- **Follow-up** on every invoice: remarks, responsible person, next follow-up
  date, last and next action, saved from the drawer and logged in the
  invoice's History (`financeEvents`, shown in the drawer). **Over 90 days**
  (day 91 on) the 90+ day control applies: reason unpaid, detailed remarks
  (30 characters at least, vague phrases such as "not yet paid" refused),
  responsible person, last action, next action and a next follow-up date
  not in the past are all required, or the save is refused on the client and
  the server. Until met, the invoice is marked "Needs follow-up", counted on
  the tab, and named on the dashboard.
- **The AR screen** groups outstanding invoices 90+, 61-90, 31-60, 0-30 days
  with all twelve columns the spec asks for; Collected and Void are filters.
- **Dashboard alert:** receivables over 90 days, with the amount and how many
  lack the required follow-up.

Browser-checked: a 0-30 and a 90+ invoice; the 90+ one flagged until a
proper follow-up was saved, "Not yet paid" refused; a cash sale; a duplicate
number refused with nothing collected; a part collection and an
overcollection refused; the job order prefill (opened, not saved); the
dashboard alert; voiding a collection then its invoice. The test records
(MA-1001, INV-1001 to INV-1003, PY-1001, PY-1002 and eleven audit lines) were
deleted afterwards at the developer's request; no job order was touched.
AUTOBLITZ's three completed job orders (JO-1001 to JO-1003) still have no
invoice.

Phase 5 (built, checked in the browser on AUTOBLITZ on 18 Oct 2026): the
owner's screens, live. Three tabs for **administrators only**, before the
working tabs: **Overview** (the default for an administrator; a member's
default is Accounts and a member asking for an owner tab gets Accounts),
**Income** and **Standing**. Tab list in `src/lib/finance-tabs.ts` (a plain
module: the page is a server component and a "use client" file's exports
reach it only as references, which broke the page once). Data in
`src/lib/dal/finance-reports.ts` (`loadOverview`, `loadIncome`,
`loadStanding`, all `requireAdmin`); screens `overview-panel.tsx`,
`income-panel.tsx`, `standing-panel.tsx`, `drill-down.tsx`.

- **Overview:** Net income this month so far, Current financial position,
  Cash + Bank/Passbook (+ E-wallets when there are any), Total AR, Total AP;
  then "Needs attention", critical items only: receivables over 90 days, ones
  missing the required follow-up, overdue bills, bills due within 7 days,
  count differences, completed job orders not invoiced, supplier receipts not
  billed. Each opens the tab where it is dealt with. "Nothing needs
  attention" when empty.
- **Income (Report A, live):** a month at a time (earlier / later, back to the
  first dated record), Sales, Costs & Expenses, Net Income, Net Margin and the
  nine-line breakdown. Only invoices and bills dated in the month; no balance
  of any kind. The running month is labelled as still changing.
- **Standing (Report B, live):** as of the end of any day up to today. Cash,
  Bank accounts and Passbook accounts as separate lines (they add up to
  Bank/Passbook once; `standingFigures` now returns `bankAccounts` and
  `passbooks` too), E-wallets, AR, AP, the position with its formula; then
  AR 90+, overdue AP, AP due within 7 days and unexplained count
  differences for the same day (`standingAttention`, pure, so the month-end
  close can freeze it), and the owner-attention items (today only).
- **Drill-down:** every figure opens the records behind it, grouped and signed
  for derived figures (net income, position), each row linking to its
  invoice, bill or account, with a footer that says the rows add up to the
  figure shown, or says in red that they do not. `SourceRow` now carries
  `accountRef` for account rows.

Browser-checked on a seeded TEST copy of the specification's September 2026
example: the Income tab showed Sales 2,800,000, Costs 1,950,000, Net Income
850,000, Net Margin 30.4% (acceptance test 1); Standing on Sep 30 showed
170,000 + 1,200,000 + 50,000 + 10,000 + 1,320,000 - 570,000 = 2,180,000, the
same as worked by hand (acceptance test 2); the Overview's five figures and
seven alerts matched a hand calculation for Oct 18; drill-downs for the
position (20 records) and net income (9 records) added up to the figure
shown; a drill-down row opened its invoice. Not browser-checked: the member
view of the tabs, as no member account was signed in. The seed was inserted
by a scratch script straight into the database, so those records had no
audit lines; it and the TEST records were removed afterwards.

Phase 6 (built, checked on AUTOBLITZ on 18 Oct 2026): the **month-end close**,
frozen reports with revisions, their PDFs, and the **Reports** tab
(administrators; since Dec 2026 a part of Standing, see "Saved reports" below). Close in `src/lib/dal/finance-close.ts`; records read by
business id in `src/lib/dal/finance-books.ts` (no session, so the timer and
the command line can use it; screens pass their verified session's id);
PDFs in `src/lib/finance-pdf.ts`; timer `src/lib/finance-timer.ts`, started
from `src/instrumentation.ts`; route `/api/finance/reports/pdf`; screens
`saved-reports.tsx`, `frozen-report.tsx`, `official-notice.tsx`.

- **The close:** every 30 minutes the server's timer (and `npm run
  finance:close`, for a host that does not keep the server running) writes
  Revision 1 of the Monthly Income Report and the Financial Standing Report,
  two separate documents, for every month that has ended (Manila midnight)
  and has none, from the first month any record is dated in. A server that
  was down catches up. Idempotent: a unique index on each revision, and a
  second run writes nothing. "Make any reports due" on the Reports tab runs
  it at once for the business.
- **Frozen:** a revision stores its figures with their rows, the attention
  items, the account names and the business name, and is never updated. Its
  drill-down opens the rows it was made from, not today's records.
- **PDFs:** made from the same frozen document and stored with the revision
  (`financeReportFiles`). Black and white, "PHP 1,234.00" (no peso glyph in
  the built-in fonts), formulas, the breakdown, balances by account, and the
  records behind every total. Written with `createElement`, not JSX, so Node
  can load it for the command line; react-pdf still cannot render under the
  command line's `react-server` condition, so a revision frozen there gets
  its PDF from the frozen document the first time it is opened, and keeps it.
  Inside Next (the timer, the button, a revision) PDFs are made at once.
- **Corrections (a change from the Phase 1 plan, which said entries in a closed
  month would be held):** entries, edits and voids dated in a closed month
  save normally and change the live tabs, but never a frozen report.
  `incomeChanges` / `standingChanges` compare each month's current revision
  with the records, record by record (the standing exceptions are left out,
  so explaining an old count does not flag a month). A month that differs is
  flagged on the Overview ("changes waiting for review", the spec's
  unreviewed items needing owner action), on its live Income or Standing tab,
  and on the Reports tab, where an administrator reviews exactly what was
  added, removed or changed and issues the next revision with a reason (15
  characters at least). Revision N stays as it was, viewable with its PDF.
  If the owner would rather block back-dating outright, that is a further
  change.

Browser-checked on seeded TEST data: `npm run finance:close` closed July,
August and September (July because a test invoice was dated Jul 1) and wrote
nothing on a second run; the archive matched the live figures (September net
income 850,000, position 2,180,000); both September PDFs were correct and
separate; a late September bill entered after the close flagged the month on
the Overview, the Income tab and the Reports tab; the review listed exactly
the added bill; a too-short reason was refused; Revision 2 (net income
800,000) was issued with its PDF showing the correction; Revision 1 still
showed 850,000 and its drill-down still listed the original six bills. The
in-server timer itself was not seen firing: the dev server was started before
it was added, so it starts on the next restart (look for "[finance] month-end
close timer started" in the log). The TEST records, the seven report
revisions, their three PDFs and the eight audit lines were deleted afterwards
at the developer's request; AUTOBLITZ has no finance records or reports.
Once real records are entered, the timer's first pass closes every ended
month from the first one they are dated in.

Phase 7 (built, checked on AUTOBLITZ on 18 Oct 2026): the **year-end
reports**. Once a year's December has closed, the same close (timer, `npm run
finance:close`, "Make any reports due") writes Revision 1 of the **Annual
Income Report** and the **Year-End Financial Standing** for it, after the
months and as two separate documents with their PDFs; a year is caught up
like a month (`yearsToClose`). Corrections, revisions, the frozen viewer and
the archive work exactly as for months.

- **Annual Income Report** (`annualIncomeFigures`): total annual sales and
  costs, annual net income and margin, net income for each month January to
  December, and the annual total for each of the nine categories. The year
  and the months come from one calculation (`incomeOver`, shared with the
  monthly report), so the twelve months add up to the year and each equals
  its monthly report; `finance:check` asserts both.
- **Year-End Financial Standing:** the standing figures and exceptions at the
  end of 31 December (cash, bank accounts, passbooks, e-wallets, AR, AP, the
  position, AR 90+, overdue AP, AP due within 7 days, differences).
- Periods are "2026" for a year and "2026-09" for a month throughout
  (`isYearKey`, `periodLabel`, `periodEnd` in `finance-periods.ts`); the
  archive lists a year's pair above its December, labelled "2026 year-end".
- A late entry dated in a closed year flags that year's annual income report
  and its December; an unpaid one also flags every standing report from that
  month-end onwards, each to be revised on its own. A "revise every affected
  report at once" action would save the owner clicks, if wanted.

Browser-checked on seeded TEST data dated in late 2025: the button closed
September 2025 to September 2026 and the 2025 year-end pair (28 reports, all
with PDFs, none for 2026's year-end); the Annual Income Report showed sales
840,000, costs 400,000, net 440,000, margin 52.4%, months Sep 40,000, Nov
200,000, Dec 200,000, as worked by hand; the Year-End Financial Standing
showed position 960,000 (cash 220,000, bank 250,000, AR 540,000, AP 50,000,
AR 90+ 40,000, overdue AP 50,000); both PDFs were correct; a late December
2025 bill flagged December, the annual income report and the later standing
reports but no 2026 income report; Revision 2 of the annual report (net
430,000) was issued with Revision 1 kept. All TEST records, the 29 report
revisions, their PDFs and the audit lines were deleted afterwards at the
developer's request; AUTOBLITZ has no finance data.

Phase 8 (built, checked on AUTOBLITZ on 18 Oct 2026, with two real model
calls): an **AI summary of a frozen report**, in the report viewer on the
Reports tab. Rules and the number guard in `src/lib/finance-summary.ts`
(pure, tested by `finance:check`); the model call in
`src/lib/ai/finance-summary.ts` (kind `finance-summary`, "Finance report
summaries" on System Status); action `summarizeReportAction`; screen
`report-summary.tsx`.

- **Spend:** written only when an administrator presses "Write AI summary",
  never by opening, closing or revising a report. Through `generate()`, so
  the cache, the monthly budget and the usage log apply. Cached against a hash
  of the revision's figures, which never change: at most one paid call per
  revision (per prompt version); opening a report reads the cache only. Input
  is totals only (no names, payees or single records), about 420 to 470 tokens
  in and 120 to 130 out in the two test calls; output capped at 400.
- **Never inventing figures (the specification's rule):** the model is told to
  copy figures exactly and calculate nothing, and `inventedNumbers` rejects
  any answer containing a number the frozen figures do not contain (commas,
  decimals and the peso sign are normalised, so "PHP 850,000" matches
  "850,000.00"). A rejected answer is not shown and not cached; the person is
  told why. Limit: a made-up sum that happens to equal another figure in the
  report would pass the number check; the prompt forbids sums.
- **Separate from the record:** the summary is labelled as written by AI,
  shown beside the frozen figures, never stored on the revision and never in
  its PDF.

Browser-checked: September's income report had no summary and offered the
button; the first answer quoted every figure exactly but repeated itself, so
the prompt was revised (version 2) to make the points add the largest
categories; the second answer passed the check and was cached; reopening the
report showed it with no button and no new call. The TEST data, its six
report revisions and PDFs, and the cached summary were deleted afterwards at
the developer's request; the two usage-log lines are kept as real spend.

Phase 9 (19 Oct 2026): the **acceptance run**. All eight tests of the
specification's section 9 passed on TEST data, checked against an
independent script that totals the raw records; the close timer was seen
generating the reports and PDFs on its own after a server start. The record
of each test, a coverage table for sections 1 to 8, and the open items are in
`FINANCE_ACCEPTANCE.md`. The TEST data was removed afterwards.

Open after the acceptance run (see `FINANCE_ACCEPTANCE.md`): the main
Dashboard's Revenue and Expenses tiles still read the booking ledger, not
Finance (planned in Phase 1, not built); one late unpaid entry flags every
later standing report, each revised on its own; the member view of Finance
has not been browser-tested; production needs a long-running server or a
scheduled `npm run finance:close`.

## Ads: Today and Yesterday (19 Oct 2026)

**13 Nov 2026:** the Ads screen opens on **Today** (`SCREEN_DEFAULT_RANGE` in
`src/app/(app)/ads/page.tsx`; `DEFAULT_AD_RANGE` stays 30 days for the stored
flat figures and the dashboard card). Ads to bookings and the Amount spent
tile show centavos, as the AI does. The AI **Daily report** no longer types
figures: it writes slots (`{spend}`, `{results}`, `{costPerResult}`,
`{c:<campaign id>.costPerResult}`…) and the server fills them from the last
sync every time it is shown (`fillSlots`, `parseReport` in
`src/lib/ads-report-slots.ts`; a reply with a typed-out amount is refused), so
its numbers always match the screen. The wording is still written at most
hourly (prompt version 3); the footnote says the figures are live.
`ads:check` covers it. The 30-day commentary is unchanged: it is keyed on its
exact figures and rewritten when they change.

The Ads range picker now offers **Today** and **Yesterday** before 7 days,
30 days and Maximum. They are Meta's own `today` and `yesterday` presets:
single days in the ad account's time zone (Asia/Manila for AUTOBLITZ).
`windowForRange` (`src/lib/meta/ranges.ts`) gives the same day to the
"Ads to bookings" panel, so spend and confirmed bookings cover one day, printed
as "Oct 19, 2026". Ask AEGIS's ads tool uses them for "today" and the new
"yesterday" period; the Dashboard's Ads Summary stays on 30 days.

- **Sync cost.** Five ranges × three levels is fifteen insight calls plus three
  for structure, 18 GETs a sync. Previously 13: the separate account-level
  "today spend" call is gone, because the pacing bar now sums today's campaign
  rows (`spendOfDay`). On the live account that sum matched Meta's account
  figure exactly (₱727.69).
- **Which day the figures are for.** Each sync stores `adSync.days`: the day
  its Today and Yesterday figures cover and how many objects showed delivery.
  `dayFigures` compares that with the day each range means now. A sync from
  yesterday does not count as today: the screen shows "—" (never ₱0) with
  "AEGIS has not read today (Oct 19, 2026) from Meta yet", and the pacing bar
  says "Not read since today began". A day with no delivery reported reads
  "Meta has not reported anything for today … yet". The funnel still counts
  that day's confirmed bookings but leaves spend and cost per booking unknown.
- **Delivery, not rows.** Asking for the `results` field makes Meta return a
  row for every object, spent or not (139 for a day the account ran 8), so
  "reported" means spend or impressions on at least one object (`readOfDay`).

Checks: `npm run ads:check` (Manila day windows, a 23-hour DST day, stale and
unreported days, the funnel without Meta's figures; with `-- BIZ-1001` it
prints each campaign's today and yesterday from the live account).
Browser-checked on AUTOBLITZ on 19 Oct 2026: Today ₱730 / 21 conversations,
Yesterday ₱988 / 38, both matching Meta's account totals.

## Job orders take their parts from stock (18 Nov 2026)

Quotation → Inventory → costing, as the owner asked. Decided with the
developer: stock leaves when the **job order is made** (the customer has
approved), never while quoting, since quotations are revised, declined or
left unanswered.

- **When:** `convertToJobOrderAction`, with Inventory on, calls
  `takeJobStock` (`src/lib/dal/job-orders.ts`). Every approved part line
  linked to an Inventory item (`sku`, set when the editor fills the cost from
  stock or a linked supplier entry) is taken through `recordStockMove` with
  the new reason **Used on job order** (`documentRef` the JO), from the batch
  chosen on the quotation. With several on hand and none chosen, or too few
  left of it, the part waits and the job order asks. Choosing another batch on
  the quotation later swaps the stock (`keepsStock`). It posts nothing to the ledger: the sale is the booking's.
- **On the line:** `stock` (movement, quantity, batches drawn, their cost,
  when). That cost is the line's actual cost. The old empty
  `actualCostCents` is gone (old documents still carry `null`, unread).
- **Short of stock, or fractions:** the line stays "Not taken from stock
  yet" with the reason, and the job order shows **Take from stock**
  (`takeJobStockAction`) for when the goods arrive. Inventory counts whole
  units, so 4.5 L is refused rather than rounded. The same button takes stock
  for job orders made before this.
- **Cancel:** `setJobOrderStatus` → `returnJobOrderStock` → `returnJobStock`
  (`src/lib/dal/inventory.ts`) puts the units back **into the batches they
  came from** (same PO, same cost) with a **Returned from job order**
  movement; a batch no longer on file is replaced by one `job-return` batch at
  the cost taken. A cancelled job still holding stock shows **Put back in
  stock**.
- **Never twice:** each line is claimed on the job order (`stockClaimAt`,
  stale after 2 minutes; `returnMoveRef: "returning"`) before its stock
  moves. The two new reasons are `jobOnly` and refused by the stock dialog.
- **Costing on the job order** (internal): a Cost column per line (stock
  cost, "+₱20 vs quoted", or the quoted cost labelled "quoted"), and Quoted
  vs Actual cost and profit. Actual uses stock cost where taken and quoted
  cost elsewhere (`jobOrderCosting`, `src/lib/job-orders.ts`).

Check: `npm run quote:check` (which lines are taken, whole units, quoted vs
actual, returned stock). Browser-checked on AUTOBLITZ 18 Nov 2026: JO-1001
took Oil Filter × 3 (₱600, PO 1200) by the button; test QT-1002 / JO-1002
took Wiper blade × 2 on conversion and gave both back to batch
OPEN-SKU-4610 on cancel.

## No customer-answer step; scanned paper job orders (20 Nov 2026)

Owner's choices, outside the frozen checklist (section 6 asked for recorded
customer approval; the owner should sign this off).

- **No Record answer.** Quotations go Draft → Sent → Job order. Making the
  job order records a full approval by the Bill To name (`convertToJobOrder`,
  method "Job order made"), and the owner's "approved" text alert fires then.
  Ask AEGIS lost `quote_answer`; its `make_job_order` takes a sent
  quotation. Answers recorded before (partial, declined) still count.
- **Scan = the paper job order.** "Scan a job order" on New quotation reads
  the photo as before and marks the quotation `paperJobOrder`. Its strip is
  Scanned → Job order and its one button is **Record job order**
  (`recordPaperJobOrderAction`): every line priced and special pricing
  approved, then marked given ("recorded as the paper job order") and made
  into the job order, parts taken from stock. The shop's own letterhead is
  not taken as the customer's company.
- **Side by side.** The scan sits left (sticky) of the quotation and the job
  order (`scan-beside.tsx`), a per-browser toggle, on by default. Job orders
  keep `photoRef`; older ones find it on their quotation.
- **Who a part was used for.** "Used on job order" / "Returned from job
  order" movements carry the customer and plate as `party`
  (`usedForLabel`). Inventory has a third view, **Used on jobs**
  (`listPartsUsedOnJobs`, read from job order lines so older jobs show too):
  part, customer and car, qty, cost from its batches, job order.
- **Scans tab** on Quotations (`listScans`): every scan with who and when,
  what the AI read, its quotation and job order, and the trail from scan to
  stock taken.

Browser-checked 20 Nov 2026 with a drawn job order (QP-1001 → QT-1009 →
JO-1007, wiper blade taken then put back on cancel); one real AI read.

**Job orders are records (20 Nov 2026, later).** No Start, Complete or
Reopen: the page shows Recorded or Cancelled (`jobOrderLabel`; older stored
statuses read as Recorded) and Cancel is the one change (`cancelJobOrder`,
parts back to stock). Bookings move themselves again (since 20 Dec 2026 they also follow the
quotation and job order, see "Quotations from bookings"); only cancelling one
under a recorded job order is refused (`bookingMoveRefusal`). Ask AEGIS can
only cancel a job order.

**The quotation stays editable after the job order** (until the job order
is cancelled). Saving (`reviseRecordedJob` in `src/lib/dal/quotations.ts`)
keeps the previous version as a revision, stays Approved for the whole new
version, needs every line priced, and approves new special pricing only for
someone who can (by saving). The job order then follows
(`syncJobOrderWithQuotation`): lines, discount, total, customer and car;
parts whose qty or item changed or that were removed go back to stock and
are taken again; the booking value follows. Every change, stock move and
cancel is written to `jobOrderEvents` and shown as the job order's
**History**. Browser-checked on QT-1008 / JO-1006: wiper added, then qty
1 → 2, then cancelled, stock back to its batch.

## Costing (30 Nov 2026)

Replaces the owner's COSTING RECORDS sheet: every part bought, whose car it
was for, and whether it was charged. Owner's choices: the **DR is the parts
charged to the customer** (so, in AEGIS, the job order's part lines), everyone
may see it, nothing is imported from the old sheet, and **making the job order
fills Costing by itself**. Outside the frozen checklist.

A new optional module (`costing`, `/costing`), in all four roles. It keeps
**no records of its own**: purchases are receipt lines, charges are job order
lines. Finance is unchanged (one bill per receipt).

- **Costing is only read: nothing is typed there.** Everything comes from the
  quotation and the job order. Making the job order puts its parts in Costing
  with car, customer, the quotation's **D.R. number**, and each line's **P.O.,
  supplier** (internal, `QuoteLine.supplier`, filled from the price book or
  typed) and **cost**. A part with a P.O. on the quotation counts as bought at
  the quotation's cost; one without is "Not bought yet" at its quoted cost; one
  taken from stock shows its batch's supplier, PO and cost. The job order
  follows later changes to the quotation (`syncJobOrderWithQuotation`,
  `quoteDrNumber`).
- **On the job order,** ticking a part asks for its supplier, PO and invoice
  (`check-modal.tsx`, `recordJobPurchase`), then records the purchase and ticks
  it; closing the dialog leaves it unticked. **Cost is never asked
  for there**: it is the quotation's, with its discount. A part quoted without
  one cannot be ticked; the dialog links to the quotation to add it, and the
  job order follows. A purchase that cost something else is corrected by
  clicking it afterwards. **The supplier may be left blank**: nothing is recorded as bought, and the part is costed on the day it is
  ticked. "Add supplier invoice" under the part enters it later. Ticked again,
  it shows what was entered, to be kept or changed (`savePurchaseDetails`:
  refused once billed, and a part sharing a receipt moves to one of its own).
  A part from stock asks too, starting on what its batch says
  (`saveStockPapers`): the papers are kept on its line (`stockPo`,
  `stockReceiptNo`, `supplierName`), nothing is recorded as bought again and its
  cost stays its batches'. Removing or moving a purchase unticks its part. There is no entry for parts the job order does not list, or labor sent
  out. It makes a supplier receipt (cost only,
  no stock), so the price book and Finance's unbilled receipts follow. A new
  supplier name is added; a part already entered is refused; a repeated invoice
  number is asked about. These actions need Quotations, not Costing.
- **Ticking a part costs it** (20 Dec 2026): parts are often ordered before the
  car arrives, so a ticked part with no supplier entered counts in Costing and
  Finance from the day it was ticked (`JobOrderLine.checkedOn`, source
  `checked`, "Checked"), at its quoted cost, with the job order still open.
  Unticking takes it out; its invoice entered later replaces it on the same day;
  finishing does not move it, unless the sale is dated earlier. Parts waiting
  for stock are still left out. Parts ticked before this have no `checkedOn` and
  count when the job is finished; ticking them again counts them that day. The
  DR No. is still only asked for when finishing.
- **Parts from Inventory count when used** (20 Dec 2026, the owner's choice): in
  Finance, stock is no cost while it is on the shelf, however it came in
  (received on Suppliers, put in on Inventory, opening stock). Each part counts
  in cost of sales as it is checked on a job order (or the job finished), at its
  batch's cost (`usedFromShelf`). What was stocked is marked `onShelf`:
  `settleCosts` counts neither it nor its bill, only what the bill says beyond
  it. A bill typed for a delivery put in on Inventory needs the same supplier
  and number to be matched, else it counts as well. Receipt lines with no batch
  (cost-only, and everything imported on 8 Dec) still count the day received; the
  same goods added to Inventory later would count again as used. Parts checked
  before the day was kept go by the day they left the shelf. **Not counted:**
  stock taken out with no job order (Picked for booking, Damaged / write-off).
  `/costing` still lists stock bought and used.
- **Finishing the job costs its other parts** (Dec 2026). Finishing sets
  `costedOn`, the sale's date, when the business has Costing. Every part with no
  purchase entered then counts in Costing and Finance as bought on that day
  (source `used`, "Job finished"), at its quoted cost. Voiding the
  sale takes them out; a supplier invoice entered later replaces the part, on
  the sale's day. Parts with an invoice still count on the day bought, and a
  P.O. on the quotation on the day the job order was made. Parts waiting for
  stock are left out (counted when stocked). Jobs finished before this have no
  `costedOn` and their reports did not change. The finish dialog names parts
  with no cost.
- **There is no cost box under each part** on the job order any more
  (`part-cost.tsx` removed); the discount is entered on the quotation.
- **Corrections:** clicking a purchase on the job order changes its cost, its
  job or DR line, or removes the entry (`removePurchase`), unless it is billed, in stock
  or on a PO.
- **Purchase orders are for stock and the shop** (`PurchasePurpose`, absent
  on older records, which read as stock). Only stock opens a batch
  (`goesToStock`); what never reaches a batch counts in the dashboard's
  expenses through `costOnlyReceiptTotals`.
- **The job's cost is read from receipts** each time (`listJobPurchases`,
  `withPurchases`), never copied onto the job order. One rule, `lineCost`:
  stock taken plus what was bought, else the cost typed on the checklist, else
  the quoted cost. With Costing on, the job order's checklist only ticks.
- **DR No.** on job orders (`drNos`, "5067-69" is spelled out by
  `parseDrNos`), from the quotation or written on the job order. On the job
  order one is only added once every part is ticked (`uncheckedParts`, refused
  in `setJobDrNos` too); the quotation's still comes across as it is.
- **Discounts** (`LineDiscount`: "22.32" off each, or "5%"): the unit cost is
  always net. **Part quantities** (4.5 L) are allowed on a job's parts; every
  line total goes through `lineTotal`. Stock stays whole units.
- **Screen:** Jobs (Not bought yet, Check, Done) and Records (the sheet's
  columns, by month, with where each cost came from; `recordsOfJob` builds the
  rows with no invoice of their own). Excel export by `src/lib/xlsx.ts`. There
  is no total of everything: a part bought for stock and used on a job is in
  both.
- **Sheets (30 Nov 2026):** a third tab shows and exports Costing over any days
  (366 at most) in the shop's own two layouts, the purchases spreadsheet and
  the paper Inventory form. Columns, filters and rows are in one pure file
  (`src/lib/costing-sheets.ts`) read by the screen, the Excel files
  (`costing-sheets-xlsx.ts`) and the PDFs (`costing-sheets-pdf.tsx`), served by
  `/api/costing/sheet`. Since 20 Dec 2026 Inventory's **Used on jobs** is on the
  same paper form (`InventoryForm`, `jobUsesShown`), over any days, with Print
  (a preview, then the printer; `/api/inventory/used`). Parts put back in stock
  are left off, and the cost is under the form, never printed. Purchases are what was bought: receipts, a PO No. on
  the quotation (dated when the job order was made), or a part used on a
  finished job (dated when finished); stock taken and parts only quoted are left out. The
  Inventory form is every stock movement; its plate and in-charge come from the
  job order's car and technician (or the booking's car). Movements do not
  record who took the part, so the rest is blank to sign.
- **Sample data (30 Nov 2026):** on the dev database, quotations, job orders,
  purchase orders, receipts and the price book were cleared at the developer's
  request and QT-1001 to QT-1004, JO-1001 to JO-1003 added ("Sample ..."
  customers). Invoices and bills kept, unlinked from what was removed. Full
  backup: `C:\Users\Njun\aegis-backups`.
- **Not built:** closing a Check with a reason, Summary, moving a job's part to
  the shelf.

Check: `npm run costing:check`. `npm run supplier:check` creates the two new
receipt indexes.

## Job orders and CRM (30 Nov 2026)

Making a job order (from an approved quotation, a scanned paper job order or
Ask AEGIS) links its customer in CRM, or adds one when nobody on file matches
(`src/lib/dal/job-customers.ts`). The link goes on the job order and its
quotation, both histories say so, and the toast gives the CU- ref.

- **Matching** (`matchJobCustomer`, `src/lib/crm.ts`): the staff booking's rule,
  the same name with the same phone or email; or the same name with a record
  tying them (the car's owner, the booking's customer, an earlier job on the
  plate); or the same name and company with no different phone or email. Never a
  name or a phone alone: those are named in the toast to look at.
- **Not added:** blank or stand-in names ("Walk-in", "N/A"), and businesses or
  roles without CRM. Older job orders are left alone (`customerCheck` absent).
- **Safe to repeat:** one at a time per business (`crmLocks`), and a customer
  keeps the job order that made it (`jobOrderRef`). If CRM cannot be written the
  job order stands; saving the quotation again retries.

Check: `npm run crm:check`.

## Finishing a job order (1 Dec 2026)

**Finish job order** (`finish-modal.tsx`, `src/lib/dal/job-finish.ts`) opens once
every part is ticked. It asks for the DR No. (filled in, can be changed, saved
on the job order), the date, the account (the one named "Daily Sales" first)
and the payment type and fee as Money In does; or that it is charged, with a due
date, which leaves it in Receivables. Remarks go on the daily sales sheet
(`salesNote`).

- **The sale, not the profit, goes into Finance:** an invoice for the approved
  total, numbered "DR 6842", collected the same day. Cost is already in Finance
  as bills. The dialog and the history show sale, cost and profit.
- A number is used once in Finance, so a DR covering two cars, or one whose sale
  was voided, adds the job order ("DR 6842 JO-1002"). `nextInvoiceNumber` skips
  DR numbers.
- **Finished (`Completed` with an `invoiceRef`) locks** the quotation, the DR No.,
  the ticks and cancelling; costs can still be corrected. Voiding the sale in
  Finance opens all of it again, and "Record its sale" redoes it.
- Recorded once: a claim (`finishClaimAt`) plus the unique `jobOrderRef` index.
  If it stops halfway, Finance lists it as an uninvoiced job.
- Needs Quotations and Finance. Texts the owner, as the alert already offered.
- **Not built:** a partial payment while finishing (charge it, then collect the
  part in Receivables).
- **Finance > Daily Sales** (`daily-sales-panel.tsx`, `src/lib/daily-sales.ts`)
  shows the shop's daily sales sheet, read only: each sale on its day (DR,
  customer / car / plate, payment type), paid that day beside charged, remarks in
  red, then the day's totals and the month to date. A charge paid later adds no
  row. Open to everyone with Finance.

## Spreadsheet import into production (8 Dec 2026)

At the owner's request, the shop's three workbooks were imported into
production AUTOBLITZ (BIZ-1001), after the 8 Dec wipe left it empty:
*PAYABLES ACCOUNT 2026*, *OTHERS COMPANY ACCOUNT RECEIVABLES* and *COSTING
RECORDS*, everything in them. This reverses Costing's earlier "nothing is
imported from the old sheet".

- **Written:** 61 suppliers (SP-1001…), 4,110 cost-only receipts with 6,387
  lines (GR-1001…, no stock moved), the price book built from them (3,014
  entries, 5,338 cost changes), 2,046 bills (BL-) with 1,824 payments, 918
  invoices (INV-) with 824 collections (PY-), document types for 50 clients,
  and audit lines. Open on import: AP ₱1,710,891.86 (225 bills), AR
  ₱2,322,075.18 (130 invoices), each supplier and customer equal to their
  sheet's balance. 1,601 bills carry `receiptRef` to the receipt with the same
  supplier and invoice number.
- **One account for all of it:** the sheets do not say which bank account a
  payment went through, so every payment and collection is on MA-1001
  "Imported from spreadsheets". It ends at ₱13,500,143.21 (₱20.97M in,
  ₱7.47M out) and so inflates Cash + Bank and the position on the Overview.
  The owner chose to leave it; a count in Finance > Accounts corrects it.
- **How rows were read:** a paid row (PAID, PDC, OFFSET, or a cheque or OR)
  is one payment of what it settled, dated its OR date, else cheque date, else
  the row's date; a 2307 amount goes on the collection (`form2307Cents`) and
  the invoice is settled gross. Summary sheets (AGING ACCOUNT, SUMMARY AR
  2026, SUMMARY ATHREN, summary athren, MA-A MONITORING) and the SUMIFRU
  in/out logs were not imported: they repeat rows already counted. MERL
  COLLANTES is one ₱102,800 bill with three instalments. Typos are fixed and
  noted on the record: future or wrong-century dates, text dates ("1010-26"),
  ROAN WEE's discount. Every record says which sheet and row it came from (a
  bill's remarks, an invoice's follow-up remarks, a payment's note, a receipt's
  notes, each line's `sheet.from`).
- **Costing:** imported lines have no job order, so `ReceiptLine.sheet`
  (`ReceiptLineSheet` in `src/types/purchasing.ts`) keeps the sheet's VEHICLE,
  CHARGE TO and DR #, and `toRecords` (`src/lib/dal/costing.ts`) shows them
  where a job order would. Purpose: STOCKING → stock, SHOP USE → shop, a line
  with no car, customer or DR → stock, anything else → job (no job order).
  The parts-charged and profit tiles count job orders only, so they stay ₱0
  for imported months.
- **Undo:** every record carries `importBatch: "sheets-2026-12-08"`. On the
  server, `/root/backups/aegis/import-2026-12-08/import.mjs` with `--undo`
  (and `--write` to act) removes exactly those records. The database before
  the import is `/root/backups/aegis/aegis-db-20261208-064953.archive.gz`.
  Month-end reports generated after the import are not tagged; remove those
  with the records if undoing.

## Loading on demand (8 Dec 2026)

After the import, pages sent every record they might ever show: Payables
2.6 MB, an account's drawer 2.2 MB (11.8 MB of HTML), Overview 0.8 MB, and
Finance report tabs took 3 to 5 s. Now each page sends what it shows and the
rest loads when asked for. Measured on a copy of production:

| Page | Before | After |
|---|---|---|
| Finance · Payables / Receivables | 2.6 MB / 1.75 MB | 44 KB / 40 KB |
| Finance · Overview / Standing | 0.79 MB / 0.77 MB | 38 KB / 46 KB |
| Finance · an account's history | 2.2 MB | 154 KB |
| A frozen Standing report | 1.2 MB | 75 KB |
| Suppliers (not the Price list) | 1.0 MB | 32 KB |
| Dashboard / Mail | 0.28 MB / 0.27 MB | 24 KB / 26 KB |

- **Money accounts** no longer carry their rows (`MoneyAccountSummary` has
  the balance only); they were on every Finance screen and every client page.
- **Figures** with more than 150 rows (`INLINE_ROWS`, `src/lib/figure-rows.ts`)
  are sent with `rows: []` and `later: { count, source, path }`; the drill-down
  fetches them with `figureRowsAction`. Use `rowCount(figure)` rather than
  `figure.rows.length` in client code. Pages apply `holdRows` before passing
  figures to a panel; server code always has the full rows.
- **Payables / Receivables tabs** get one line per client and the tile totals
  (`src/lib/finance-client-rows.ts`). Searching by a bill's or invoice's details
  runs on the server (`searchClientsAction`).
- **Account history** sends the newest 100 lines and the day/week/month
  totals (`historyView`); earlier lines and each period's lines come from
  `accountHistoryAction`.
- **Mail** is sent without bodies, attachments or links; a message's come from
  `GET /api/mail/message?id=` when opened (a route, not a server action, so it
  never queues behind marking the message read in Gmail). The dashboard gets
  only counts and the newest three headers.
- **Suppliers** sends parts only to the Price list tab (drawn 100 at a time)
  and to an open supplier's drawer (its parts and the same parts elsewhere);
  the tiles are counted on the server.
- **Client ledgers** (`/finance/payables/[client]`, `/receivables/[client]`)
  still receive every record, for their search and totals, but draw the newest
  200 lines until "Show all".
- **Server time:** Standing worked out what was settled on each invoice and
  bill by scanning every payment for each one; `settledByRef` indexes them
  once (535 ms to 11 ms). The report archive no longer reads the frozen
  `standing.bank` and exceptions it never compares.
- **Code:** each Finance tab is its own bundle (`src/components/finance/panels.tsx`,
  132 KB to under 26 KB for the page), and forms and drawers across the modules
  load the first time they are opened (`src/components/finance/lazy.tsx`, and
  `dynamic()` at the top of each workspace). `src/app/(app)/loading.tsx` shows
  a skeleton when moving between modules; changes within a page keep it on
  screen (the Finance tabs dim while the next one loads).

## Receipts that need no bill (8 Dec 2026)

A posted supplier receipt with no bill is listed in Payables as goods not yet
billed. Some never get one: paid in cash, billed on another record, or settled
before Payables was kept in AEGIS. Whoever keeps the books (`financeBooks`) can
now mark such a receipt **No bill needed** with a reason, from Payables →
"From a receipt" or the supplier's page. The reason, who and when show on the
receipt (`/suppliers/receipts/[ref]`), with **Needs a bill after all** to undo.

- **Data:** `receipts.noBill = { reason, by, at, batch? }`; set and cleared by
  `setReceiptNoBill` (`src/lib/dal/finance-bills.ts`), logged as
  `receipt.noBill` / `receipt.needsBill` in `financeEvents`. A receipt with a
  live bill cannot be marked.
- **Count:** `listUnbilledReceipts` now returns every unbilled receipt (it was
  the newest 200), so the warning count is the true one.
- **Imported receipts:** on production the receipts from the spreadsheet import
  were marked in bulk with `noBill.by = "Spreadsheet import"` and
  `noBill.batch = "nobill-2026-12-08"`, by these rules, in this order:
  1. the supplier has no bill at all (never on the PAYABLES ACCOUNT 2026
     sheet): taken as paid when bought;
  2. an unlinked bill of the same supplier for the same amount (±₱1) within 45
     days, each bill used once: "Billed on BL-…";
  3. dated before the month the sheet started tracking the supplier (the first
     bill month from which the supplier's next three receipt months all have
     bills): taken as settled then.

  What is left is the real gap: recent receipts from suppliers the sheet does
  track (SANDEN, ATHREN, SUPER AA, …). To take the whole batch off again:

  ```js
  // mongosh, database aegis
  db.receipts.updateMany({ businessId: "BIZ-1001", "noBill.batch": "nobill-2026-12-08" }, { $unset: { noBill: "" } })
  ```

## Import corrections and the 2026-only cut-over (8 Dec 2026)

**Corrections.** An audit of the spreadsheet import against the workbooks
found conversion errors. They were corrected on production the same day.
Every new or changed record carries `fixBatch: "fix-2026-12-08"`, and so do
its history entries in `financeEvents`. The corrections:

- Costing lines entered twice on the sheet were removed. One 200 L line was
  priced per drum instead of per litre.
- Lines typed with last year on the January and February sheets were re-dated.
- Receipts that merged two purchases under a reused invoice number were split.
- Bills were linked to their receipts where matching had failed on "DR#"/"SI#"
  prefixes or on a wrong year. Bills a year off were re-dated.
- In receivables, payments written on their own line under an invoice had been
  skipped. They were added, along with two invoices the import had missed.

The owner still has to decide on one invoice with a blank balance cell, a
supplier loan from the summary sheet, invoice due terms, and lines where
qty × price differs from the sheet's TOTAL.

**2026 only.** The owner then chose to keep the spreadsheets from 1 Jan 2026
on, because the 2026 sheets are far cleaner.

- **Kept as opening balances:** what was still owed on 1 Jan 2026 from earlier
  invoices and bills. Each keeps its own date, is marked `opening: true`,
  holds the amount owed then, and keeps its 2026 payments.
- **Removed:**
  - Receipts dated before 2026.
  - Invoices and bills settled before 2026, and payments made before 2026.
  - Price-book history before 2026.
  - Suppliers with nothing in 2026.
  - The history entries of all of these.
- **Bills that lost their receipt:** 2026 bills made from 2025 receipts say so
  in their remarks, and their receipt link is gone.
- **Reports:** the month and year reports frozen from the full import were
  deleted. The close writes them again from January 2026.
- **Code:** opening balances never count as sales or costs (`incomeOver` in
  `src/lib/finance.ts`) and never start the first reported month
  (`firstMonthOf` in `src/lib/dal/finance-books.ts`). This matches what the
  `opening` field always said.
- **Undo:** the server keeps a database backup from before each step, in the
  usual backup folder.

## Expenses, and Standing as a cash flow statement (14 Dec 2026)

Replaces what the sections above say about the Petty Cash tab and the live
Standing report. The owner's July 2026 spreadsheet is the model.

- **Expenses tab** (was Petty Cash; `?tab=petty` still lands there). Sub-tabs
  are Petty Cash, Costing, Through Check, Owner and Taxes (eFPS). Petty Cash is the cash box's sheet with its
  PDF; the others have the same Excel-style sheet (`expense-sheet.tsx`, shared
  look in `sheet-style.ts`), and "All" is the month by heading and line.
- **Parts ticked on a job order are not payables.** Ticking one still saves a
  supplier receipt, for the job's cost and the price book, but Payables no
  longer asks for a bill for it (`enteredOnJobOrder` in `src/lib/costing.ts`).
  Goods received on Suppliers are still billed.
- **Cost of sales is the costing sheet.** The owner asked for Costing to fill
  it by itself, so every purchase counts on the day bought, billed or not:
  supplier receipts' lines, a job order's parts with a PO No. but no invoice
  yet, its other parts on the day each was ticked, and the rest on the day the job was finished (`allPurchases`, `src/lib/purchase-records.ts`).
  Parts from Inventory count when checked, not when stocked; quoted ones are
  not bought.
  A bill for one of those purchases is what is owed, not a second cost:
  `settleCosts` (`src/lib/cost-of-sales.ts`) counts only what it says beyond
  the sheet. A bill is for a purchase when made from its receipt, when the
  receipt's "no bill needed" reason names it, or when supplier and invoice
  number match within 45 days. Payables and balances still use the full bill.
  A bill typed by hand with no invoice number cannot be matched and counts
  twice if its parts are also on a job order: make it from the job order
  (see "A supplier's bill from the job order").
- **Costing is inside Finance.** Its sheet moved to Expenses > Costing
  (`cost-sheet.tsx`, export `/api/finance/costing`), and the sidebar no longer
  lists it. Jobs, Records and the Inventory form stay at `/costing`, linked
  under the sheet and from each job order. The `costing` module still decides
  who sees those and how job orders ask for purchases.
- **On production** this raises past months' costs: receipts marked "no bill"
  by the import (paid when bought) were never expenses before. Reports already
  closed keep their figures and will show changes to review.
- **An expense is still a bill**, now with an optional `section` and `line`
  (`src/lib/expenses.ts`, pure). Bills saved before have neither:
  `placeExpense` works out where they go, so nothing was migrated. Correct on
  a bill moves it. The category stays, for the Income Report.
- **Financial Standing** is Sales - Expenses = Net Income, for a month, in the
  spreadsheet's layout. No receivables, payables or balances. It counts the
  Income Report's own rows (`incomeOver`), so both end on the same net income:
  by date, paid or not.
- **The layout is the sheet's, row for row** (20 Dec 2026, `statementBlocks`
  in `src/lib/expenses.ts`), on screen, in the PDF and for reports frozen
  earlier. SALES is one amount that opens its invoices. Then
  Purchases / cost of sales with no heading, then the green headings, Expenses
  thru check, Owner, eFPS and Petty cash, each with its lines and one total, all
  printed even when empty (0.00). "LESS: COST OF SALES" and "TOTAL" stay blank
  as on the owner's sheet, since purchases are already listed with the expenses.
  Pay saved under the old Payroll section prints as its four usual lines
  (`printedLine`), and its record keeps the text. Saved PDFs are not
  remade: a month already closed keeps the PDF it was made with.
- **Only cost of sales is outside the green headings** (later on 20 Dec 2026,
  as the owner asked): there is no Payroll or Bills & Others to pick. Add
  expense asks "What is it?" (typed, e.g. Salaries & wages) and "Goes under", a
  green heading or Costing, and the line prints there as typed. Costing left
  untyped is Purchases / cost of sales (mechanical). `categoryFor` reads the
  Income Report category from the line. Card and bank fees count under Expenses
  thru check. Expenses saved under the two old sections are not migrated:
  `openSection` puts them, and the same in frozen reports, under Expenses thru
  check, so no total or net income changes.
- **No Income tab.** Standing shows the same month and ends on the same net
  income, so `?tab=income` goes there. The Monthly Income Report is still made
  at each close and kept with the month's saved reports, with the nine
  categories and the margin.
- **No Reports tab.** A closed month's reports are under its statement on
  Standing ("Saved reports", `saved-reports.tsx`), and a year's under its
  December: view, PDF, earlier revisions, and the review of records changed
  since. It opens by itself when there is something to review. The close, the
  revisions and the PDFs work as before; `?tab=reports` goes to Standing.
- **Standing reports frozen before** are balances and receivables
  (`FinanceReportDocument.standing`); new ones freeze `statement`. Since 20 Dec
  2026 the old ones are kept in the database but shown nowhere
  (`isEarlierFormat`): Saved reports offers "Save report" for such a month
  instead, which issues the next revision as sales less expenses.
- **Overview and Owner Board** lead with net income. What is held, owed to and
  owed by the shop stays on Overview, marked as not part of it.
- **Not expenses:** transfers, owner's drawing, loan repayment and other money
  out only move a balance. If the statement should list one, add it on the
  Expenses tab, the one place a cost is entered: Money out on Accounts has no
  Expense choice and links there. The Expenses tab points out other money out in the month.

Check: `npm run finance:check` rebuilds the July 2026 sheet line by line:
expenses 1,500,689.06, net income 316,208.61.

## A supplier's bill from the job order (19 Dec 2026)

A bill typed into Payables with no invoice number could not be matched to
parts already ticked on a job order, so both counted. The job order now has
**Supplier bills** under its parts (`job-bills.tsx`, for anyone with Finance):
each supplier invoice with its bill and whether it is paid, or **Create bill**,
which opens the bill form filled in. It is optional: Payables still does not
ask for a bill for parts ticked on a job order.

- **One invoice, one bill.** Ticking parts saves a receipt each, so receipts
  with the same supplier and invoice number (within 45 days) go on one bill,
  other job orders' parts included. With no invoice number, only that job
  order's parts from the same supplier and PO go together (`jobBills`,
  `src/lib/cost-of-sales.ts`, pure).
- **Data:** `bills.moreReceiptRefs` holds the receipts after `receiptRef`.
  Absent on older bills, so nothing was migrated. `createBill` refuses a
  receipt already on a live bill or from another supplier.
- **Whether a purchase is billed** comes from `settleCosts` (`billedOn`), the
  same calculation the statement uses, so a bill typed by hand with the right
  number shows here too.
- **A billed part is locked** on the job order, as receipts with a bill always
  were, and stays so after the bill is voided.

Check: `npm run finance:check`.

## Moving an account's start earlier (20 Dec 2026)

An account refuses records dated before its opening day, and that day used to
be fixed once money had moved. Now Accounts > (account) > Edit can move it to
an earlier day, with the balance it had then, so older months can be entered
(`moveStart`, `src/lib/account-start.ts`).

- The balance it first started with is kept as `knownBalance` and stays true on
  its own day. What older records do not explain yet is one line on that day,
  "Older records not entered yet" (row kind `unentered`, worked out by
  `accountRows`, never stored), which goes as they are entered. So no balance,
  count or report from that day on changes.
- The start can go to any day on or before its first record, and back to the
  original one while nothing is recorded before that. Refused when it was
  counted on an older day, or when an older day would go below zero.
- Moving the start closes no month by itself (`firstMonthOf`); the first older
  record does, and that month's reports then show changes to review as the rest
  is entered.

## Quotations from bookings (20 Dec 2026)

Quotations > **From booking** lists the open bookings by day (today, coming up,
earlier; the last 120 days and ahead). Picking one opens a new quotation with
its customer, contact and car filled in. What was asked for is shown at the top
of the form, not typed into the labor. One already quoted
is under "Has a quotation" and opens that quotation; cancelled and completed
bookings are not listed. The booking drawer's "+ New quotation" goes to the
same form.

- **The booking follows the work:** quotation saved → Confirmed, job order made
  → In progress, job order finished → Completed (with several job orders, once
  all of them are). Rules in `src/lib/booking-flow.ts`, applied by
  `src/lib/dal/booking-flow.ts`, checked by `npm run quote:check`.
- **Forward only:** it never moves a booking back, nor out of Cancelled.
  Deleting the quotation, cancelling the job order or voiding the sale leaves
  the booking where it is; the first two add a note to its history. Staff can
  still move it by hand.
- **Nothing is sent to the customer** on a status change, but the public
  booking lookup shows the new status, and Ads counts it in Confirmed Bookings.
- **Bookings off, or a role without it** (Service Advisor): no From booking tab.
  For a role, a booking already on the quotation still follows; with the module
  off, nothing touches bookings.
- The service history gets one line per visit: the job order's, not the
  booking's as well.

## Expense entries: edit, delete, history, proof (22 Dec 2026)

Clicking an entry on any Expenses sheet opens it in a sidebar on the same page
(`?entry=BL-…`, or `PY-…` for a transfer): its details, supporting documents
and history, with Edit and Delete. It no longer goes to Payables. Purchases on
the Costing sheet still link to the job order or receipt they come from, the
place to change them.

- **Edit** (`updateExpense`) changes the bill and its payment together and needs
  a reason. An expense paid in one payment keeps that payment's number; its
  amount, date, account, voucher and fee follow. One paid in parts keeps its
  payments: the amount cannot go below what was paid.
- **Delete** (`deleteExpense`) voids the payments, then the bill. A reason is
  optional (`deleteReason`); voids elsewhere in Finance still need one.
  The money goes back to the account and the record is kept, marked Deleted.
- **Who:** owner, accounting and the AEGIS admin (`financeBooks`). Other
  Finance users can edit a paid expense's name, remarks and numbers, not its
  money, and cannot delete.
- **Expense history** (button on the tab, `?history=1`) is the latest 200 events
  of expenses, read from `financeEvents`. Nothing new is stored for it.
- **Proof:** Add expense and Edit take up to 10 photos or PDFs, attached after
  the expense is saved. If a file fails, the expense is still saved.
- **An edit or delete is refused** when it would leave an account below zero on
  some day, unless that day was already as low without it.

Check: `npm run finance:check`.

## Text Blast: one History, timed messages, lists from a file (22 Dec 2026)

The screen has three tabs: **New message**, **Reminders** and **History**.

- **History replaces Outbox.** Both showed the same `smsMessages`: Outbox one
  row per text, History one row per send. Now there is one list of sends. The
  chips filter by status, a send opens to each person's text with its status and
  reason, and the search finds every text to one person by name or number. No
  record was deleted or changed.
- **Send now or later.** A message can be set for a Manila date and time, up to
  a year ahead. It waits under "Going out later" and can be cancelled there.
  One that is going out can be stopped part-way.
- **Lists from a file.** `.xlsx`, `.docx`, `.csv` and `.txt`, up to 5 MB and
  5,000 rows. The name and number columns are found by heading or content and
  can be changed. Every row is shown as Will get it, Wrong number, No number,
  Repeated or Opted out before anything is sent; a wrong number can be corrected
  there. Lost leading zeros are put back. A repeated number gets one text, under
  its first row's name. The file is read on the server and not kept; only the
  texts and the file's name are. PDF and old `.xls` are refused with a reason:
  nothing here reads a PDF without sending it to OpenAI, and these lists are
  customers' numbers.
- **Limit** for one message: 1,000 people (was 300).

**How a text goes out.** Sending a written message only writes its texts, then
releases them. `dispatchDueTexts` (`src/lib/dal/text-blast.ts`) sends what is
due, started right after Send now and by a one-minute timer
(`src/lib/sms/timer.ts`). `npm run sms:run` does the same pass. About 110 texts
go out a minute.

**A text is never sent twice.** These rules hold that up; keep them:

- A text is claimed (`sending`) in one database step before the provider is
  called. Before this, two runs at once could both send a waiting text.
- One press of Send is one send: `smsSends._id` comes from the press's
  `requestId`.
- After an unclear answer (timeout, 5xx, a server stopped mid-send) the text is
  marked failed and is **not** offered again. "Try again" covers only texts the
  provider clearly refused (`retryable`).
- The dispatcher takes only texts with a `sendAt` date. Reminders and texts from
  before this have none, so deploying releases nothing old.

A text more than 3 hours late (server off, no provider) expires instead of going
out at a strange hour. The server must be running at the chosen time.

Check: `npm run sms:check` now also covers file reading, times, cancelling,
several senders at once, late texts and retries.

## Printing Standing and the expense sheets (23 Dec 2026)

Finance > Standing and every sheet under Expenses (All, each section, Petty
Cash, Costing) have a **Print** button. It opens the browser's print window on
that sheet alone, under the business's name, the month or days and when it was
printed; the same window saves it as a PDF.

- One component, `print-button.tsx`, given the table that is on screen, so paper
  and screen cannot differ. Its rules are `.aegis-print-sheet` in
  `src/styles/globals.css`.
- Costing prints the rows its search shows. The PDF and Excel files on Petty Cash
  and Costing are unchanged.
- A closed month's official report is still the PDF under Saved reports; Print on
  Standing prints the live figures.

## Expenses over any days (23 Dec 2026)

The Expenses tab has From and To, with Today, This week (from Monday), This
month and Last month (`date-range-filter.tsx`). One filter for every section,
kept when changing section, in each sheet's heading beside Print.

- **Petty Cash is one account:** the cash account named petty cash, else the first
  cash account. There is no account to choose. A PCV paid from another cash
  account is listed under "Not on the petty cash sheet".

- **Address:** `?tab=expenses&from=…&to=…`, 366 days at most. Days that make a
  whole month, or the month so far, are shown as that month (`monthOfRange`) and
  `?month=` works as before.
- **Same costs as Standing:** `costRowsIn` (`src/lib/finance.ts`) takes the rows
  of `incomeOver` for the months touched and keeps the days picked, so the days
  of a month always add up to its statement.
- **From a figure:** an expense in a figure's list of records opens on the Expenses
  tab (`expenseHref`), not in Payables. Only a list of what is owed (`owed` on its
  `DrillSection`, Overview's accounts payable) opens Payables.
- Print, and the PDF and Excel files, follow the days shown. An expense added
  while days are picked keeps them if it is dated in them; otherwise its month
  opens.

Check: `npm run finance:check`.

## Approvals by email with no quotation number (23 Dec 2026)

Customers rarely give the quotation number, so the email reader
(`src/lib/ai/po-approval.ts`, prompt and rules in `po-approval-prompt.ts`) also
matches on what the email or its attached PO describes: the unit, the prices,
and the parts and labor. Only quotations waiting for an answer are considered.

- **The AI suggests, the text decides** (`matchQuotations`): in order, a quotation
  number (the QT ref, or the shop's own number printed on the customer's copy);
  the content (`matchContent`, `po-content-match.ts`); then the sender.
- **Content** needs two kinds of evidence that agree, and a clear lead over every
  other waiting quotation. A plate alone or a total alone is not enough from an
  unknown address. A sender with several quotations waiting needs the content too.
- **Left for a person,** with the likely quotations named on the email: two that
  fit alike, another plate or total than the quotation's, or only part of the work
  or another price agreed to (even when the quotation number is given).
- The quotation's answer and the email both say what it was matched on.
- Version 3 of the prompt reads the last 14 days' mail once more, except mail that
  already approved a quotation. Mail read before is never approved on its sender alone.

Check: `npm run po:check`.

## Known issue

The booking drawer's timeline (`bookingTimeline`, `src/lib/bookings.ts`) shows
"Confirmation email sent · automated" and "Reminder scheduled", which never
happen. It breaks the no-invented-figures rule and should be rebuilt from real
events or removed.
