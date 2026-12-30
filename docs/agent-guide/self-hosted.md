# Self-hosted web

`MODE=selfhost` uses the standard [Home](home.md), [Drive](files.md),
[Tasks](tasks.md), Projects and Channels views. The browser sends API and sync
requests to the serving origin and keeps hosted analytics and gateway
preconnect off. Which features work depends on the installed gateway
components; a visible route does not prove its requests succeed. Do not hide
destinations or point missing services at the hosted gateway. With
[route-all](../../infra/k8s/self-host/storage-api/route-all/README.md), DSS
answers every unrouted `/dss` request, so a missing feature fails with the
service's own error rather than a gateway `404`.

Hosted-only pages are the exception. Settings has no Usage, Billing or
Downloads page, nor the Account plan card; their URLs open Account. The rail
has no Downloads or Help button, and nothing offers Cursor: the agent roster,
Agents setup, the new agent's **Where it runs** and Machines leave it out, and
the browser never asks for its connection.

The first team is the company workspace, not a department. The designated
operator creates it once. Employees join that team; neither an admin nor a
member can create or switch to a second team. Use projects and channels to
organize work within the company.

On the desktop rail, admins can open **Employees** for the same
roster as **Settings → Team → Members**. Choose **Create employee** to set up
a new workspace login and team membership for a verified work address. CRM
access is off for new ordinary employees unless selected. The optional
provider section verifies and saves credentials for an existing Zoho EU
mailbox and writable calendar. You can also choose **Set up later**.
Admins can also open **Mail and calendar** on their own row. Open it on
any employee's row to see a saved connection,
including an older mailbox.org connection. To replace it, select **Zoho
Mail (EU)** and enter the new app password. This changes the connection;
it does not create a mailbox or copy data between providers.
Personal Email and Calendar connection settings refer employees to their
administrator. Hosted Google and Outlook consent flows do not run on this build.

General people pickers include the current team's roster even before you
have messaged each other. Search by name or partial email in messages, calls,
sharing, forwarding, channel invitations, mail recipients, Quick Access, and
people filters. A complete email can also be entered manually in fields that
allow it; that alone does not mean someone is on the roster. A list restricted
to existing participants is not a company directory.

This build has no **Invite employee** button or team invitation dialog.
**Create employee** chooses CRM access, creates the login and emails the
employee an invitation (German for a German team, else English) with the
sign-in link, their sign-in address and a note that they sign in with an
emailed one-time code. If that email fails, the employee still exists and a
warning offers **Resend invitation**; the same action is in the member's ⋯
menu, at most once a minute per employee. Use the member's menu or
**Settings → CRM** to change CRM access later. Admins always have
access.

For a departing employee, use **Offboard employee** in their row menu and
confirm the address. An admin can offboard another admin or a member.
You cannot demote, remove or offboard yourself. **Remove** alone leaves the login intact.
Offboarding blocks sign-in, removes the membership, revokes sessions and
personal API keys, cancels standalone meeting links and disconnects managed
mail and calendar. Files and messages stay. Revoke external provider access
separately. Ask the operator to check any pending cleanup or live call.
Disconnecting a participant does not revoke an issued meeting token.

Members sign in with [email codes](login.md); there is no external sign-in.
[Calls and meeting links](calls.md) run in DSS; guests can join standalone
links without an account. [Calendar](calendar.md) is upstream's view; its
integration is optional. Search covers the sources in the
[PostgreSQL search contract](../../crates/search/search_service/SELF_HOST_SEARCH.md).
For mail, use `type:email` and follow **More Results** even on an empty
page. Agents check the first page of important mail only. A shared CRM
record does not give anyone access to the contributor's inbox in Search.

With the [CRM mail workers](../../infra/k8s/self-host/storage-api/data-workflows/crm-email-workers/README.md)
installed, open CRM email privacy settings to review and preview rules
before sharing. CRM access and contributing mail are separate decisions.
Without that profile you can inspect and withdraw an existing initialized
grant but cannot start sharing.

Home, Drive and AI chat live updates use the same-origin GraphQL socket
([websocket component](../../infra/k8s/self-host/storage-api/browser-graphql/websocket/README.md)).
To check discussion delivery, open the same project in two accounts. A post
from the owner should appear for the shared viewer without reloading. Remove
the viewer's access and post again; the second post must not reach that viewer.
Optional profiles such as Databases, Forms and CRM, Tasks and Projects, and
Passwords are described in their
[component READMEs](../../infra/k8s/self-host/README.md#component-index).

For a German evaluation, choose **Settings → Appearance → Language → Deutsch**.
Choose **Automatic** to follow the team default, or the browser language when
the team has no default. Changing the interface language does not translate
documents, messages or the sign-in email.

German uses the same keys as English. The fork fills gaps in upstream German
per message; it does not send text to a translation service. Catalog coverage
does not include text a screen still renders directly. For a pilot walkthrough:

- Try email-code sign-in, Home filters, a Drive folder upload, and sharing and
  revoking direct access. Keep the folder name unchanged when switching languages.
- Check Account, Features and AI models, creating a task or project, CRM empty
  states and personal lists, and joining a meeting as a guest.
- In a spreadsheet, rename a sheet with **Blattname** and inspect a formula.
  The controls use German; sheet names, cell text and formula syntax do not
  change. Try the same distinction with find and replace in a document or
  code file, drawing tools in Canvas, and field and filter menus in a database.
- PDF navigation, the signature dialog, Markdown formatting, native slide and
  Word toolbars, and the form builder also use the interface language. A
  presentation opened in the converted PDF viewer shows the PDF controls, not
  the native slide ribbon.
- Known remaining English includes parts of global search and the AI composer,
  the Drive list and sidebar, project assignment, Mail and Calendar error
  screens, some database detail and cell controls, and diagnostics from
  document parsers. Submitted forms and user-written text are not translated.

Before replacing an upstream dependency, trace the user action through its
handlers, stored data and event consumers, and compare what the user sees.

## API and MCP access

Each member creates personal keys under **Settings → API Keys** (`mak_…`).
A key acts as its owner, with their access, until they delete it.

- **REST and SDK:** send the key as `x-macro-user-api-key` to `/dss/…` on
  the workspace origin. The gateway forwards a well-formed key to DSS
  instead of the session cookie; DSS checks it against `"UserApiKey"`. With
  the SDK, set `apiKey` and point `hosts.storage`, `hosts.properties` and
  `hosts.search` at `<origin>/dss`. Room-service routes (`/dss/workspace/…`,
  document messages, project rename) and other services take sessions only.
- **Sales and stock:** the same key works on `<origin>/sales/…` (SDK:
  `hosts.sales`). It reads, calculates prices, drafts quotes and keeps the
  stock (products, counts, restocking, devices) with its owner's Sales
  permissions. Sending quotes, shipping and settings answer
  `403 needs_person`: people do those in the app.
- **MCP:** clients such as Claude Code connect to `<origin>/mcp` with the
  same header; **Settings → Agent** shows the command and an IDE config. The
  harness runs with `PUBLIC_MCP=api-key` and serves the agent tools as the
  key's owner. There is no OAuth sign-in, so Claude.ai and ChatGPT web
  connectors are not offered.

## Flag policy

The self-hosted bundle never starts PostHog. Its flags come from
`apps/web/.env.selfhost`, which Vite loads for `MODE=selfhost`: the flag
`enable-gantt` reads `VITE_ENABLE_GANTT`, and one without a value is off
(`lib/feature-flags/selfhost-source.ts`). After an upstream merge run
`python3 infra/k8s/self-host/web/selfhost-flags.py --check` and choose a value
for each new flag. A hosted flag export can seed the file but does not show
that the private backend supports a feature. Keep the fork's choices below
`# Fork pins`, which generation preserves. The Rust services have their own
list, `FEATURE_FLAGS_ENABLED` in the
[manifests](../../infra/k8s/self-host/README.md#required-secrets): a feature
both sides check needs the key in both.

## Workspace feature flags

**Settings → Team → Features** (`/app/settings/features`) lets the team's
admins turn some remote flags on or off for the whole workspace.
Only a `selfhost` build shows it; phones open it from the settings sheet.
**Reset** returns a flag to the build's value, and a reload applies a change.

Before rendering and again after OTP verification, before publishing the
signed-in session, `features/workspace-features/startup.ts` reads
`GET /auth/workspace/features` (two-second limit) and puts its values over
the build's in the flag source. Signed out, failed or slow, the
`.env.selfhost` values stay. Open windows keep their values until reload. `workspace-auth` stores the values and checks roles.

`services/workspace-auth/feature-flags.json` is the catalog read by both the
page and the server; the auth response lists which optional profile switches
it accepts. The page translates each catalog entry's display label and
description by its flag key; update the English and German `workspaceAdmin`
messages when adding or changing entries. Add a flag only when all of these
hold:

- No module reads it while loading (top-level `isFeatureEnabled`, a
  module-level value), since start-up sets the values after modules load.
- Every request it adds reaches a service the base install or its opt-in
  profile serves; check the gateway maps under `infra/k8s/self-host/`, the
  `workspace-documents` routes and the grants, not only upstream.
- No server checks the same key unless the self-hosted service uses
  the same workspace setting through a qualified adapter.
- It is not email, calendar sync, AI or agents, connectors, GitHub, billing,
  telemetry or another hosted-only feature. If unsure, leave it out.

The catalog offers Gantt timeline, Recent view, Document history, Carousel
create menu, Chat sections, Resizable Chat sections and Chat threads tab.
The Tasks Features, CRM merge and CRM email policy profiles add their own
switches when installed. Task Source, channel tags, Office and design
editors, in-app tours and time tracking stay out.

**Merge CRM records** controls duplicate companies and standalone contacts
together. With the [CRM merge component](../../infra/k8s/self-host/storage-api/data-workflows/crm-merge/README.md)
installed and the switch on, a team admin with CRM access can
select duplicates in **People** and choose **Merge**, or long-press one
person on a phone and choose **Merge with…**. Review the survivor and any
sharing changes before confirming. Turning the switch off does not undo a merge.

## AI models

**Settings → Team → AI models** (`/app/settings/ai-models`) lets the team's
admins choose which models employees can use with the AI agent,
which one new chats start with, and the reasoning effort each model runs at.
Only a `selfhost` build shows it. **New chats start on** lists only checked
models; **Save** stays disabled until one is checked. Until a policy is
saved, employees cannot use the agent.

**Default reasoning effort** has a row for each checked model that takes an
effort, with two selects (stacked on narrow screens):

- **Macro agent & chats** applies to Macro's own agent (sessions on
  `MACRO_NEW_BOT_ID`), chats and members' own In Macro agents: **Provider
  default** or one of the model's `efforts` in the catalog. Mistral 5 Flash
  and Mistral 5 Nano take low, high or max. DeepSeek V4.1 Flash also
  accepts none and xhigh.
- **Routines** applies to routine runs (`SessionSource::Routine`) and the
  hidden session drafting a routine: **Same as Macro agent** or a level.

A turn uses, in order: the effort its chat picked in the composer's effort
dial (which offers the same levels), the routine effort for routine turns,
the Macro agent & chats effort, then the provider's default. Unchecking a
model drops both efforts. **Settings → Agents** shows the Macro row's effort
on the default model ("Reasoning effort: High" or the provider default), and
its edit button opens this page.

The page reads and replaces the policy through `GET` and
`PUT /auth/workspace/ai-models`. `services/workspace-auth/ai-models.json` is
the catalog shared by the page, `workspace-auth` and the agent service; each
model's `efforts` must match `ReasoningEffort::supported` in the `agent`
crate (a test checks it). The
settings page translates descriptions by model ID and leaves model names
unchanged. The agent's model picker lists only allowed models with the admin
default preselected; a remembered model that is no longer allowed falls back to that
default, as do a database's chat button and new routine steps
(`features/workspace-ai-models/use-default-agent-model.ts`). The agent caches
the policy for up to 30 seconds.

The agent is the [agents component](../../infra/k8s/self-host/agents/README.md):
upstream's harness with every model call on Mistral. It refuses a model the
workspace did not enable and never falls back to another provider. Internal
calls (titles, summaries, compaction, database questions) use the component's
fast and smart tier models. Routines follow the same policy; only scheduled
and manual runs fire. With `MISTRAL_WEB_SEARCH` set, `WebSearch` runs on
Mistral's built-in search for every model; `WebFetch` is refused.

When you attach an image in AI chat, the agent reads it with the session
owner's permissions and sends a resized copy to the model. It checks access
again on later turns. If an earlier image is no longer available, the model
gets a notice in its place and you can continue the conversation.

With the agents [mail and calendar subcomponents](../../infra/k8s/self-host/agents/README.md#mail-and-calendar),
the agent reads, drafts and sends mail from the employee's own inbox, reads
and changes their calendar, checks team availability, and creates booking
pages, in chat and in code mode. It acts only as the employee who prompted
it: it cannot see another employee's inbox or private calendar.

## Sales and stock

Only an installation with the
[sales component](../../infra/k8s/self-host/sales/README.md) has these pages.
A team role grants nothing here: an admin without a permission sees none of
them.

### Access and setup

**Settings → Team → Sales access** (`/app/settings/sales-access`) has five
switches for each person: Quotes, Stock, Forecast, Special discounts and
Manage access. A switch saves at once. **Quotes** needs CRM access first, and
the last person with **Manage access** keeps it. A line under the name says why
a switch is blocked or has no effect. **Latest changes** lists who changed what.

**Settings → Team → Sales setup** (`/app/settings/sales-setup`) needs **Manage
access** too: company details, logo and color on documents, numbering, terms,
links on the customer's page, the channel for messages, the pipeline whose
deals follow the quotes, DHL and the payment service. A field saves when it
loses focus; a wrong value stays unsaved and says why. Choosing a pipeline
guesses its fields by name; check them. Credentials can be replaced but are
never shown again.

Choose **Sender for customer email** separately from the contact email printed
on documents. The setting selects one connected inbox for the team. It does
not grant mailbox access. The employee sending a quote or follow-up needs
access, as does the quote owner for automatic signed copies and tracking
(the shipper for an order without a quote). There is no personal fallback.

### Sales

**Sales** is a section of the Customers sidebar, on phones three of its tabs.
Each area has its own permission. The addresses below redirect to Customers
(`sN.crm.tab=sales:quotes`, `sales:forecast`, `sales:catalog` or
`sales:<quote id>`), so links from messages keep working:

- **Quotes**: follow-ups first, then drafts,
  open, accepted and closed ones. **New quote** asks for a CRM company and
  opens `/app/sales/quotes/<id>`. A draft saves itself and shows the document
  beside it. **Add item** takes typed text such as `2 terminals, tracker
  optional`. **Send** offers a mail with the PDF and link, the link alone, or
  signing on this device. **Write email** opens an editable message. Closing
  it does not send anything. After **Send**, the quote remains a draft with
  fixed prices while Mail confirms the send. Only then does the link work
  and the deal move. A sent quote shows visits, questions and the
  signature, and can be recalled, extended or declined there.
- **Forecast** (`/app/sales?s0.sales.tab=forecast`), also for people without
  CRM access: twelve months from running contracts, signed quotes and open
  ones weighted by age. Each open quote can be set to certain or lost for this
  view only. **Show sample data** swaps in invented numbers; nothing is stored.
- **Sales catalogue** holds what a quote can offer, in three tabs: **Plans**,
  **Items** (with the shipping charge) and **Offers and discounts**
  (promotions, group discounts, bundles). The search looks in all three.
  - Press a price to change it in the list. Enter or leaving the field saves,
    Escape keeps the old price.
  - Press a row to edit the rest. The first-year example at the top follows
    every edit, next to the saved or usual price.
  - **New price applies** in a plan or item can start a price on a later day.
    It then waits under **Planned prices**, where it can be discarded.
  - The switch decides whether new quotes offer the entry. An entry others
    refer to cannot be deleted; **Delete** names them.
  - The notice after a change has **Undo**. If someone else saved in the
    meantime, a change is refused and the page shows their version; an open
    dialog keeps what was typed.

A company's page in Customers has a **Sales** tab with its quotes, orders and
devices and **New quote**, for people who may use sales or stock; the overview
shows the latest five of each. The panel of a pipeline entry has **New quote**
too: that quote then moves this entry. In a pipeline whose entries are not
linked to companies it asks for the company first.

What a customer asks, and a request for more time, always reaches the quote's
owner in a private channel, **My quotes**, which the first message creates.
The team's channel gets it as well, once one is chosen in Sales setup. A
signature and the reminder before a quote ends go to the team's channel, or to
the owner where there is none.

### Customer page

`/offer/<link>` needs no account. It shows one quote, recalculates when options
are ticked, takes questions and a request for more time, and is signed by
drawing or typing a name. A recalled quote's link stops working.

### Stock

**Stock** in the sidebar (`/app/stock`) needs the Stock permission:

- **Orders** (`/app/stock/orders/<id>`): a signed quote with goods creates one.
  Release it, scan or type serial numbers, choose a parcel size and print the
  label. A partial shipment leaves the rest in a new order.
- **Stock**: products, what is on hand, reserved and wanted by open quotes.
  Link a product to the catalogue items that ship it.
- **Devices**: every serial number, who has it and where it has been. Enter in
  the search opens a scanned number.
- **Restock**: what is below its minimum, ordered per supplier and counted in
  as it arrives.

Without DHL credentials the setup's **Sample** mode prints practice labels.

Every catalogue change stores a new revision, so sent quotes keep their prices.
The pages and `services/workspace-sales` calculate with the same code
(`services/workspace-sales/shared`).
