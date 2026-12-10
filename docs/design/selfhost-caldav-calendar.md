# Self-hosted CalDAV calendars

Status: implemented on `selfhost/caldav-calendar` (code only; builds, tests
and the §17 provider checks are still to run). Read it top to bottom before
changing it; the [implementation order](#16-implementation-order-and-commit-boundaries)
lists the steps. Implementation notes: §20.

This plan adds full two-way CalDAV calendar support to the self-hosted fork. The
two admin-managed providers are `zoho-eu` (`calendar.zoho.eu`) and `mailbox-org`
(`dav.mailbox.org`), both using app passwords. Each employee's calendar
must offer what upstream offers for Google and Microsoft calendars:

- event list and occurrences, recurrence, create/edit/delete;
- invitations, attendees and RSVP;
- reminders and meeting links;
- team availability and scheduling;
- labels and colors;
- change log, realtime refresh, backfill and incremental sync;
- reauthorization and error badges.

Everything runs inside the cluster. No AWS (SQS, KMS, Secrets Manager), no
Google or Microsoft service, no PostHog.

Base: `selfhost/employee-error-translations` at `5dfdfd3f04d`. Prior art:
`d960611f88a` on `selfhost/caldav-transport` (conditional CalDAV resource I/O,
not merged).

## 0. Terms

- **Link**: an `email_links` row. CalDAV calendars attach to the employee's
  `provider='IMAP'` link, which the IMAP mail project creates.
- **Account**: a `calendar_accounts` row, one per link, with `provider='caldav'`.
- **Collection**: a CalDAV calendar collection (RFC 4791). It maps to one
  `calendars` row. `calendars.provider_calendar_id` holds the collection path,
  such as `/caldav/<id>/events/`.
- **Resource**: one calendar object resource (`*.ics`). It holds one iCalendar
  UID: the master `VEVENT` plus its `RECURRENCE-ID` overrides. It maps to one
  `calendar_event_sources` row with `provider_event_id = <href>`.
- **Credential generation**: a counter on the CalDAV credential row. It is
  incremented on every credential replacement and fences every sync commit.
- **Scheduling mode**: `server` means the provider delivers invitations and
  replies (RFC 6638 implicit scheduling or the provider's own notifications).
  `client` means Macro sends iMIP (RFC 6047) mail through the employee's SMTP.

## 1. Current state

### Upstream calendar architecture

- `crates/calendar_events` owns the `CalendarEvent` entity and its projections:
  `calendar_events`, `calendar_event_sources`, `calendar_event_attendees`,
  `calendar_event_overrides`, `calendar_event_occurrences`, the reminder
  firings, the change log (`calendar_change_counters`/`calendar_change_log`)
  and team sharing.
- Provider adapters return a normalized `CalendarEventUpsert` (event + source +
  overrides + materialized occurrences in the maintained window). Postgres
  writes it through `CalendarRepository::upsert_event(CalendarEventWrite::…)`.
- `CalendarProvider { Google, Outlook }` (`domain/models.rs:1308`) and
  `CalendarEventSource { Google, Outlook }` (`:1274`).
- `domain/providers.rs` `CalendarProviders<G, O>` dispatches
  `CalendarMutationProvider` by `target.provider`.
- Outlook sync (`domain/outlook.rs`, `outbound/pg/outlook.rs`) is the model for
  a pollable, provider-agnostic durable sync:
  - Work rows in `calendar_outlook_work`: one discovery row per account and
    one sync row per calendar.
  - Leases with a 30-second heartbeat.
  - Checkpoints with `scan_id`/members.
  - Fencing on `(link_id, sync_generation, grant_generation)` (`fence_binding`).
  - A near-window-first import.
  - A projection outbox (`calendar_projection_outbox`, trigger
    `calendar_outlook_projection_changed`) relayed to Kafka and to viewers by
    `CalendarProjectionRelay`.
- Google sync uses SQS (`CalendarServiceBackfillQueue`) and the
  `calendar_sync_outbox` scheduler. Self-host does not need either.
- Reads are served by `document_storage_service` (DSS): REST
  `calendar_events::inbound::axum_router` and GraphQL `graphql_calendar`.
  Writes are served by `services/calendar_service` (`/calendar` prefix,
  `calendar_mutation_router`). DSS reaches calendar_service through the
  `mutation-client` HTTP adapter.
- Reminders are swept and delivered by DSS. In self-host this already works on
  `pg_queue` (`DSS_QUEUE_BACKEND=postgres`,
  `CALENDAR_REMINDER_DISPATCH_ENABLED=true`, queue `calendar_reminder_dispatch`).
- Meeting links are Macro calls carried in `LOCATION`/`DESCRIPTION`
  (`domain/meeting_links.rs`). They do not depend on the provider.
- Team availability reads Macro projections (`outbound/pg_team.rs`), filtered
  on `calendar_event_sources.provider_access_role = calendars.access_role`.

### Self-host state

- `calendar_service` and `email_service` are not deployed. DSS has
  `OVERRIDE_CALENDAR_SERVICE_URL=http://127.0.0.1:1`. The gateway routes
  neither `/calendar` nor `/email`.
- Kafka (`workspace-kafka:9092`, plaintext, topic `macro.calendar` exists),
  Dragonfly (`workspace-dragonfly:6379`), the connection gateway, and
  `pg_queue` (`workspace_queue` schema) exist.
- The web app disables the email-links and calendar-list queries in
  `MODE=selfhost`:
  - `lib/queries/email/link.ts:80`
  - `lib/queries/calendar/calendars.ts:79`
  - `features/calendar/hooks/use-calendar-sources.ts:54`

  `use-calendar-accounts.ts:14-15,50` drops IMAP links ("IMAP mailboxes have
  none").
- `services/workspace-auth` verifies IMAP/SMTP/CalDAV on the employee form,
  discovers the collection, and stores a sealed JWE (`A256GCM`, key
  `WORKSPACE_EMPLOYEE_CREDENTIAL_KEY`) with
  `{provider, calendarUrl, mailPassword, calendarPassword, subject, team}` in
  `workspace_employees.account`. No role can read `sealed_credentials`. It
  calls no Rust service.
- The pilot TODO (`infra/k8s/upcloud-workspace/pilot/TODO.md`) lists Calendar
  as "needs a new provider in `calendar_events` and a deployed
  `calendar_service`". It defers scheduling (booking pages).

### Verified provider facts and unknowns

Verified against `zoho-eu`:

- `/.well-known/caldav` returns `current-user-principal` directly (207, no
  redirect).
- The calendar home is `/caldav/<id>/`. The personal calendar is
  `/caldav/<id>/events/`. Group calendars are `/caldav/<groupid>/`.
- There is no `schedule-default-calendar-URL`.
- `calendar-user-address-set` lists the mailbox aliases.
- `OPTIONS` on the personal calendar advertises
  `DAV: 1, calendar-access, calendar-schedule, calendar-proxy, calendar-auto-schedule`
  and allows `GET, PUT, DELETE, OPTIONS, PROPFIND, REPORT, PROPPATCH, MOVE`.
- The personal calendar returns a `sync-token`; `supported-report-set` lists
  `sync-collection`, `calendar-query` and `calendar-multiget`, and a
  `sync-collection` REPORT with that token answers 207. Use the sync-token path.
- There is no CalendarServer `getctag` (not needed with sync-tokens).
- The principal has a `schedule-outbox-URL` (`/caldav/<id>/outbox/`).

Verified against `mailbox-org` (Open-Xchange, read-only probe with a test
account):

- `/.well-known/caldav` answers 301 to `/caldav/`; the principal and calendar
  home resolve from there. The workspace-auth discovery picks the single
  writable VEVENT calendar ("Kalender").
- The home holds a writable VEVENT calendar, a read-only VEVENT birthdays
  calendar and a writable VTODO task list. Sync only VEVENT collections; treat
  read-only ones as read-only.
- `OPTIONS` advertises `calendar-access, calendar-schedule,
  calendar-auto-schedule, calendarserver-sharing,
  calendar-managed-attachments, calendarserver-private-events,
  calendarserver-recurrence-split` among others.
- Collections expose `sync-token` and `getctag`; `supported-report-set` lists
  `sync-collection`, `calendar-query` and `calendar-multiget`; a
  `sync-collection` REPORT answers 207. Schedule inbox and outbox exist.

Still to verify, for both providers (the Zoho items above are settled)
([checklist](#17-provider-verification-checklist)):

- strong ETags on PUT;
- whether the provider emails attendees by itself for events written over
  CalDAV;
- whether the provider rewrites UIDs or hrefs on PUT;
- whether VALARM and VTIMEZONE round-trip unchanged;
- rate limits.

The design handles every outcome with a fallback.

Write tests on 2026-12-07 (one event each way, organizer on one provider,
attendee on the other):

| | `zoho-eu` | `mailbox-org` |
|---|---|---|
| Emails attendees itself for a CalDAV PUT | **yes** (invite arrived) | **no** (nothing arrived in any folder) |
| ETag on PUT response | none | none |
| ETag on GET | none on the written href | strong (`"<id>-1-<ms>"`) |
| GET on the written href returns the event (UID, VALARM, attendees) | **no** | yes |
| Stored href | its own, derived from the UID (`<uid with @ encoded>.ics`), not the PUT href | the PUT href |
| `calendar-query` UID `text-match` filter | **ignored: returns every event** | not tested |
| `sync-collection` shows the new resource under the PUT name | no | yes |

Consequences: after every PUT, locate the stored resource with
`sync-collection` (new hrefs since the pre-write token) and match the UID by
re-reading each candidate; never trust a server-side filter; never DELETE an
href we did not get back from that matched read. A careless cleanup that
trusted the Zoho filter deleted a user's whole personal calendar during these
tests. The client must make that impossible (see §6.5).

## 2. Architecture decision

**Chosen:** a third provider, `caldav`, inside `calendar_events` (domain sync
use case, iCalendar codec, HTTP adapter, Postgres adapter). It is composed by
`calendar_service` in a new provider-selection mode (`CALENDAR_PROVIDERS=caldav`)
with Postgres-backed queues and locally sealed credentials.

Rationale:

- Every upstream calendar feature (occurrences, change log, team sharing,
  reminders, invitations resolution, scheduling, GraphQL, web) already reads
  the provider-agnostic projections. A provider that writes the same
  `CalendarEventUpsert` inherits them.
- The Outlook sync already solves durable, lease-fenced, pollable sync with a
  projection relay. CalDAV copies its shape (`OutlookCalendarSync` →
  `CalDavCalendarSync`) instead of the SQS-coupled Google backfill.
- `docs/architecture/self-hosted.md` asks for upstream services unchanged and
  hosted dependencies replaced behind ports, selected by env vars that default
  to upstream behavior. New code lives in new fork-owned files (`caldav*`
  modules, `outbound/pg/caldav.rs`, `services/calendar_service/src/selfhost/`).

Rejected:

- **A separate CalDAV sidecar writing projections.** It would duplicate the
  upsert, change log and relay invariants, and bypass mutation routing.
- **Importing events only from email ICS.** It is one-way, misses
  provider-side edits, and upstream removed `email_ics` sources.
- **calendar_service reading workspace-auth's sealed JWE.** That couples it to
  a private auth schema and shares a key that also opens mail passwords. It
  also has no generation fencing. Instead, workspace-auth pushes credentials
  once ([§5](#5-credentials)).
- **Storing CalDAV credentials inside the IMAP engine's credential document.**
  calendar_service would need the IMAP key and the IMAP tables, and a calendar
  password change would force a mail reconnect.

## 3. Interface with the IMAP mail project (assumed contract)

The IMAP mail project (`selfhost/imap-mail`, future
`docs/design/selfhost-imap-mail.md`) runs upstream `email_service` in an
IMAP-only self-host mode. This plan assumes the contract below. If that
project's design differs, adapt this section and §5/§9, not the calendar
domain.

| # | Provided by mail | Used by calendar | Contract |
| --- | --- | --- | --- |
| I1 | Managed IMAP link creation | workspace-auth then calendar | An internal, admin-authorized email_service route creates or reconnects the employee's link for `macro\|<address>`. It is idempotent per (user, address) and returns `{linkId, syncGeneration, grantGeneration}`. The link has `provider='IMAP'`, `macro_id='macro\|<address>'`, `email_address=<address>` and `is_sync_active=true`, and its `sync_generation` changes only on custody change (re-owning or re-creating). |
| I2 | Link lifecycle | calendar fencing | Offboarding or removing the connection sets `is_sync_active=false`, `disconnect_requested_at` or `deleting_at`, or deletes the row. Calendar treats any of these as inactive. `ON DELETE CASCADE` from `email_links` removes `calendar_accounts`, CalDAV tables, events and sources. Mail must not reuse a link id for a different owner. |
| I3 | Sealed-secret cipher crate | calendar credentials | One fork crate (`crates/sealed_credentials`, [§5.2](#52-cipher)) implements the cluster-held AEAD. Mail adapts it to `imap_engine::CredentialCipher` with purpose `imap-credentials-v1`. Calendar uses purpose `caldav-credentials-v1` and a **separate key file**. Whichever project lands first creates the crate. |
| I4 | Sending scheduling mail | client scheduling mode | `POST /internal/links/{linkId}/scheduling-messages` (internal API key) with `{idempotencyKey, userId, to[], subject, textBody, method, ics}`. Implemented in `crates/email` beside `event_forward.rs` using `EmailFileSendService::send_message_with_files`. The `text/calendar; method=<METHOD>` part is the inline calendar body plus an `application/ics` `invite.ics` attachment, which `SendRequest::build_mime` already emits as `multipart/alternative`. It is sent through the IMAP engine's managed submit, so it is sent exactly once and copied to Sent. It returns `202 {messageId}`. The same key replays the original result. |
| I5 | Received iTIP | client scheduling mode | When the mailbox projection (`crates/email/src/domain/mailbox/projection.rs`, which already extracts `CalendarPart`s for IMAP) stores a `text/calendar` part with `METHOD` in `REPLY`, `CANCEL`, `REQUEST` or `COUNTER` for a link that has a CalDAV account, it enqueues a `pg_queue` message on queue `calendar_caldav_itip` with `{link_id, message_id, sender, ics_base64}`. Dedup key: `message_id:part_id`. Calendar consumes it ([§9.4](#94-inbound-itip-client-mode)). Email needs `INSERT` on `workspace_queue.messages` (already granted for its own queues). |
| I6 | Reauth | badges | Calendar never sets `email_links.needs_reauth` for CalDAV. Mail and calendar credentials have separate health. Calendar credential health lives in `calendar_caldav_credentials` and `calendar_accounts.sync_status`. |
| I7 | Web links query | calendar accounts in the web | Mail removes the `MODE !== 'selfhost'` gate in `lib/queries/email/link.ts` (`:51`, `:80`) when `/email` is routed. Calendar web work ([§12](#12-web-changes)) assumes `useEmailLinksQuery` returns the IMAP link. |

The calendar depends on mail at runtime. Without an IMAP link there is no
account. Do not create placeholder `IMAP` links from calendar code: the mail
workers would treat a link without `imap_accounts` as broken. If mail slips,
calendar ships dark (`CALDAV_ALLOWED_ORIGINS` empty).

## 4. Data model and migrations

Create every file with `sqlx migrate add --source crates/macro_db/macro_db_client/migrations <name>`
(never invent timestamps). Follow `.agents/rules/rust/db.md`:

- UUIDv7 from application code (CS-01; do not copy Outlook's `gen_random_uuid()`);
- `ON CONFLICT` for idempotency;
- `lock_timeout`;
- `NOT VALID` then `VALIDATE` for constraint changes on big tables.

Run the `review` skill (`migration-review`, `query-review`) and measure plans
per the `query-writing` skill.

### M1 `caldav_calendar_provider` (constraints, NOT VALID)

```sql
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';
ALTER TABLE calendar_accounts DROP CONSTRAINT calendar_accounts_provider_check;
ALTER TABLE calendar_accounts ADD CONSTRAINT calendar_accounts_provider_check
    CHECK (provider IN ('google','outlook','caldav')) NOT VALID;
ALTER TABLE calendar_event_sources DROP CONSTRAINT calendar_event_sources_source_kind_check;
ALTER TABLE calendar_event_sources ADD CONSTRAINT calendar_event_sources_source_kind_check
    CHECK (source_kind IN ('google','outlook','caldav')) NOT VALID;
ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_canonical_source_kind_check;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_canonical_source_kind_check
    CHECK (canonical_source_kind IN ('google','outlook','caldav')) NOT VALID;
```

Add a `.down.sql` restoring the two-value checks, as
`20261004092730_outlook_calendar_provider` does.

### M2 `validate_caldav_calendar_provider`

Run `ALTER TABLE … VALIDATE CONSTRAINT …` for the three constraints, as
`20261016171148` does.

### M3 `caldav_calendar_sync`

```sql
SET LOCAL lock_timeout = '1s';

-- One CalDAV login per connected inbox. The password is sealed by
-- calendar_service (purpose caldav-credentials-v1, bound to link and owner).
CREATE TABLE calendar_caldav_credentials (
    link_id uuid PRIMARY KEY REFERENCES email_links(id) ON DELETE CASCADE,
    user_id text NOT NULL,                       -- email_links.macro_id at write time
    generation bigint NOT NULL CHECK (generation > 0),
    server_origin text NOT NULL,                 -- https://host, checked against CALDAV_ALLOWED_ORIGINS
    username text NOT NULL,
    password_ciphertext bytea NOT NULL,
    key_id smallint NOT NULL,
    principal_path text,
    calendar_home_path text,
    primary_collection_path text NOT NULL,       -- the collection the admin chose or discovery found
    calendar_user_addresses text[] NOT NULL DEFAULT '{}',  -- lower-case, no mailto:
    scheduling_mode text NOT NULL DEFAULT 'client'
        CHECK (scheduling_mode IN ('server','client')),
    server_features jsonb NOT NULL DEFAULT '{}', -- probe result, see CalDavServerFeatures
    state text NOT NULL DEFAULT 'unverified'
        CHECK (state IN ('unverified','valid','rejected')),
    consecutive_auth_failures integer NOT NULL DEFAULT 0,
    verified_at timestamptz,
    rejected_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Discovery (calendar_id IS NULL) and per-calendar sync work, as calendar_outlook_work.
CREATE TABLE calendar_caldav_work (
    id uuid PRIMARY KEY,
    account_id uuid NOT NULL REFERENCES calendar_accounts(id) ON DELETE CASCADE,
    calendar_id uuid REFERENCES calendars(id) ON DELETE CASCADE,
    sync_generation bigint NOT NULL,
    credential_generation bigint NOT NULL,
    change_mode text CHECK (change_mode IN ('sync_collection','query')),
    sync_token text,
    ctag text,
    scan_id uuid NOT NULL,
    full_scan boolean NOT NULL DEFAULT true,
    near_window_done boolean NOT NULL DEFAULT false,
    listed boolean NOT NULL DEFAULT false,       -- current round's listing is staged
    pending_hrefs text[] NOT NULL DEFAULT '{}',
    pending_token text,                          -- token to commit when pending work drains
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    next_run_at timestamptz NOT NULL DEFAULT now(),
    lease_id uuid,
    lease_until timestamptz,
    attempts integer NOT NULL DEFAULT 0,
    last_error text,
    CHECK (ends_at > starts_at)
);
CREATE UNIQUE INDEX calendar_caldav_work_account_unique
    ON calendar_caldav_work (account_id) WHERE calendar_id IS NULL;
CREATE UNIQUE INDEX calendar_caldav_work_calendar_unique
    ON calendar_caldav_work (account_id, calendar_id) WHERE calendar_id IS NOT NULL;
CREATE INDEX calendar_caldav_work_account_due
    ON calendar_caldav_work (account_id, next_run_at);

-- Resources the collection held at the last listing, for deletion diffs and
-- for skipping unchanged ETags. Unreadable resources are members too.
CREATE TABLE calendar_caldav_members (
    work_id uuid NOT NULL REFERENCES calendar_caldav_work(id) ON DELETE CASCADE,
    href text NOT NULL,
    etag text,                                   -- NULL: listed, not yet fetched
    scan_id uuid NOT NULL,
    PRIMARY KEY (work_id, href)
);

-- Scheduling messages Macro must send in client mode (I4). Committed in the
-- transaction that persists the provider echo.
CREATE TABLE calendar_caldav_itip_outbox (
    id uuid PRIMARY KEY,                         -- also the I4 idempotency key
    link_id uuid NOT NULL REFERENCES email_links(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    ical_uid text NOT NULL,
    method text NOT NULL CHECK (method IN ('REQUEST','CANCEL','REPLY','DECLINECOUNTER')),
    recipients text[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 100),
    subject text NOT NULL,
    body_text text NOT NULL,
    ics text NOT NULL CHECK (octet_length(ics) <= 1048576),
    next_run_at timestamptz NOT NULL DEFAULT now(),
    attempts integer NOT NULL DEFAULT 0,
    lease_id uuid,
    lease_until timestamptz,
    sent_at timestamptz,
    failed_at timestamptz,
    last_error text
);
CREATE INDEX calendar_caldav_itip_outbox_due
    ON calendar_caldav_itip_outbox (next_run_at) WHERE sent_at IS NULL AND failed_at IS NULL;
```

Cleanup story (CS-05):

- Every table cascades from `email_links` or `calendar_accounts`.
- The outbox keeps sent rows 30 days. The change-log retention job
  (`CalendarChangeLogRetention`) gains a `DELETE … WHERE sent_at < now() - '30 days'`
  call. Failed rows are deleted after 30 days.

### M4 `caldav_projection_relay`

`CREATE OR REPLACE FUNCTION calendar_outlook_projection_changed()` takes the
**current body from `20261118010438_calendar_projection_team_ooo_hint.sql`**
with the predicate changed to `row_value.canonical_source_kind IN ('outlook','caldav')`.
The CalDAV event changes made by sync and by Macro writes then reach Kafka and
viewers through the existing `CalendarProjectionRelay`, exactly like Outlook.
The function name stays (renaming means touching the trigger). Add a comment.

### Columns reused, not added

| Table.column | CalDAV meaning |
| --- | --- |
| `calendar_accounts.provider_account_id` | CalDAV username (the employee address). |
| `calendar_accounts.sync_status` | Same state machine. `reauth_required` means the credential was rejected. |
| `calendars.provider_calendar_id` | Collection path starting with `/`, ending with `/`. |
| `calendars.name`, `.description`, `.color`, `.time_zone` | `displayname`, `calendar-description`, Apple `calendar-color` (normalized to `#rrggbb`), `calendar-timezone` TZID. |
| `calendars.access_role` | `owner` (writable, inside own home), `writer` (writable shared or group collection), `reader` (read-only or subscription). It must equal what sync writes into `calendar_event_sources.provider_access_role`, or team reads drop the events. |
| `calendars.is_primary` | `credentials.primary_collection_path`. |
| `calendars.web_subscription` | A read-only collection whose `resourcetype` includes CalendarServer `subscribed`. |
| `calendars.sync_token`, `watch_*` | Unused (the CalDAV token lives on the work row). |
| `calendar_event_sources.provider_event_id` | Resource href (path). |
| `calendar_event_sources.provider_etag` | ETag of the resource version that was projected. |
| `calendar_event_sources.raw_payload` | `{"href", "etag", "ical"}`. `ical` is the whole resource when ≤ 256 KiB, else omitted and `"ical_sha256"` stored instead. |

## 5. Credentials

### 5.1 Flow

1. The admin saves the employee form. workspace-auth verifies as today and
   seals its own JWE (unchanged), then:
   1. calls I1 (mail) to get `linkId`;
   2. calls calendar_service `PUT /internal/caldav/accounts/{linkId}` with
      `{userId, provider, username, password, collectionUrl}`, using the
      internal API key. `collectionUrl` is the discovered or entered
      collection.
2. calendar_service:
   1. validates the origin against `CALDAV_ALLOWED_ORIGINS`;
   2. checks `email_links` (`provider='IMAP'`, `macro_id=userId`, active);
   3. runs Rust discovery ([§6.2](#62-discovery-and-probe)) to get the
      principal, home, addresses and server features, and checks write
      privilege on the collection;
   4. seals the password and, in one transaction with
      `SELECT … FROM email_links WHERE id=$1 FOR UPDATE`, does
      `upsert_caldav_credentials`:
      - increments `generation` (insert with 1), stores the ciphertext,
        `state='valid'` and `consecutive_auth_failures=0`;
      - upserts `calendar_accounts` (`provider='caldav'`,
        `owner_id=email_links.macro_id`, `sync_status='pending'`,
        `last_sync_error=NULL`; a `disabled` account is left disabled);
      - upserts the discovery work row and resets every work row of the
        account: `credential_generation=new`, `sync_generation=link`,
        `sync_token=NULL`, `ctag=NULL`, `full_scan=true`, `scan_id=new v7`,
        `listed=false`, `pending_hrefs='{}'`, `lease_id=NULL`,
        `lease_until=NULL`, `next_run_at=now()`.

      A re-save with an identical username, password (compared after
      decrypting) and collection is a no-op returning the current generation,
      so retries do not rescan.
   5. returns `200 {generation, state, schedulingMode}`, or
      `422 {code: "caldav_rejected" | "caldav_unreachable" | "caldav_not_writable" | "caldav_origin"}`,
      or `409 {code: "link_missing"}`.
3. `DELETE /internal/caldav/accounts/{linkId}` (connection removed, mail kept)
   deletes the credential row and sets the account `sync_status='disabled'`.
   The existing disable path (`disable_calendar_capability_tx` pattern)
   retires the projections.
4. `GET /internal/caldav/accounts/{linkId}` returns
   `{state, syncStatus, lastSyncedAt, failure, schedulingMode}` for the
   employee dialog.

### 5.2 Cipher

New fork crate `crates/sealed_credentials` (mail project co-owns it; I3):

```rust
pub struct SealedCipher { keys: BTreeMap<u8, Zeroizing<[u8; 32]>>, current: u8 }
impl SealedCipher {
    /// File content: {"current":1,"keys":{"1":"<base64 32 bytes>"}}
    pub fn from_secret_file(contents: &str) -> Result<Self, CipherError>;
    pub fn seal(&self, purpose: &'static str, object_id: Uuid, owner: &str,
                plaintext: &[u8]) -> Result<Sealed, CipherError>;
    pub fn open(&self, purpose: &'static str, object_id: Uuid, owner: &str,
                sealed: &[u8], key_id: u8) -> Result<Zeroizing<Vec<u8>>, CipherError>;
}
pub struct Sealed { pub key_id: u8, pub bytes: Vec<u8> } // version(1) | nonce(12) | ciphertext+tag
```

- AES-256-GCM (`aes-gcm` 0.10 with `zeroize`, already a workspace
  dependency), with a random 96-bit nonce.
- `AAD = "macro-sealed-v1\0" || purpose || "\0" || object_id || "\0" || hex(sha256(owner))`.
  This binds the ciphertext to its link and owner (CS-72 intent), so a copied
  row will not decrypt.
- Rotation: add a key, switch `current`, and run a re-seal job
  (`calendar_service --reseal-caldav-credentials`, a one-shot subcommand that
  re-encrypts every row whose `key_id <> current`).
- The secret file is `caldav-credential-keys` in `MACRO_SECRETS_DIRECTORY`.
  It is read once at startup. Startup fails if CalDAV is enabled and the file
  is missing.

Plaintext handling:

- The password lives in `Zeroizing<String>`.
- The adapter builds the `Authorization: Basic …` value and marks the
  `HeaderValue` with `set_sensitive(true)`.
- `Debug` impls redact it.
- Logs never carry usernames, hrefs, URLs or bodies.

### 5.3 Binding and fencing

Reuse `CalendarGrantBinding { link_id, sync_generation, grant_generation }`.
For CalDAV, `grant_generation` is `calendar_caldav_credentials.generation`.
Document that in the struct doc comment. The CalDAV fence (`fence_caldav` in
`outbound/pg/caldav.rs`) runs first in every sync transaction:

```sql
SELECT l.id FROM email_links l
JOIN calendar_caldav_credentials c ON c.link_id = l.id
WHERE l.id = $1 AND l.provider = 'IMAP' AND l.is_sync_active
  AND l.disconnect_requested_at IS NULL AND l.deleting_at IS NULL
  AND l.sync_generation = $2 AND c.generation = $3 AND c.state <> 'rejected'
  AND c.user_id = l.macro_id
FOR UPDATE OF l, c
```

It then checks the work lease (`w.lease_id=$lease AND w.lease_until>now()`,
generations equal, account not `disabled`/`reauth_required`, `a.owner_id = l.macro_id`).
This satisfies the release check "replacing credentials must not let an old
sync process continue publishing changes": the replacement increments
`generation`, so the old lease's next checkpoint fails and nothing it read is
committed.

### 5.4 Token provider

`CalendarMutationProvider` methods take `access_token: &str`. For CalDAV the
"token" is the complete `Authorization` header value (`Basic base64(user:pass)`),
minted per request by `CalDavCredentialTokens: CalendarAccessTokenProvider`:

- It reads the credential row by `binding.link_id` and requires
  `generation == binding.grant_generation` and `state <> 'rejected'`.
  Otherwise it returns `CalendarTokenError::ReauthRequired`.
- It opens the ciphertext.
- It never caches the plaintext beyond the call.

No port signature changes. The value is treated exactly like a Google bearer
token (secret, never logged).

## 6. CalDAV client (`calendar_events::outbound::caldav`)

### 6.1 Layout and feature

- Feature `caldav = ["dep:quick-xml", "dep:reqwest", "dep:tokio", "dep:rrule", "dep:chrono-tz"]`
  in `crates/calendar_events/Cargo.toml`. Keep existing optional dependencies
  as they are. `calendar_service` enables `caldav`.
- Port `d960611f88a` (`git cherry-pick d960611f88a`, then resolve
  `AGENTS.md`/`TODO.md`) as the starting point, then restructure:

```
crates/calendar_events/src/outbound/caldav.rs          // pub struct CalDavClient + CalendarMutationProvider impl
crates/calendar_events/src/outbound/caldav/http.rs     // transport: origin allowlist, request, bounded body, status mapping
crates/calendar_events/src/outbound/caldav/xml.rs      // request bodies + multistatus parsing (quick-xml, namespaces)
crates/calendar_events/src/outbound/caldav/discovery.rs
crates/calendar_events/src/outbound/caldav/reader.rs   // CalDavCalendarReader impl (sync side)
crates/calendar_events/src/outbound/caldav/test.rs + test/ (wiremock)
crates/calendar_events/src/domain/caldav.rs            // sync use case, ports, models (feature caldav)
crates/calendar_events/src/domain/caldav/ical.rs       // lossless content-line tree (parse/serialize/fold)
crates/calendar_events/src/domain/caldav/normalize.rs  // tree -> CalendarEventUpsert
crates/calendar_events/src/domain/caldav/expand.rs     // RRULE/RDATE/EXDATE/override expansion
crates/calendar_events/src/domain/caldav/write.rs      // draft/patch/rsvp/invite -> tree edits
crates/calendar_events/src/domain/caldav/vtimezone.rs  // VTIMEZONE generation from chrono-tz
crates/calendar_events/src/domain/caldav/itip.rs       // iTIP message building and inbound application
crates/calendar_events/src/domain/time_zone/windows.rs // moved from crates/email calendar_invitation_parser/windows_zones
crates/calendar_events/src/outbound/pg/caldav.rs       // repository, fence, claim, checkpoint, credentials, outbox
```

Move `crates/email/src/domain/calendar_invitation_parser/windows_zones` into
`calendar_events::domain::time_zone::windows` and re-export it from email. A
shared map avoids two diverging tables.

### 6.2 Discovery and probe

`discovery::discover(http, origin, auth, configured_collection) -> Result<CalDavAccountFacts, CalendarProviderError>`:

1. `PROPFIND {origin}/.well-known/caldav` with Depth 0 and
   `current-user-principal`. Follow at most one same-origin redirect. A 207
   answers directly (as `zoho-eu` does).
2. `PROPFIND principal` with Depth 0: `calendar-home-set`,
   `calendar-user-address-set`, `schedule-inbox-URL`, `schedule-outbox-URL`,
   `displayname`.
3. `PROPFIND home` with Depth 1: `resourcetype`, `displayname`,
   `current-user-privilege-set`, `supported-calendar-component-set`,
   `cs:getctag`, `sync-token`, `supported-report-set`, `apple:calendar-color`,
   `calendar-timezone`, `calendar-description`, `cs:source`.
4. Keep collections whose `resourcetype` has `calendar` and whose component
   set is empty or contains `VEVENT`. Exclude the schedule inbox and outbox
   and VTODO-only collections.
5. `OPTIONS principal`: `DAV` header tokens.
6. Probe `supported-report-set` on the primary collection for
   `sync-collection` and `calendar-multiget`.

```rust
pub struct CalDavAccountFacts {
    pub principal_path: String,
    pub calendar_home_path: String,
    pub addresses: Vec<String>,            // lower-cased, deduplicated, mailto: stripped
    pub collections: Vec<CalDavCollectionFacts>,
    pub features: CalDavServerFeatures,
}
pub struct CalDavCollectionFacts {
    pub path: String, pub name: String, pub description: Option<String>,
    pub color: Option<String>, pub time_zone: Option<String>,
    pub writable: bool, pub in_home: bool, pub subscription: bool,
    pub ctag: Option<String>, pub sync_token: Option<String>,
}
#[derive(Serialize, Deserialize, Default)]
pub struct CalDavServerFeatures {
    pub sync_collection: bool, pub multiget: bool, pub ctag: bool,
    pub auto_schedule: bool,               // "calendar-auto-schedule" in DAV header
    pub schedule_outbox: bool,
}
```

Every href is resolved against its base and must keep the origin. Discovery
returns `CalendarProviderErrorKind::ReauthRequired` on 401, `Permanent` on 403
for the principal or home, and `Transient` on timeouts or 5xx.

The configured collection must be among the writable collections, else the
result is `caldav_not_writable`.

### 6.3 Transport rules

These carry over from `d960611f88a` and are tightened:

- `CalDavHttp::new(allowed_origins: &[Url])`:
  - `https_only(true)`, `no_proxy()`, `redirect(Policy::none())`;
  - 12-second request timeout, 5-second connect timeout;
  - `User-Agent: macro-calendar/1`;
  - one `reqwest::Client` per process.

  The origin allowlist is configuration, not hard-coded hosts. A
  `CALDAV_TEST_ORIGINS` value allows `http://` only when `ENVIRONMENT=local`,
  for the Docker lab.
- Paths must start with `/`, contain no `..`, `%2f`, `%5c`, `%00` or `%25`,
  and carry no userinfo, query or fragment. Member hrefs must sit directly
  under their collection path.
- Limits:

  | Response | Limit |
  | --- | --- |
  | Multistatus | 4 MiB |
  | Single object | 2 MiB |
  | Multiget response | 8 MiB, else split the batch in half and retry |
  | Discovery | 256 KiB |

- Use quick-xml with namespaces. Reject a DOCTYPE. Never expand external
  entities. Check the root element is `DAV:multistatus` (as in the prior art).
- Status mapping (`http::map_status`):

  | Status | Mapping |
  | --- | --- |
  | 401 | `ReauthRequired` (the sync domain applies the two-strike rule, §7.6) |
  | 403 on a collection | `Permanent` |
  | 404 or 410 on a collection | `Permanent` (`collection_gone`) |
  | 404 on a member | `Missing` |
  | 412 | `Conflict` |
  | 409, or 403 carrying `valid-sync-token` | `SyncTokenExpired` |
  | 429 or 503 | `Transient`, honoring `Retry-After` up to 15 minutes |
  | 3xx | `Permanent` (never follow) |
  | Other 5xx, timeout, TLS failure | `Transient` |

  Messages are fixed strings and never include provider text.
- ETags must be strong. A weak or missing ETag on GET or PUT means the
  resource is re-read after every write, and change detection falls back to
  the `ical_sha256` comparison.

### 6.4 Requests

```rust
impl CalDavHttp {
    pub async fn propfind(&self, auth: &str, path: &str, depth: Depth, props: &[Prop]) -> Result<MultiStatus, E>;
    pub async fn options(&self, auth: &str, path: &str) -> Result<DavCompliance, E>;
    /// RFC 6578. `token=None` lists everything. Returns members, removed hrefs,
    /// the new token and whether the server truncated (507 on the request-URI).
    pub async fn sync_collection(&self, auth: &str, collection: &str, token: Option<&str>)
        -> Result<SyncPage, E>;
    /// RFC 4791 calendar-query with VEVENT time-range and getetag only.
    pub async fn query_window(&self, auth: &str, collection: &str, range: &OccurrenceRange)
        -> Result<Vec<Member>, E>;
    /// RFC 4791 calendar-multiget: calendar-data + getetag for ≤ 50 hrefs.
    pub async fn multiget(&self, auth: &str, collection: &str, hrefs: &[String])
        -> Result<Vec<FetchedResource>, E>;     // missing hrefs come back as Missing
    pub async fn get(&self, auth: &str, href: &str) -> Result<FetchedResource, E>;
    pub async fn put_new(&self, auth: &str, href: &str, ical: &[u8]) -> Result<PutOutcome, E>; // If-None-Match: *
    pub async fn put_if_match(&self, auth: &str, href: &str, etag: &EntityTag, ical: &[u8]) -> Result<PutOutcome, E>;
    pub async fn delete_if_match(&self, auth: &str, href: &str, etag: Option<&EntityTag>) -> Result<(), E>; // 404 = Ok
    /// calendar-query filtered on UID, for UID lookups (import, rewritten hrefs).
    pub async fn find_uid(&self, auth: &str, collection: &str, uid: &str) -> Result<Option<Member>, E>;
}
pub struct PutOutcome { pub etag: Option<EntityTag>, pub location: Option<String>, pub schedule_tag: Option<String> }
```

After every PUT:

- If the response has no strong ETag, or carries a `Location` that differs,
  or the provider may rewrite content, `GET` the resource. If the href 404s,
  call `find_uid`.
- Normalize from the provider's stored copy, never from what was sent. This
  covers servers that change UIDs, hrefs, attendee status or alarms.

### 6.5 Provider profiles (removable) and write safety

The pilot providers (`zoho-eu`, `mailbox-org`) are temporary; the company's
real provider is not chosen yet. Keep everything provider-specific in one
place so a provider is added or removed without touching the sync, mapping or
scheduling code:

- **Generic path first.** The client is plain RFC 4791/6578/6638 CalDAV with
  capability detection at link time (`OPTIONS` DAV classes,
  `supported-report-set`, whether a PUT returns an ETag, whether GET on the PUT
  href returns the same UID). The detected result is stored per account as a
  `CalDavCapabilities` row and drives behavior. Nothing branches on a provider
  name in the domain.
- **One profile table.** `calendar_events::outbound::caldav::profiles` holds a
  `const PROFILES: &[ProviderProfile]` keyed by provider id with only data:
  allowed host, well-known path, personal-calendar fallback (`events/` for
  Zoho), invitation mode (`Server` for Zoho, `Client` for mailbox.org per the
  tests), `trusts_query_filters: bool` (false for Zoho), `stable_put_href:
  bool` (false for Zoho). A profile may only *restrict* the generic path,
  never add a code path.
- **Removing a provider** = delete its `PROFILES` entry, its allowlist entry in
  `services/workspace-auth/employee-connections.mjs`, its FQDNs in the egress
  policies, its web `PROVIDERS` entry and its provider tests. A test asserts
  every provider id appears in all four places or none.
- **Adding the real provider** = one profile entry plus the §17 checklist run
  with a throwaway account.

Write safety, enforced in the client and covered by tests:

- DELETE and conditional PUT take a `ResourceRef` that can only be built from
  a href returned by our own matched read (UID compared client-side). There is
  no API that deletes by query result.
- A sync round that would delete or overwrite more than a small bound
  (e.g. 10 resources or 20 % of a calendar) stops and marks the account for
  review instead of proceeding.
- Provider checks and the release checks write only to throwaway accounts,
  never to a person's real calendar.

## 7. Sync (`domain/caldav.rs`, `outbound/pg/caldav.rs`)

### 7.1 Ports

```rust
pub struct CalDavCalendarLease {
    pub id: Uuid, pub lease_id: Uuid,
    pub binding: CalendarGrantBinding,           // grant_generation = credential generation
    pub account_id: Uuid, pub owner_id: String,
    pub token_identity: CalendarLinkTokenIdentity,
    pub target: Option<ProviderCalendarTarget>,   // None = discovery
    pub is_primary: bool,
    pub change_mode: Option<ChangeMode>,          // SyncCollection | Query
    pub sync_token: Option<String>, pub ctag: Option<String>,
    pub full_scan: bool, pub near_window_done: bool, pub listed: bool,
    pub pending_hrefs: Vec<String>, pub pending_token: Option<String>,
    pub scan_id: Uuid, pub reader_revision: i16,
    pub read_only: bool,
}

pub trait CalDavCalendarReader: Send + Sync + 'static {
    /// Raise when normalization learns to read resources an older revision skipped.
    const READER_REVISION: i16;
    fn discover(&self, auth: &str, origin: &str, collection: &str)
        -> impl Future<Output = Result<CalDavAccountFacts, CalendarProviderError>> + Send;
    fn collection_state(&self, auth: &str, target: &ProviderCalendarTarget)
        -> impl Future<Output = Result<CollectionState, CalendarProviderError>> + Send; // ctag, sync-token
    fn changes(&self, auth: &str, target: &ProviderCalendarTarget, token: Option<&str>)
        -> impl Future<Output = Result<SyncPage, CalendarProviderError>> + Send;
    fn window(&self, auth: &str, target: &ProviderCalendarTarget, range: &OccurrenceRange)
        -> impl Future<Output = Result<Vec<Member>, CalendarProviderError>> + Send;
    /// Fetch and normalize; one result per href, in order.
    fn read(&self, auth: &str, target: &ProviderCalendarTarget, ctx: &NormalizeContext, hrefs: &[String])
        -> impl Future<Output = Result<Vec<(String, CalDavRead)>, CalendarProviderError>> + Send;
}
pub enum CalDavRead {
    Refreshed { etag: String, upsert: Box<CalendarEventUpsert>, skipped: Vec<SkippedOccurrence> },
    Gone,
    Unreadable { etag: Option<String>, field: String },
}
pub struct NormalizeContext {          // from the credential row and calendars row
    pub addresses: Vec<String>, pub link_email: String,
    pub calendar_time_zone: Option<chrono_tz::Tz>, pub access_role: String,
}

pub trait CalDavCalendarRepository: CalendarRepository {
    fn claim_caldav_calendar(&self, lease_id: Uuid, range: OccurrenceRange, reader_revision: i16)
        -> impl Future<Output = Result<Option<CalDavCalendarLease>, Report>> + Send;
    fn renew_caldav_calendar(&self, lease: &CalDavCalendarLease) -> impl Future<Output = Result<(), Report>> + Send;
    fn commit_caldav_discovery(&self, lease: &CalDavCalendarLease, facts: CalDavAccountFacts)
        -> impl Future<Output = Result<OutlookCalendarsChange, Report>> + Send; // reuse the change type (rename to CalendarsChange)
    fn checkpoint_caldav_calendar(&self, lease: &CalDavCalendarLease, progress: CalDavProgress)
        -> impl Future<Output = Result<OutlookCheckpoint, Report>> + Send;     // reuse (rename to SyncCheckpoint)
    fn fail_caldav_calendar(&self, lease: &CalDavCalendarLease, kind: CalendarProviderErrorKind, auth_failure: bool)
        -> impl Future<Output = Result<CalDavFailureOutcome, Report>> + Send;  // {badge_changed, reauth_now}
    fn defer_caldav_calendar(&self, lease: &CalDavCalendarLease, delay: Duration) -> impl Future<Output = Result<(), Report>> + Send;
    fn caldav_queue_depth(&self) -> impl Future<Output = Result<OutlookQueueDepth, Report>> + Send;
}
pub enum CalDavProgress {
    /// The listing is durable: members upserted with scan_id, the hrefs to
    /// fetch (nearest first on a first import), and the token to commit at the end.
    Listed { members: Vec<Member>, removed: Vec<String>, fetch: Vec<String>, token: Option<String>, ctag: Option<String>, near_window: bool },
    /// Fetched hrefs: their upserts committed under the fence, members' etags set.
    Fetched { results: Vec<(String, CalDavRead)> },
    /// Nothing changed (same ctag or empty sync page): just reschedule.
    Unchanged { token: Option<String>, ctag: Option<String> },
    Finish,
    Reset,
}
```

`OutlookCalendarsChange`, `OutlookCheckpoint`, `OutlookQueueDepth`,
`SkippedOccurrence` and `nearest_first` are provider-neutral. Move them to
`domain/sync_progress.rs` and keep `pub use` aliases in `outlook.rs` so
upstream merges stay small.

Add `CalendarEventWrite::CalDavSync { lease: Box<CalDavCalendarLease>, upsert: CalendarEventUpsert }`
(`#[cfg(feature = "caldav")]`). The Postgres arm calls `fence_caldav` and then
the shared upsert, exactly as the `OutlookSync` arm does.

### 7.2 Claim (Postgres)

`claim_caldav_calendar` mirrors `claim_outlook_calendar`, with these
maintenance steps, each cheap when nothing needs it:

1. Accounts with `provider='caldav'` whose link is inactive or whose
   credential row is missing are disabled (the disable path).
2. Work rows whose `(sync_generation, credential_generation)` differ from
   `(link.sync_generation, credentials.generation)` are reset, as
   `calendar_outlook_work` rows are. This is a safety net; the PUT route
   already resets them. Rows whose `ends_at` falls behind the maintenance
   window's end are rolled forward at month boundaries.
3. An account in `reauth_required` returns to `pending` only when the
   credential generation changed.
4. Pick one due row per account with no live lease (same SQL shape as
   Outlook) and set `lease_until=now()+3 min`.
5. Flip the account to `syncing` only on change.

The lease carries `binding`, the target built from the `calendars` row,
`token_identity`
(`provider=CalDav`, `binding=Some`, `email_address=link.email_address`) and
`read_only = access_role = 'reader'`.

### 7.3 Round algorithm (`CalDavCalendarSync::run_claim`)

The token comes from `CalDavCredentialTokens`. A heartbeat renews every 30
seconds, as in Outlook.

**Discovery lease** (`target=None`):

1. Run `reader.discover`. `commit_caldav_discovery` upserts collections
   (insert `calendars` rows with v7 ids and a work row each; mark vanished
   collections `is_deleted`, which retires their events), stores addresses
   and features on the credential row, and resolves `scheduling_mode`
   ([§9.1](#91-mode)).
2. Rerun it every 6 hours, immediately after a credential change, and when a
   calendar lease reports `collection_gone`.

**Calendar lease:**

1. If `pending_hrefs` is not empty: take up to 50 (25 on a first import's near
   window), run `reader.read`, and checkpoint `Fetched`. The checkpoint
   transaction:
   - fences;
   - upserts each `Refreshed` through the `CalDavSync` write;
   - retires the source for `Gone`;
   - retires any stored source for `Unreadable` and keeps the member with its
     etag, so the resource is not refetched until its etag changes or
     `READER_REVISION` rises;
   - sets member etags and removes the hrefs from `pending_hrefs`.
2. Else if `listed`: checkpoint `Finish`. In one transaction:
   - commit `pending_token` to `sync_token` and the ctag;
   - on a full scan, delete members with `scan_id <> current` and retire their
     sources;
   - set `calendars.synced_at` and clear its sync error;
   - set the account to `ready` when every calendar is synced;
   - set `next_run_at` (§7.5).
3. Else list:
   - **First import and full scans**, in two steps:
     1. If `features.sync_collection`, run `changes(token=None)` and follow
        truncation pages until complete. Keep the final token as
        `pending_token` and every member, so changes during the scan are
        caught next round.
     2. While `!near_window_done`, run `window(near_window)` and put those
        hrefs first in `fetch`, ordered with `nearest_first` using the
        query's time-range only as a hint.

     Then fetch every member whose etag differs from the stored member. A
     new member counts as differing.
   - **Incremental with sync-collection:** run `changes(token)`. Removed hrefs
     go to `removed`; changed members go to `fetch`. On `SyncTokenExpired`,
     checkpoint `Reset` (full scan, token NULL). Keep projections until the
     new scan's `Finish` prunes them, so nothing blinks out.
   - **Incremental without sync-collection:** if `features.ctag` and
     `collection_state.ctag` equals the stored ctag, checkpoint `Unchanged`.
     Otherwise run `window(target.range)`. A member missing from the window
     listing is removed, because the projection only covers the window. A new
     or different etag goes to `fetch`.
   - A listing that fails or is oversized is an error, never an empty
     calendar (invariant from the prior art).
   - The checkpoint `Listed` stages members, `pending_hrefs`, `pending_token`
     and `listed=true` atomically.

Unchanged rounds write nothing to events and send no refresh.
`OutlookCalendarsChange` (renamed `CalendarsChange`) refreshes viewers only
when a badge changed. Event changes reach viewers through the projection relay
(M4).

### 7.4 Windows

The maintenance horizon (`OccurrenceRange::maintenance_horizon`: −365 days to
month_ceil(+730 days)) is the backfill window. A first import reads
`OccurrenceRange::near_window` first.

Resources whose events fall wholly outside the window, as found by
normalization after fetching from a sync-collection listing, are stored as
members with etags but produce no projection. The window roll on month
boundaries resets `full_scan` so they are re-evaluated.

### 7.5 Intervals and limits

| Setting | Default | Notes |
| --- | --- | --- |
| `CALDAV_POLL_INTERVAL_SECS` | 120 | Writable collections; min 30 |
| read-only/subscription collections | 900 s | `SYSTEM_CALENDAR_SYNC_INTERVAL` is not used; providers' read-only group calendars are people's schedules |
| discovery | 6 h | plus on credential change and `collection_gone` |
| `CALDAV_SYNC_LOOPS` | 4 | claim loops per process; 2-second idle sleep as Outlook |
| per-account request gate | 120 requests/min | `calendar_ratelimit.rs` Redis pattern keyed `caldav:{link_id}` in Dragonfly; refusal = `Deferred` |
| failure backoff | 30 s × 2^attempts, cap 900 s | as `fail_outlook_calendar` |

### 7.6 Failures, badges, reauth

- Transient and permanent failures increment `calendars.consecutive_sync_failures`
  and set `last_sync_error_kind`. The badge shows from
  `CALENDAR_SYNC_FAILURE_BADGE_THRESHOLD` (3) on, exactly as upstream.
- **Two-strike 401:** the first 401 is `Transient` and sets
  `credentials.consecutive_auth_failures=1`. A second 401 within any later
  round, with no success in between, sets `credentials.state='rejected'`,
  `rejected_at`, and the account to `reauth_required`.
  `sync_health::account_failure` already maps that to `ReauthRequired`. A
  success resets the counter.
- Unreadable resources are logged with `rejected_field` and skipped, like
  Outlook: the rest of the calendar syncs. The case list is in §8.4.
- `collection_gone`: mark the calendar `is_deleted` after discovery confirms
  it, which retires its events.

### 7.7 Projection, change log, refresh

The shared upsert writes the change log and occurrences. The M4 trigger queues
`calendar_projection_outbox` for `caldav` rows, and `CalendarProjectionRelay`
publishes `macro.calendar` and calls `GatewayCalendarRefresh`, so viewers get
`refresh_calendar/synced`. The relay runs when CalDAV sync or writes are on
(`config::CalendarLoops`, §10).

Add `CalendarProvider::uses_projection_relay()` (`Outlook | CalDav`) and use
it wherever upstream compares with `CalendarProvider::Outlook` to skip direct
publishes, for example `mutations.rs:137` `announce_retirements`.

## 8. iCalendar mapping

### 8.1 Lossless tree (`domain/caldav/ical.rs`)

Write a small RFC 5545 content-line parser instead of reusing the `ical` crate
used by `crates/email`, which loses unknown components and original spelling.

```rust
pub struct Component { pub name: String, pub properties: Vec<Property>, pub components: Vec<Component> }
pub struct Property {
    pub name: String,                         // upper-cased
    pub params: Vec<(String, Vec<String>)>,   // order kept, values unquoted
    pub value: String,                        // raw (escaped) value text
    raw: Option<String>,                      // original unfolded line; Some until edited
}
pub fn parse(bytes: &[u8]) -> Result<Component, IcalError>; // VCALENDAR root, UTF-8, ≤ 2 MiB, ≤ 2000 components
pub fn serialize(root: &Component) -> String;               // CRLF, fold at 75 octets on char boundaries
```

- Unfold CRLF or LF followed by a space or tab.
- Handle quoted parameter values containing `:`, `;` and `,`.
- Unmodified properties serialize from `raw`, so an edit changes only what it
  touches. Edits clear `raw`.
- Text escaping and unescaping helpers move here from `ics.rs` (keep `ics.rs`
  calling them).

### 8.2 Read mapping (`normalize.rs`)

`normalize(tree, href, etag, ctx, target) -> Result<NormalizedResource, Unreadable>`:

| iCalendar | Macro (`CalendarEvent`/override/attendee) |
| --- | --- |
| `UID` | `ical_uid`. Missing → Unreadable(`UID`). Several distinct UIDs in one resource → Unreadable(`UID.multiple`). |
| master `VEVENT` (no `RECURRENCE-ID`) | event. Overrides only (an invitation to single instances): synthesize a master from the earliest override with `RDATE` = every override's `RECURRENCE-ID`. Mark `raw_payload.synthetic_master=true` and make series-level writes `ProviderRejected`. |
| `SUMMARY`, `DESCRIPTION`, `LOCATION` | title, description (plain text; `X-ALT-DESC;FMTTYPE=text/html` is preferred when present, since the renderer already sanitizes HTML), location |
| `STATUS` | `TENTATIVE`/`CONFIRMED`/`CANCELLED`, default confirmed |
| `CLASS` | `PUBLIC`→public, `PRIVATE`→private, `CONFIDENTIAL`→confidential, absent→default |
| `TRANSP` | `TRANSPARENT`/`OPAQUE`, default opaque |
| `DTSTART`/`DTEND`/`DURATION` | `EventTime::Timed{starts_at, ends_at, time_zone}` or `AllDay{start_date, end_date}`. A missing `DTEND` means +1 day for all-day and equal to the start for a timed event (point event, allowed since `20261008012008`). `DTEND < DTSTART` → Unreadable. |
| `TZID` | Resolved in order: IANA name; trailing `Area/City` of prefixed IDs (`/mozilla.org/…/Europe/Berlin`); Windows name (`time_zone::windows`); the VTIMEZONE's `X-LIC-LOCATION`; otherwise match the VTIMEZONE observances against the calendar zone, then common zones, over the event's years. Failing all of these → Unreadable(`DTSTART.TZID`). |
| floating time (no `Z`, no `TZID`) | the calendar's `calendar-timezone`, else the owner's time zone preference (`calendar_time_zone_preferences`), else UTC. `raw_payload.floating=true`. |
| `RRULE`, `RDATE`, `EXDATE` | `recurrence_lines` as `NAME;PARAMS:VALUE` strings, as Google stores them |
| `RECURRENCE-ID` components | `CalendarEventOverride` (`recurrence_id` = master-start-relative `EventStart::occurrence_key()`, `original_time`, changed fields only, `status` cancelled when `STATUS:CANCELLED`). `RANGE=THISANDFUTURE`: apply it to its own instance only and report `SkippedOccurrence{field:"RECURRENCE-ID.RANGE"}` for the following ones. |
| `ORGANIZER` | `organizer_email` (strip `mailto:`, lowercase), `organizer_name` (`CN`). Also an attendee row with `is_organizer` when it is listed as an `ATTENDEE`. |
| `ATTENDEE` | `email`, `display_name` (`CN`), `response_status` from `PARTSTAT` (`ACCEPTED`/`DECLINED`/`TENTATIVE`/`NEEDS-ACTION`; `DELEGATED` and unknown → needs_action), `is_optional` (`ROLE=OPT-PARTICIPANT` or `NON-PARTICIPANT`), `is_self` (address ∈ `ctx.addresses` ∪ link email). `CUTYPE=ROOM`/`RESOURCE` are kept as attendees with `raw_payload` intact. Attendees beyond 500 are dropped with a warning. |
| `SEQUENCE` | `sequence` (default 0) |
| `LAST-MODIFIED`, else `DTSTAMP`, else `CREATED` | `source_updated_at` |
| `CONFERENCE` (RFC 7986), `X-GOOGLE-CONFERENCE`, `X-MICROSOFT-SKYPETEAMSMEETINGURL`, a join URL in `LOCATION`/`URL` | `conference_url` (validated https), `conference_provider`: `google_meet` for `meet.google.com`, `microsoft_teams` for `teams.microsoft.com`, else `other`. A Macro call link is recognized by `meeting_links` as today. |
| `VALARM` | `EventReminders`: each `ACTION:DISPLAY` or `AUDIO` → popup, `ACTION:EMAIL` → email, with relative `TRIGGER` before the start (`-PT…`) converted to minutes and capped at 4 weeks. Absolute or after-start triggers are ignored. No VALARM means `use_default=true` when the calendar has default alarms, else empty overrides. |
| `X-MACRO-SNAPSHOT:1` | `is_snapshot` (Google's `macroSnapshot` equivalent), with the same "only while it holds what the import wrote" rule as `import::is_snapshot` |
| `X-MICROSOFT-CDO-BUSYSTATUS:OOF` | `transparency=opaque`, `event_type` stays default (§11 open question) |
| everything else | kept in the tree and in `raw_payload.ical`, rewritten unchanged |

Set `is_read_only = target.is_read_only`. Set
`source.observed_access_role = target.observed_access_role`. Set
`calendar_id`, `source_link_id` and `owner_id` from the target. Set
`creator_email = organizer_email`.

**Guest policy:** the default `GuestPolicy`. Capabilities are governed by
§8.6.

### 8.3 Expansion (`expand.rs`)

```rust
pub fn expand(master: &MasterTimes, rules: &[String], overrides: &[CalendarEventOverride],
              range: &OccurrenceRange) -> Result<Expanded, Unreadable>;
pub struct Expanded { pub occurrences: Vec<CalendarOccurrence>, pub skipped: Vec<SkippedOccurrence>, pub truncated: bool }
```

- Use `rrule` 0.14 (workspace dependency). Build an `RRuleSet` from `DTSTART`
  in its resolved `Tz`, with every `RRULE`, `RDATE` and `EXDATE`. Value types
  (DATE or DATE-TIME) must match `DTSTART`. `EXDATE` and `RDATE` with their
  own `TZID` are converted to `DTSTART`'s zone.
- `UNTIL` in UTC against a zoned start follows RFC 5545 (inclusive).
- Expand only within `range`, capped at 2,000 instances per series per window.
  Over the cap → `truncated=true`; store what fits and log, as Google is
  bounded by its instances page limit.
- Overrides replace instances by `recurrence_id`. A cancelled override marks
  the instance `is_cancelled`. An override whose `RECURRENCE-ID` the rule does
  not produce is still an occurrence (RFC 5545 allows it).
- `occurrence_key` must equal `EventStart::occurrence_key()` of the original
  start (RFC 3339 UTC for timed, `YYYY-MM-DD` for all-day). Mutation scopes
  pass these keys back as `original_start`.

### 8.4 Unreadable cases (skip and retire, never fail the calendar)

- invalid UTF-8;
- size over 2 MiB;
- no `VEVENT`;
- missing `UID` or `DTSTART`;
- unresolvable `TZID`;
- `DTEND` before `DTSTART`;
- invalid `RRULE`;
- recurrence expansion error.

`VTODO`- or `VJOURNAL`-only resources are not events. They are kept as
members and produce no projection.

### 8.5 Writes (`write.rs`)

Every write edits a tree read from the provider (GET with ETag) and PUTs it
with `If-Match`, except creation (`If-None-Match: *`).

```rust
pub fn new_resource(draft: &CalendarEventDraft, uid: &str, organizer: &Organizer, now: DateTime<Utc>) -> Component;
pub fn apply_patch(tree: &mut Component, scope: PatchScope, patch: &CalendarEventPatch, now: DateTime<Utc>) -> Result<PatchEffect, WriteRefusal>;
pub fn exclude_instance(tree: &mut Component, original_start: &str) -> Result<(), WriteRefusal>;
pub fn truncate_before(tree: &mut Component, original_start: &str) -> Result<TruncateEffect, WriteRefusal>; // NothingLeft => DELETE
pub fn set_partstat(tree: &mut Component, scope: PatchScope, me: &[String], status: AttendeeResponseStatus) -> Result<(), WriteRefusal>;
pub fn add_attendees(tree: &mut Component, scope: PatchScope, guests: &[CalendarAttendeeInput]) -> Result<Vec<String>, WriteRefusal>;
pub enum PatchScope { Series, Instance { original_start: String } }
pub struct PatchEffect { pub significant: bool, pub attendees_added: Vec<String>, pub attendees_removed: Vec<String> }
```

New resources:

- `PRODID:-//Macro//Calendar//EN`, `VERSION:2.0`, `CALSCALE:GREGORIAN`.
- One VTIMEZONE per TZID used (`vtimezone.rs`). The generator scans chrono-tz
  transitions by bisection over the series' first year to
  `min(UNTIL, +5 years)` and emits explicit `STANDARD`/`DAYLIGHT` observances.
  A test checks that re-parsing and expanding gives identical instants.
- `UID = "macro-{key}@{CALDAV_UID_DOMAIN}"` and href `macro-{key}.ics`, where
  `key` is `draft.idempotency_key` or a new v7.
- `DTSTAMP`, `CREATED`, `LAST-MODIFIED`, `SEQUENCE:0`.
- `ORGANIZER;CN=<name>:mailto:<link email>` when there are attendees. The
  organizer is also listed as an attendee with `PARTSTAT=ACCEPTED`
  (`ensure_organizer_attendee` already adds it to the draft).
- `ATTENDEE;CN=…;ROLE=REQ-PARTICIPANT|OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE`.
- `CLASS`, `TRANSP`.
- `VALARM ACTION:DISPLAY` (popup) or `ACTION:EMAIL` (`SUMMARY`,
  `DESCRIPTION`, `ATTENDEE:mailto:<self>`) with `TRIGGER:-PT{n}M`.
  `use_default` writes no alarm.
- In client scheduling mode, every `ATTENDEE` other than the organizer carries
  `SCHEDULE-AGENT=CLIENT`, so an RFC 6638 server does not also send
  invitations.

Patches:

- `Series` edits the master.
- `Instance` edits the override for that `RECURRENCE-ID`. If none exists,
  copy the master's properties except `RRULE`/`RDATE`/`EXDATE`, then set
  `RECURRENCE-ID` (same value type and TZID as `DTSTART`) and the new
  `DTSTART`/`DTEND`.
- Changing the start of a series shifts overrides' `RECURRENCE-ID`s only when
  the rule keeps the same instants. Otherwise refuse with
  `ProviderRejected("Edit occurrences separately")`, as Google refuses
  ambiguous moves.
- `recurrence_lines` replaces `RRULE`/`RDATE`/`EXDATE` verbatim after
  validation by `rrule`.
- `conference: Removed` strips `CONFERENCE`, `X-GOOGLE-CONFERENCE`,
  `X-MICROSOFT-*URL` and clears the join line written by Macro.
  `ProviderDefault`, `GoogleMeet` and `MicrosoftTeams` → `ProviderRejected`
  (capability says none).
- `out_of_office` → `ProviderRejected`. `guest_policy` → `ProviderRejected`
  (same as Outlook).
- **Significant changes** (time, recurrence, location, attendees added or
  removed, status) increment `SEQUENCE` and reset other attendees' `PARTSTAT`
  to `NEEDS-ACTION` with `RSVP=TRUE` (RFC 5546 §2.1.4). Always set
  `DTSTAMP`/`LAST-MODIFIED`.

**Instance delete:** add `EXDATE` (matching value type and TZID), remove the
override, increment `SEQUENCE`.

**Truncate:** set `UNTIL` (UTC for zoned starts, `DATE` for all-day) to just
before the original start. Drop `RDATE`/`EXDATE`/overrides at or after it,
and drop `COUNT`. If no instance remains, `DELETE`.

**RSVP:** find the attendee whose address is in `ctx.addresses` ∪ link email
(the override for `ThisEvent`, created when needed), set `PARTSTAT`, and drop
`RSVP=TRUE`. Never touch `SEQUENCE`. `CalendarRsvpScope::All` edits the
master and every override that lists the same attendee.

### 8.6 Capabilities

```rust
impl CalendarCapabilities {
    pub fn caldav() -> Self {
        Self { conference_provider: None, remove_conference: true, auto_decline: false,
               email_reminders: false, custom_recurrence: true, reset_rsvp: true, guest_policy: false }
    }
}
```

In `ViewerCapabilities::for_access` and `for_guest`
(`domain/capabilities.rs`):

- **Organizer, or no attendees:** everything except `set_guest_policy`.
  `rsvp` is true when the organizer is also an attendee, because CalDAV
  stores the organizer's `PARTSTAT` like anyone else's.
- **Guest:** `rsvp: true` only, as for Outlook. In RFC 6638 a server delivers
  only `PARTSTAT` changes from attendees, so detail edits would never reach
  the meeting.

`OwnedInbox` gains `aliases: Vec<String>` (from
`calendar_caldav_credentials.calendar_user_addresses`).
`OwnedInbox::matches` checks the email and its aliases, so organizer and self
detection work when the provider lists an alias. Fill it in `owned_inboxes`
queries for CalDAV accounts. It stays empty for Google and Outlook.

## 9. Invitations and scheduling

### 9.1 Mode

`scheduling_mode` per credential row is resolved at discovery. The first rule
that matches wins:

1. `CALDAV_SCHEDULING_MODES` override for the origin (for example
   `https://calendar.zoho.eu=server,https://dav.mailbox.org=server`). Values:
   `server`, `client`, `auto`.
2. `auto`: `server` when `features.auto_schedule && features.schedule_outbox`,
   else `client`.

The release checks (§15) decide the configured values per provider. The plan
keeps both paths because duplicate or missing invitations are the main risk.

### 9.2 Server mode

Macro only PUTs; the provider delivers `REQUEST`, `CANCEL` and `REPLY`. Macro
sends nothing and writes no `SCHEDULE-AGENT`. The PUT response may carry
`Schedule-Tag`; keep it in `raw_payload`. Read the provider's
`SCHEDULE-STATUS` on attendees after the re-read. A status starting with `3.`
or `5.` is logged as `invitation_delivery_failed` with the attendee count
only.

### 9.3 Client mode (Macro sends iMIP)

The mutation path computes the iTIP messages from the before and after trees
(`itip::messages(before, after, actor, scope) -> Vec<ItipMessage>`):

| Change | Message |
| --- | --- |
| organizer creates or updates with attendees | `REQUEST` (full event incl. overrides) to every attendee except the organizer and declined-and-removed ones |
| attendees added | `REQUEST` to the new attendees (RFC 5546 allows the full event) |
| attendees removed | `CANCEL` to the removed ones |
| organizer deletes series, instance or truncates | `CANCEL` (series, or the `RECURRENCE-ID`) to all attendees |
| attendee RSVP | `REPLY` with only their `ATTENDEE` to the `ORGANIZER` |
| attendee deletes their copy | `REPLY` with `PARTSTAT=DECLINED` to the organizer (as Google does) |

Messages are inserted into `calendar_caldav_itip_outbox` in the transaction
that persists the provider echo (`CalendarRepository::upsert_event` gets an
`itip: Vec<ItipOutboxRow>` side input for CalDAV writes; a new
`persist_caldav_write` method keeps upstream signatures).

`CalDavItipSender` runs in calendar_service:

- It claims due rows (`FOR UPDATE SKIP LOCKED`, 2-minute lease) and calls I4
  with `idempotencyKey = id`.
- On success it sets `sent_at`. Transient failures retry with backoff up to 24
  hours.
- Permanent failures (`4xx` other than 429, or the link inactive) set
  `failed_at`.

Subject and body use the event title and time in the organizer's time zone.
Text is localized server-side in English only, matching
`event_forward.rs` constants; leave a TODO hook for German. iTIP bodies
contain `METHOD`, a single `VEVENT` set for the affected UID, and no `VALARM`
(RFC 5546).

### 9.4 Inbound iTIP (client mode)

`CalDavItipConsumer` reads `pg_queue` queue `calendar_caldav_itip` (I5) with
visibility 60 s and max receives 5, matching DSS's `DISPATCH_SETTINGS`. Per
message it parses the ICS, finds the link's CalDAV account, and applies:

- `REPLY`:
  - The UID must exist in a writable collection of this account, organized by
    one of its addresses.
  - The sender must equal the replying attendee's address, else ignore. This
    prevents spoofed answers.
  - It applies only when the reply's `SEQUENCE` ≥ the stored one.
  - It sets that attendee's `PARTSTAT` in the master or override via GET →
    `set_partstat` → PUT `If-Match`, retrying a 412 once.
- `CANCEL` for a copy the account attends:
  - The sender must be the stored `ORGANIZER`.
  - Set `STATUS:CANCELLED` on the series or override, or `EXDATE` for an
    instance.
- `REQUEST` update for an existing copy:
  - The sender must be the stored organizer, with `SEQUENCE` ≥ stored.
  - Replace the components and keep the account's own `PARTSTAT` unless the
    change is significant.
- `REQUEST` for an unknown UID:
  - Not added automatically ([§18 Q2](#18-open-questions-for-a-decision)).
  - The email shows the invitation, and "Add"/RSVP import it (§9.5).
- `COUNTER`: ignored (upstream offers no approve action).

In server mode the consumer drops messages: the provider already applied
them.

### 9.5 Invitation resolution, RSVP and add from email

`crates/calendar_events/src/outbound/pg/invitations.rs` filters
`source_kind IN ('google','outlook')` and "active Google-backed calendar".
Widen it to `caldav`, so `InvitationService::resolve` finds the CalDAV copy
through `calendar_meeting_uid` and RSVP from the email card goes through the
normal mutation. In server mode the provider typically places invitations in
the calendar itself; check this in §17.

`import_event` (CalDAV):

1. Run `find_uid` in the primary collection. If found → `AlreadyHeld`.
2. Otherwise PUT the snapshot (`If-None-Match`) with `X-MACRO-SNAPSHOT:1`,
   the real organizer, and self as the only attendee with
   `PARTSTAT=ACCEPTED`, as the Google import does.

This serves channel-share copies and `METHOD:PUBLISH` files. To accept a
`REQUEST` that is not yet on the calendar, import it with the attendee list
from the invitation and `PARTSTAT=<answer>`. Then client mode queues a
`REPLY`; in server mode the provider replies.

### 9.6 Upstream features that stay provider-specific

Organizer-copy guest-policy alignment, the Outlook replacement and automatic
decline flows, and Google `stop_watch_channel` all stay as they are. For
CalDAV:

- `stop_watch_channel` → `Ok(())`.
- The `CalendarReplacementProvider` impl keeps delegating to Outlook only.
  `replacement.rs` already refuses non-Outlook targets.
- `copy.rs:81` (`provider != Google` → refused) gains `CalDav` as allowed.

## 10. calendar_service self-host mode

### 10.1 Config (`services/calendar_service/src/config.rs`)

Each addition defaults to upstream behavior:

```rust
/// Providers this task composes. Upstream: google,outlook.
#[macro_config_default(CalendarProviderSet::upstream())]
pub calendar_providers: CalendarProviderSet,     // env CALENDAR_PROVIDERS="caldav"
/// sqs (upstream) | postgres (pg_queue).
#[macro_config_default(QueueBackend::Sqs)]
pub calendar_queue_backend: QueueBackend,
/// Comma-separated https origins CalDAV may reach; empty disables CalDAV.
#[macro_config_default(String::new())]
pub caldav_allowed_origins: String,
#[macro_config_default(120)] pub caldav_poll_interval_secs: u32,
#[macro_config_default(4)] pub caldav_sync_loops: u16,
#[macro_config_default(String::new())] pub caldav_scheduling_modes: String,
/// Domain part of UIDs Macro mints.
#[macro_config_default(String::new())] pub caldav_uid_domain: String,
/// Origin used in booking links instead of the hard-coded hosted origins.
#[macro_config_default(None)] pub scheduling_public_origin: Option<String>,
/// Secret name (MACRO_SECRETS_DIRECTORY file) holding the CalDAV key set.
pub caldav_credential_keys: Option<LocalOrRemoteSecret<CalDavCredentialKeys>>,
```

- `AUTHENTICATION_SERVICE_SECRET_KEY` stays required by upstream config. In
  self-host its secret file holds a random placeholder, because no auth
  service is composed when `calendar_providers` lacks Google and Outlook.
- Extend `OutlookLoops` into `CalendarLoops { google, outlook_sync, caldav_sync, relay, itip }`:
  - `relay = calendar_sync && (outlook_sync || outlook_writes || caldav)`;
  - `itip = calendar_sync && caldav`.
- Unit-test the matrix in `config/test.rs`.

### 10.2 Composition (`main.rs`)

Keep upstream code paths and branch on `calendar_providers`. Put new
composition in `services/calendar_service/src/selfhost.rs` (fork-owned):

- **Google** (outbox scheduler, SQS backfill workers, `GoogleCalendarClient`,
  `CalendarRateLimiter`): composed only when `providers.google`. Otherwise the
  mutation provider slot holds `UnconfiguredProvider` (new, in
  `calendar_events::domain::providers`), which returns
  `CalendarProviderError::new(Permanent, "provider not configured")` for every
  method.
- **Outlook:** `email_api_client` only when `providers.outlook`, else
  `UnconfiguredProvider`.
- **CalDAV:** `CalDavClient` (mutations), `CalDavCalendarSync` × `caldav_sync_loops`,
  a queue-depth tick, `CalDavItipSender`, `CalDavItipConsumer`.
- `CalendarProviders<G, O, C>` gains `caldav: C`. Add the third arm to every
  method in `providers.rs`.
- **Tokens:** `SelfHostCalendarTokens { caldav: CalDavCredentialTokens, upstream: Option<CalendarTokenProviderAdapter> }`.
  `upstream` is built only when Google or Outlook is enabled, which avoids
  `AuthServiceClient` and `AuthServiceUrl`.
- **Queues** (`calendar_queue_backend=postgres`):
  - The backfill queue is not composed (Google only).
  - `LinkManagerReauthNotifier` becomes an enum
    `ReauthNotifier { Sqs(..), Postgres(PgQueue "link_manager"), Disabled }`.
    CalDAV never notifies through it (I6). Use `Postgres` only if the mail
    project consumes `link_manager` from `pg_queue`, else `Disabled`.
  - No `aws_sdk_sqs::Client` is constructed in postgres mode.
  - The Secrets Manager client stays: `MACRO_SECRETS_DIRECTORY` already
    switches it to a directory source.
- **Kafka:** unchanged (`KAFKA_TRANSPORT=plaintext`).
- **Scheduling base URL:** `scheduling_public_origin` overrides the
  `match config.environment` block.
- **Internal routes:** `services/calendar_service/src/api/caldav_internal.rs`,
  mounted under `/internal/caldav` and authorized by the existing internal API
  key (`InternalAuthConfig`), never by user JWTs. Add them to `openapi.rs`
  swagger with `utoipa` annotations:

  | Route | Purpose |
  | --- | --- |
  | `PUT /internal/caldav/accounts/{link_id}` | body `CalDavAccountRequest { user_id, provider, username, password, collection_url }` |
  | `DELETE /internal/caldav/accounts/{link_id}` | remove the connection |
  | `GET /internal/caldav/accounts/{link_id}` | → `CalDavAccountStatus` |
  | `GET /caldav/accounts` | user-authenticated; the requester's CalDAV accounts for the web ([§12](#12-web-changes)), e.g. `[{linkId, emailAddress, syncStatus, failure, managedByAdministrator: true}]` |

The router is mounted at `/` and `/calendar`, so the gateway needs no rewrite.

### 10.3 DSS

- Set `OVERRIDE_CALENDAR_SERVICE_URL=http://workspace-calendar:8080`
  (component patch), so DSS's `mutation-client` reaches calendar_service.
- DSS reads need the CalDAV source kind wherever SQL lists provider kinds.
  This is the same code; see the sweep in §11.
- Reminders need nothing new. DSS already sweeps `calendar_event_reminder_firings`
  for every source kind. `delivers_email` (`pg.rs:4922`) stays false for
  CalDAV, so email reminders are Macro's own.

## 11. Provider abstraction sweep (Rust)

Add `CalendarProvider::CalDav` with `#[serde(rename = "caldav")]`
(`schemars` and `utoipa` derive with it):

- `from_link`: unchanged (it must not map `IMAP`, since an IMAP link has no
  calendar unless credentials exist).
- Add `CalendarProvider::from_account(&str) -> Option<Self>` for
  `calendar_accounts.provider` values (`google`, `outlook`, `caldav`).
- `link_provider()`: `CalDav` → `"IMAP"`.
- Helpers:
  - `uses_projection_relay()`
  - `organizer_may_rsvp()` (Google, CalDav)
  - `guests_may_edit()` (Google)
  - `supports_import()` (Google, CalDav)

Add `CalendarEventSource::CalDav(ProviderEventSource)` with `kind() = "caldav"`.

Update every match on these enums, and every SQL that lists provider literals.
Today's sites (re-run the greps; the list drifts with upstream):

- `grep -rn "CalendarProvider::\|CalendarEventSource::" crates services --include=*.rs`.
  Match sites are in `domain/providers.rs`, `domain/mutations.rs` (87, 137,
  818, 986), `mutations/{copy,guest_policy,invite,replacement}.rs`,
  `domain/capabilities.rs`, `outbound/pg.rs` (337, 731, 809, 1818, 2497, 2660,
  2911, 3299, 4843, 4922), `outbound/pg/outlook.rs`,
  `graphql_calendar/src/objects.rs:605`, and both `calendar_tokens.rs`
  (calendar_service and email_service).
- `grep -rn "'google','outlook'\|'GMAIL', 'OUTLOOK'\|provider = 'google'\|provider='outlook'" crates services --include=*.rs`.
  Sites are in `outbound/pg.rs` (2435, 2450, 2620, 2899, 2983, 3133, 3873),
  `outbound/pg/invitations.rs`, and `crates/email/src/outbound/mailbox_pg/lifecycle.rs`.

  Rule: where a query picks calendar links by `email_links.provider`, change
  it to join `calendar_accounts` and filter on `calendar_accounts.provider IN
  ('google','outlook','caldav')`. IMAP links without a CalDAV account must
  stay invisible to calendar reads, as the rollout floor in
  `docs/architecture/imap-engine.md` requires.
- `pg.rs:4843`: `CalendarReminderContext.provider` uses `from_account`.
- `outbound/pg/sync_health.rs` `account_failure`: add
  `("caldav", "error") => Some(Permanent)`, documented as Outlook-like
  per-calendar errors. Choose deliberately and test it.
- GraphQL: add `GraphqlCalendarProvider::Caldav` and its `From` arm. Mirror
  `CalendarCapabilities::caldav()`.
- OpenAPI: `CalendarProvider` gains `caldav` in both DSS and calendar_service
  swagger. Regenerate the web clients (`service-calendar`, `service-storage`
  generated schemas) with the repo's generators.
- `calendar_scheduling`: `macro_services/sync_health.rs` gate and creation
  calendar rules work unchanged once `sync_health` knows CalDAV.
  `booking-accounts` "videoMeetings" is false for CalDAV (no conference
  provider). A Macro call link is the CalDAV booking meeting option; wire
  `MeetingLinkProvider` as for Outlook calendars without Teams.

## 12. Web changes (`apps/web/src`)

Prerequisites (shared with mail, I7):

- Remove the `MODE !== 'selfhost'` gates in `lib/queries/calendar/calendars.ts:79`
  and `features/calendar/hooks/use-calendar-sources.ts:54` behind a build flag
  `VITE_ENABLE_SELFHOST_CALENDAR` (default false; `true` in `.env.selfhost`
  only when the component is installed; add it to `selfhost-flags.py`).
- Mail removes the links gate.

| File | Change |
| --- | --- |
| `features/calendar/types.ts:38` | `provider?: 'google' \| 'outlook' \| 'caldav'` |
| `lib/queries/calendar/graphql/map.ts:178-205` | maps `CALDAV` → `caldav` (enum regenerated) |
| `lib/queries/calendar/caldav-accounts.ts` (new) | `useCalDavAccountsQuery()` → `GET {calendar}/caldav/accounts`, refetched on `refresh_calendar/synced` for its links |
| `features/calendar/hooks/use-calendar-accounts.ts` | `CalendarProvider = EmailLink['provider']`. Keep an IMAP link when `useCalDavAccountsQuery` lists it. New action `'managedByAdministrator'` for CalDAV (no OAuth). `stoppedSyncing` = `syncStatus === 'reauth_required'`. Update the doc comment that says IMAP has no calendar. |
| `features/calendar-view/components/SetupStatus.tsx` | `isWorkingCalendar`/`ownLinks` accept IMAP links with a CalDAV account. State `reauth` for CalDAV renders `calendar.caldavCredentialsRejected` with no button. `startSetup` is never called for CalDAV. |
| `features/calendar/calendar-settings.tsx:174-180` | In self-host show `ConnectedCalendars` (visibility, colors, busy toggles, sync errors) with `canManage=false` and the administrator note above it, instead of hiding the list. |
| `features/calendar/components/connected-calendars.tsx` | Hide Enable/Disconnect when `!canManage`. |
| `features/calendar/components/CalendarSettingsDropdown.tsx:79-122,259` | `runAccountAction('managedByAdministrator')` shows the existing `workspaceAdmin.managedByAdministrator` toast. Accounts group visible in self-host, read-only. |
| `features/calendar-view/views/mobile/calendar-settings-page.tsx:121,131-133` | `calendarProviderLabel(provider)` helper (new `features/calendar/utils/provider-label.ts`): google → `calendar.googleCalendar`, outlook → `calendar.outlookCalendar`, caldav → `calendar.caldavCalendar`. |
| `lib/queries/calendar/first-sync.ts:68-85`, `lib/core/component/AI/component/tool/calendar/DraftComposer.tsx:133-136` | Accept IMAP links that have a CalDAV account. |
| `lib/queries/calendar/calendars.ts:124-130` | Poll at 30 s when any calendar is `outlook` or `caldav`. |
| `features/calendar/primitives/create-composer-conference.ts:43-56`, `EventPropertyPills.tsx:504-512` | Send `conferenceProvider: null` for CalDAV (undefined means Google Meet). Offer only the Macro call. |
| `features/calendar-view/components/AddToCalendarButton.tsx:47-63` | Targets: writable `google` or `caldav` calendars. Rename the `needsGoogle` logic to `needsImportTarget`. |
| `features/calendar/components/event-rsvp/EventRsvpScope.tsx` | CalDAV uses the standard (non-Outlook) RSVP path. |
| `create-calendar-event-form-controller.ts:205-217` | Out-of-office hidden for CalDAV calendars (capability `outOfOffice` derived: provider google only). |
| `features/calendar/utils/event-reminders.ts` | Keep Google's cap of 5 for all. CalDAV has no cap, but one UI rule is simpler. |
| `features/calendar/utils/calendar-label.ts:19-36` | CalDAV primary label = the link address; others = collection name. |
| `features/auth/CalendarPermissionPrompt.tsx`, `GmailReauthenticationPrompt.tsx` | Unchanged; they are about mail grants. Verify they stay inert for CalDAV. |
| `features/workspace-settings/employee-dialog.tsx` | Show calendar state from `employeeSettings` (`calendarStatus`: syncing / ready / rejected / error with time). |

i18n: add `calendar.caldavCalendar` ("Calendar (CalDAV)") and
`calendar.caldavCredentialsRejected` ("Calendar sync for {{address}} stopped:
the provider refused the calendar password. Ask your administrator to update
it in Employees.") in `lib/i18n/locales/en/calendar.ts`. Add German to
`lib/i18n/fork-de/calendar.ts` and register it per
`.agents/skills/update-translations/SKILL.md` (`translated-from.json`,
`fork-de.test.ts`). Add `workspaceAdmin.calendarStatus*` keys for the dialog.

Tests (vitest, per `.agents/rules/web/testing.md`):

- `toCalendarAccounts` keeps CalDAV IMAP links and drops other IMAP links.
- The provider label maps all three providers.
- `SetupStatus` renders the administrator-managed reauth state with no OAuth
  call (mock `startAddInbox`, assert not called).
- The composer sends `conferenceProvider: null` for CalDAV.
- `AddToCalendarButton` targets CalDAV.

## 13. workspace-auth changes (`services/workspace-auth`)

- New `calendar-connection.mjs`:

  ```js
  export async function registerCalendar(ctx, { linkId, userId, settings, email }) // PUT /internal/caldav/accounts/{linkId}
  export async function removeCalendar(ctx, linkId)                                 // DELETE
  export async function calendarStatus(ctx, linkId)                                 // GET
  ```

  - `fetch` with an 8-second timeout to `CALENDAR_SERVICE_INTERNAL_URL`
    (`http://workspace-calendar:8080`), with the internal API key from
    `WORKSPACE_CALENDAR_INTERNAL_API_KEY`.
  - Never log the body. Map 422 codes to the existing employee-dialog error
    keys (`employeeCalendarNotFound`, …) and other failures to
    `503 'Calendar service unavailable'`.
- `employees.mjs`:
  - `updateConnection`/`createEmployee`: after `saveConnection` commits, call
    I1 (mail) for `linkId`, then `registerCalendar`.
  - Both calls are idempotent, so a failure returns an error and the admin
    retries the save.
  - The sealed JWE stays the source the admin form re-verifies from. It is not
    read by Rust.
- `employeeSettings` adds `calendarStatus`. Offboarding (membership removal)
  calls `removeCalendar` before mail's link removal; the cascade covers a
  missed call.
- Config: `main.mjs` reads `CALENDAR_SERVICE_INTERNAL_URL` and the key. When
  the URL is unset, skip registration and report `calendarStatus: null`, so
  the calendar can ship dark.
- Tests (`node --test`, fake `fetch`):
  - registration called with the resolved `calendarUrl` and
    `calendarPassword`;
  - 422 mapping;
  - no password in thrown messages;
  - unset URL skips;
  - `createEmployee` ordering (mail first).

  Today no test covers `employee-connections.mjs`/`employees.mjs`, so add
  coverage for `connectionSettings` too.
- README: replace "not … a running mail/calendar synchronizer" with the new
  flow.

## 14. Self-host infrastructure

New component `infra/k8s/self-host/calendar/` (`kind: Component`), modeled on
`static-files` and `connections`. Its README covers enable, grants and
rollback.

| File | Content |
| --- | --- |
| `calendar.yaml` | `Deployment workspace-calendar` (`replicas: 0` in base, the overlay sets 1; leases make 2 safe later) + `Service workspace-calendar:8080`. Image `registry.invalid/workspace-calendar`. Hardening as the connection gateway: non-root 1000, read-only root, drop ALL, seccomp RuntimeDefault, `automountServiceAccountToken: false`, `enableServiceLinks: false`. Probes: `GET /health`. Resources: requests 100m/192Mi, limits 1 CPU/512Mi. |
| env (literals) | `ENVIRONMENT=prod`, `PORT=8080`, `MACRO_SECRETS_DIRECTORY=/run/macro-secrets`, `MACRO_DB_URL=macro-db-url`, `JWT_SECRET_KEY=jwt-secret-key`, `CALDAV_CREDENTIAL_KEYS=caldav-credential-keys`, `AUTHENTICATION_SERVICE_SECRET_KEY=authentication-service-secret-key`, `CALENDAR_SYNC_ENABLED=true`, `CALENDAR_PROVIDERS=caldav`, `CALENDAR_QUEUE_BACKEND=postgres`, `CALDAV_ALLOWED_ORIGINS=https://calendar.zoho.eu,https://dav.mailbox.org`, `CALDAV_SCHEDULING_MODES=` (set after §17), `CALDAV_UID_DOMAIN=<installation host>`, `SCHEDULING_PUBLIC_ORIGIN=<origin>`, `CALENDAR_TEAM_SHARING_ENABLED=false` (until qualified), `KAFKA_BROKERS=workspace-kafka:9092`, `KAFKA_TRANSPORT=plaintext`, `OVERRIDE_CONNECTION_GATEWAY_URL=http://workspace-connection-gateway:8080`, `OVERRIDE_DOCUMENT_STORAGE_SERVICE_URL=http://workspace-storage:8080`, `OVERRIDE_EMAIL_SERVICE_URL=http://workspace-email:8080` (mail project's service name), `OVERRIDE_AUTH_SERVICE_URL=http://127.0.0.1:1`, `AWS_EC2_METADATA_DISABLED=true`, `AWS_ENDPOINT_URL=http://127.0.0.1:1`, dummy `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`/`AWS_REGION`, `PGSSLMODE=verify-full`, `PGSSLROOTCERT=/trust/ca.crt`, `SSL_CERT_FILE=/trust/ca.crt`. `AUDIENCE`/`ISSUER` from `workspace-auth-config` (`WORKSPACE_JWT_AUDIENCE`, `BETTER_AUTH_URL`). |
| secrets | Secret `workspace-calendar-config` keys `MACRO_DB_URL`, `REDIS_URI`, `INTERNAL_API_KEY`, `CALDAV_CREDENTIAL_KEYS` (JSON key set), `AUTHENTICATION_SERVICE_SECRET_KEY` (random placeholder), projected into `/run/macro-secrets` with `defaultMode: 0440`. Add `WORKSPACE_JWT_SECRET` → `jwt-secret-key` from `workspace-auth-config`. `REDIS_URI` and `INTERNAL_API_KEY` come in as `secretKeyRef` env. workspace-auth gets `WORKSPACE_CALENDAR_INTERNAL_API_KEY` (same value as `INTERNAL_API_KEY`) via a patch. |
| `network.yaml` | NetworkPolicies. Ingress to calendar :8080 from `workspace-gateway` (browser `/calendar`), `workspace-storage` (DSS mutation client), `workspace-auth` (internal routes). Egress from calendar to `workspace-dragonfly:6379`, `workspace-kafka:9092`, `workspace-connection-gateway:8080`, `workspace-storage:8080` (meeting links), `workspace-email:8080` (I4), kube-dns 53. Paired reverse policies are patched onto those peers (pattern: `notifications/network.yaml`): storage egress to calendar, gateway egress to calendar, auth egress to calendar, plus Dragonfly, Kafka, connection gateway and email ingress from calendar. |
| `provider-egress.yaml` | `CiliumNetworkPolicy workspace-calendar-provider-egress`: `endpointSelector: {matchLabels: {app: workspace-calendar}}`, the kube-dns rule with `dns: [{matchPattern: "*"}]`, and `toFQDNs: [{matchName: calendar.zoho.eu}, {matchName: dav.mailbox.org}]` on `443/TCP`. Same format as `auth/employee-connections/egress.yaml`. |
| database egress | The pilot overlay JSON-patches `pilot-database-egress` to add `workspace-calendar`, as `upcloud-workspace/pilot/storage-reader/kustomization.yaml` does. The image pull secret is added to the Deployment. |
| `calendar.conf` + `calendar-http.conf` | Nginx: `location /calendar/` → `http://workspace-calendar:8080`. A `map $uri $calendar_methods` allows only the user routes. Use the `auth_request /_workspace/authorize-storage` pattern with `proxy_pass_request_headers off` and the `macro-access-token` cookie (copy `connections/browser/collaboration*.conf`). Reads use the read verifier, writes the strict Origin check. `/calendar/internal/`, `/calendar/docs`, `/calendar/api-doc` and the Google webhook `/calendar/notifications` return 404. Merge via `configMapGenerator` into `workspace-meeting-routes` and `workspace-gateway-nginx`. `test_gateway.py` runs in a Linux Nginx container (release-guide rule). |
| `storage-patch.yaml` | DSS `OVERRIDE_CALENDAR_SERVICE_URL=http://workspace-calendar:8080`. |
| `grants.sql` | `psql -X -v calendar_role=<login> -f grants.sql` with `\ir ../notifications/check-login.sql`, `BEGIN; SET LOCAL lock_timeout='2s'; SET LOCAL search_path = pg_catalog, public;`, `GRANT CONNECT`. Then table privileges the service's queries need: the full `calendar_*` set incl. the new CalDAV tables, `calendar_projection_outbox`, `calendar_change_*`, scheduling tables, column `SELECT`/`UPDATE` on `email_links` (no `INSERT`/`DELETE`), `SELECT` on teams/user tables used by `teams` and `macro_authorization`, `agent_correlation` tables, `entity_access` write for channel shares, and the `workspace_queue` grants copied from `storage-api/queue/grants.sql`. Derive the exact list by extracting table names from the workspace `.sqlx` query cache for `calendar_events`, `calendar_scheduling`, `teams`, `macro_authorization`, `agent_correlation` and calendar_service. `test_grants.py` (precedent: `notifications/test_grants.py`) runs representative service SQL as the restricted role. Per `docs/architecture/self-hosted.md`, upstream-equivalent breadth is acceptable. |
| image | `infra/k8s/self-host/web/service.Dockerfile --build-arg SERVICE=calendar_service`. The default features include `connection_gateway`; the `caldav` feature is enabled through calendar_service's dependency on `calendar_events`. Add the build line to `docs/guides/self-hosted-release.md` and the image to the pilot overlay's `images:`. |
| Kafka | `macro.calendar` already exists in the topic script. |
| web flags | `.env.selfhost`: `VITE_ENABLE_SELFHOST_CALENDAR=true` and `VITE_ENABLE_CALENDAR_GUEST_INVITES=true` when qualified. Keep team sharing/OOO/search off until §15 passes. `selfhost-flags.py --check` updated. |

The pilot (`infra/k8s/upcloud-workspace/pilot/`):

- Add the component to the release overlay.
- Rewrite the TODO calendar bullet and move "scheduling" out of "Deliberately
  deferred" only if Q4 says so.
- Add the §15 checks to the release checks.

## 15. Test plan

### 15.1 Unit (pure, `cargo test -p calendar_events --features caldav`)

- `ical`:
  - an unmodified round trip is byte-identical (fixtures with folded UTF-8,
    quoted params with `:`, `;` and `,`, X-props, unknown components, LF-only
    input);
  - folding never splits a UTF-8 sequence;
  - the size and component caps hold.
- `normalize`:
  - timed TZID, UTC, floating, all-day, missing `DTEND`, `DURATION`, point
    event, reversed dates rejected;
  - weekly with `EXDATE`, `RDATE`, moved and cancelled overrides,
    overrides-only resources, `THISANDFUTURE`;
  - organizer and attendees with alias self-detection, every `PARTSTAT`,
    `ROLE`, `CUTYPE`;
  - `CLASS`/`TRANSP`/`STATUS`;
  - conference detection, the Macro call link;
  - `VALARM` variants (relative, absolute, after-start, EMAIL);
  - the snapshot marker;
  - Windows, mozilla-prefixed and `X-LIC-LOCATION` TZIDs, the
    observance-match fallback, and an unknown TZ as Unreadable.
- `expand`:
  - weekly 09:00 Europe/Berlin across the March and October transitions;
  - `UNTIL` UTC versus local, `COUNT`, `BYDAY` monthly, all-day recurrence;
  - window bounding and the 2,000 cap;
  - keys equal `EventStart::occurrence_key()`.
- `write`:
  - a new resource from a draft (with and without attendees, client mode
    adds `SCHEDULE-AGENT=CLIENT`);
  - a title-only patch leaves other lines byte-identical;
  - an instance patch creates the override;
  - instance delete writes `EXDATE` with the matching value type;
  - truncate gives a UTC `UNTIL` and `NothingLeft`;
  - RSVP changes only the own `PARTSTAT`, including via an alias;
  - add attendees;
  - `SEQUENCE` and `PARTSTAT` reset rules;
  - the `ProviderRejected` cases (OOO, guest policy, Meet/Teams).
- `vtimezone`: generate, parse and expand gives the same instants as chrono-tz
  for 12 zones over 5 years.
- `itip`: the messages table in §9.3. `REPLY` contains only the actor. No
  `VALARM` in iTIP.
- `capabilities`: CalDAV organizer, guest, no attendees, read-only, snapshot.
- Scheduling mode resolution: override, then `auto` with and without
  features.
- `sealed_credentials`: round trip; the wrong purpose, object, owner or key id
  fails; tamper fails; rotation opens old rows.

### 15.2 HTTP adapter (wiremock 0.6, `outbound/caldav/test`)

- Discovery:
  - `.well-known` answering 207 directly;
  - a 301 same-origin redirect followed once;
  - a cross-origin redirect refused;
  - principal, then home, then collections (personal, group, read-only,
    subscription, VTODO-only excluded);
  - address-set parsing;
  - the `OPTIONS` DAV header.
- `sync-collection`: initial, incremental with removed (404 in response),
  507 truncation paging, and an invalid token mapped to `SyncTokenExpired`.
- `calendar-query` fallback; `multiget` including missing members and the
  oversized-response split; the GET fallback when multiget is unsupported.
- PUT: `If-None-Match` returning 412, `If-Match` returning 412 (`Conflict`),
  a missing ETag causing a re-read, and `Location` rewrite handling.
- DELETE 404 is Ok.
- 401, 403, 429 with `Retry-After`, 503 and timeout mappings.
- Body limits, DOCTYPE rejection, non-multistatus root rejection.
- A tracing capture asserts that the `Authorization` value, hrefs and bodies
  never appear in logs.

### 15.3 Postgres (`outbound/pg/test/caldav.rs`, existing sqlx test harness, `SQLX_OFFLINE` unset)

- The PUT-route repository creates credentials, account and work.
- An IMAP link without credentials gets no account and stays invisible to
  `list_visible_calendars`, `calendar_sync_health` and owned inboxes.
- **Fence:** a lease taken at generation N cannot checkpoint after a
  credential replacement (N+1), nor after the link's `sync_generation` changes
  or the link is deactivated. This is the release check expressed as a test.
- One lease per account. Members prune on finish. `Unreadable` retires a
  stored source.
- The M4 trigger queues projection rows for `caldav`. The change log gets
  upsert and delete entries.
- Two-strike reauth. A badge after 3 failures. `sync_health` maps CalDAV
  states.
- Invitation resolution finds CalDAV copies.
- Team projections include CalDAV events with matching `access_role`.
- Two owners: owner A's queries never return owner B's events or
  credentials. Cross-link `user_id` mismatch fails the fence.
- The iTIP outbox commits with the echo and is idempotent per id.

### 15.4 Domain sync and mutations (fakes)

- Sync: near window first, sync-token reset, ctag unchanged skip, the
  query-mode deletion diff, `Deferred` backoff, heartbeat loss aborts.
- Mutations:
  - `CalendarProviders` dispatches CalDAV;
  - a 412 re-reads and reapplies once, then returns `Conflict` when the
    second attempt also fails;
  - an idempotent create (412 on `If-None-Match` and a UID match means
    success);
  - `delete_created_event` deletes `macro-{key}.ics`;
  - client mode enqueues the right iTIP, server mode enqueues none.

### 15.5 calendar_service

- Config matrix (`CalendarLoops`) and `CALENDAR_PROVIDERS` parsing.
- `selfhost::compose` builds no SQS or Auth client in caldav/postgres mode
  (assert via constructor seams).
- Internal routes: API-key-only auth (a user JWT gets 401), validation codes,
  the no-op re-save, and responses that never echo the password.
- The `GET /caldav/accounts` user route returns only the requester's links.

### 15.6 Docker lab (`docker/caldav-lab/`, like `docker/imap-lab`)

- `compose.yaml` runs:
  - Radicale (client-mode server: sync-collection and ctag, no RFC 6638);
  - Baïkal/sabre-dav (server mode: RFC 6638 between local principals);
  - Mailpit (I4 capture when running with the mail lab).

  Pin images by digest. `prepare.sh` seeds two users with app passwords.
- Rust integration tests are `#[ignore]` and gated by `CALDAV_LAB=1` (with
  `CALDAV_TEST_ORIGINS=http://127.0.0.1:<port>`). They run with
  `cargo test -p calendar_events --features caldav,postgres caldav_lab -- --ignored`:
  - discovery;
  - first sync of 500 seeded events incl. DST recurrences;
  - external edit then incremental sync;
  - Macro create, edit, instance edit, delete, truncate visible at the server;
  - a concurrent external edit causes a 412 conflict;
  - credential rotation mid-round leaves the old lease's commit rejected;
  - two users cannot see each other;
  - server-mode invite between two lab principals (Baïkal) and client-mode
    iTIP rows (Radicale);
  - our expansion matches the server's `expand` REPORT where supported.
- Document them in `docker/caldav-lab/README.md`. Do not add them to PR CI.

### 15.7 workspace-auth, web, infra

- `node --test` in `services/workspace-auth`: §13.
- vitest: §12.
- `infra/k8s/self-host/calendar/test_gateway.py`: route allowlist,
  internal 404s, cookie forwarding.
- `test_grants.py`.
- `kubectl kustomize` render of the pilot overlay.
- `selfhost-flags.py --check`.

### 15.8 Release checks (pilot, manual; extend `TODO.md`)

Per provider (`zoho-eu`, `mailbox-org`) with two test employees:

1. Create an event at the provider; it appears in Macro within one poll
   interval. Edit and delete it at the provider; Macro follows.
2. Create a timed, an all-day and a weekly recurring event in Macro; confirm
   them at the provider. Reopen and refresh both sides: no duplicates, same
   time zone (TZID), alarms intact.
3. Edit one occurrence, delete one occurrence, end the series from an
   occurrence, both in Macro and at the provider, and check both sides.
4. Invite the second employee and an outside address from Macro. Each
   receives **exactly one** invitation, which settles the scheduling mode.
   Answer from the second employee in Macro; the organizer sees the answer.
   Answer from the outside client; the organizer's Macro copy updates.
5. Receive an invitation from an outside organizer; RSVP from the email card
   and from the event; the organizer receives exactly one reply.
6. Reminders fire in Macro once.
7. A Macro call link added in Macro opens the meeting from the provider's
   copy.
8. Team availability shows the second employee's busy times (after enabling
   team sharing).
9. Neither employee can read the other's private events or credentials.
10. Replace the calendar password in Employees while a sync is running. The
    old round's changes are not committed (logs show a fence refusal), and
    the next round succeeds with the new password.
11. Revoke the app password at the provider. After two polls the calendar
    shows the "ask your administrator" state. Re-saving restores it.

## 16. Implementation order and commit boundaries

Use Conventional Commits. Each step compiles and passes its own tests. Run
`just check` per step and `review` before any push. Do not enable anything in
the pilot before step 14.

1. `feat(calendar): port conditional CalDAV resource access`: cherry-pick
   `d960611f88a`, resolve conflicts, move it under `outbound/caldav/http.rs`,
   and make the origin allowlist configuration.
2. `feat(selfhost): add a cluster-held credential cipher`:
   `crates/sealed_credentials` (skip it if the mail project already landed the
   crate; then adopt theirs).
3. `feat(calendar): allow CalDAV calendar accounts and sources`: M1 + M2.
4. `feat(calendar): add CalDAV sync and scheduling tables`: M3 + M4.
5. `refactor(calendar): share sync progress types between providers`: move
   the Outlook-neutral types to `sync_progress.rs` with aliases. No behavior
   change.
6. `feat(calendar): add the CalDAV provider to the calendar model`: enum
   variants, helpers, capabilities, `OwnedInbox.aliases`, the §11 sweep (SQL
   and matches), GraphQL enum, OpenAPI. CalDAV arms return
   `UnconfiguredProvider` errors until step 9.
7. `feat(calendar): read and write iCalendar losslessly`: `ical.rs`,
   `normalize.rs`, `expand.rs`, `write.rs`, `vtimezone.rs`, the windows-zone
   move. Pure tests.
8. `feat(calendar): discover and read CalDAV collections`: `discovery.rs`,
   `xml.rs`, `reader.rs` with wiremock tests.
9. `feat(calendar): write events through CalDAV`: `CalDavClient`
   `CalendarMutationProvider`, the third `CalendarProviders` arm,
   `CalDavCredentialTokens`.
10. `feat(calendar): sync CalDAV calendars durably`: `outbound/pg/caldav.rs`
    (credentials, claim, fence, checkpoint, failures, queue depth) and
    `domain/caldav.rs` `CalDavCalendarSync` with Postgres and fake tests.
11. `feat(calendar): send and apply iTIP for client-scheduled calendars`:
    `itip.rs`, the outbox, `CalDavItipSender` port + I4 HTTP adapter,
    `CalDavItipConsumer` on `pg_queue`.
12. `feat(calendar): run calendar_service with CalDAV and Postgres queues`:
    config, `CalendarLoops`, `selfhost.rs` composition, internal routes, user
    `GET /caldav/accounts`, OpenAPI.
13. `feat(selfhost): register employee calendars with the calendar service`:
    workspace-auth §13 (after or alongside mail's I1).
14. `feat(selfhost): deploy the calendar service`: the
    `infra/k8s/self-host/calendar/` component, gateway, grants, DSS patch,
    release-guide build line.
15. `feat(web): show administrator-managed CalDAV calendars`: §12 and
    regenerated clients.
16. `test(calendar): add a CalDAV lab`: `docker/caldav-lab` and the ignored
    integration tests.
17. `docs(calendar): document CalDAV calendars`. Update:
    - `crates/calendar_events/AGENTS.md`: CalDAV gotchas (two-strike reauth,
      lossless writes, `SCHEDULE-AGENT` in client mode, fence semantics,
      grant_generation = credential generation);
    - `services/calendar_service/AGENTS.md` (self-host mode);
    - `docs/architecture/self-hosted.md` (Calendar row);
    - `infra/k8s/self-host/README.md` (install order and routes);
    - `services/workspace-auth/README.md`;
    - the pilot `TODO.md`;
    - `docs/agent-guide` if a user-facing flow changed;
    - the "Provider facts" appendix of this document with §17 results.

Steps 1–12 do not depend on the mail project. Steps 13–15 need I1, I2, I4,
I5 and I7. Step 11's HTTP adapter can land against the documented I4 shape
and be verified when mail lands.

## 17. Provider verification checklist

The operator runs this with a test employee and an app password. Never paste
transcripts, passwords or hrefs into issues or commits. Record only yes/no
facts below.

```sh
H=https://calendar.zoho.eu   # or https://dav.mailbox.org
U=test@example.org; P=…      # app password, from a local prompt
C=/caldav/<id>/events/       # collection
curl -s -X OPTIONS -u "$U:$P" -D - -o /dev/null "$H$C" | grep -i '^dav:'
curl -s -X PROPFIND -u "$U:$P" -H 'Depth: 0' -H 'Content-Type: application/xml' "$H$C" --data \
 '<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:prop><cs:getctag/><d:sync-token/><d:supported-report-set/></d:prop></d:propfind>'
curl -s -X REPORT -u "$U:$P" -H 'Depth: 1' -H 'Content-Type: application/xml' "$H$C" --data \
 '<d:sync-collection xmlns:d="DAV:"><d:sync-token/><d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>'
```

Then:

- PUT a test event with `If-None-Match: *`, a TZID Europe/Berlin VTIMEZONE,
  a VALARM and an external attendee. Record the response ETag (strong?),
  `Location`, `Schedule-Tag`.
- GET it back and diff: UID, href, TZID, VALARM, ATTENDEE params.
- Check whether the external attendee received an email from the provider.
- Change your own `PARTSTAT` on an invitation via PUT. Does the provider mail
  the organizer?
- Send `If-Match` with a stale ETag; 412 is expected.
- Run the multiget REPORT.
- Measure the provider's response under 120 requests/min (no 429 expected).

| Fact | zoho-eu | mailbox-org |
| --- | --- | --- |
| `.well-known` answers directly | yes (verified) | ? |
| sync-collection / sync-token | ? | ? |
| getctag | ? | ? |
| calendar-multiget | ? | ? |
| strong ETag on PUT | ? | ? |
| UID/href preserved | ? | ? |
| VTIMEZONE/VALARM preserved | ? | ? |
| `calendar-auto-schedule` in DAV | ? | ? |
| provider emails attendees on CalDAV PUT | ? | ? |
| provider sends REPLY on PARTSTAT PUT | ? | ? |
| invitations auto-placed in calendar | ? | ? |
| `calendar-user-address-set` lists aliases | yes (verified) | ? |
| resulting `CALDAV_SCHEDULING_MODES` | ? | ? |

## 18. Decisions (2026-12-07)

Decided by the workspace owner; implement these, not the earlier defaults.

1. **Invitations:** the provider sends them (`server` mode) for both
   `zoho-eu` and `mailbox-org`; both advertise `calendar-auto-schedule`.
   Macro sends over the employee's SMTP only for a provider the release check
   shows does not. Confirm with one test event per provider before enabling.
2. **Received invitations** (client mode only): auto-add as tentative only
   when the organizer is a current teammate; others wait in the inbox.
3. **Collections:** sync every VEVENT collection in the home, including group,
   shared and subscribed calendars; respect read-only privileges.
4. **Booking pages: in scope now.** Implement the public unauthenticated
   booking routes and the web section, with their own gateway location,
   rate limits and security review in the PR.
5. **Out-of-office:** unsupported on CalDAV for now. Future option:
   mailbox.org's API (https://api.mailbox.org/v1/doc/methods/index.html).
6. **Cipher:** `crates/sealed_credentials`, shared with mail, separate key
   files per purpose; the coordinator owns rotation.
7. **Team sharing and team availability:** enable with this work.
8. **Failed invitation delivery:** show a per-event warning with retry, in
   addition to logging.

Provider choice is still open: the owner may move mail and calendar to IONOS
Mail Business (Open-Xchange, like mailbox.org; IMAP `imap.ionos.com:993`,
SMTP `smtp.ionos.com:465`, per-calendar CalDAV address) or Hetzner hosting
mail (IMAP/SMTP plus CalDAV). Keep providers a closed allowlist entry
(hosts, egress, personal-calendar rule) so adding one is configuration plus a
§17 checklist run.

## 18a. Original open questions (superseded by §18)

1. **Who sends invitations?** This is per provider: server or Macro. Default
   `auto`; the release check decides. If a provider both emails attendees on
   its own *and* lacks RFC 6638, `server` is the only duplicate-free choice.
   Replies from Macro would then depend on the provider too. Decide after
   §17.
2. **Auto-adding received invitations** in client mode: never (the email card
   imports), only from teammates' addresses, or from everyone (Google's
   default)? The plan defaults to never.
3. **Which collections to sync:** every VEVENT collection in the home (incl.
   group and subscribed calendars, the plan's default, matching Google), or
   only the admin-chosen collection?
4. **Scheduling (booking pages)** is listed as deferred in the pilot TODO. Is
   it in scope now? It needs public unauthenticated booking routes in the
   gateway. The plan composes it (it is part of calendar_service) but leaves
   the routes closed and the web section hidden until approved.
5. **Out-of-office:** CalDAV has no standard out-of-office event. Leave it
   unsupported (plan), or map an `X-MICROSOFT-CDO-BUSYSTATUS:OOF` convention?
6. **Cipher ownership:** confirm with the mail project that
   `crates/sealed_credentials` with per-purpose separate key files is the
   shared mechanism, and who owns key rotation.
7. **Team sharing and team availability** stay off in self-host today. Enable
   them with this work, after release check 8?
8. **Failed invitation delivery** (outbox `failed_at`): log only (plan), or
   show a per-event warning in the UI?

## 19. Risks

- **Provider CalDAV quirks:** no sync-collection, weak ETags, rewritten UIDs
  or hrefs, alarms dropped. These are mitigated by the fallbacks in §6–§7, by
  re-reading after writes and by the §17 checklist. They cost more polling,
  not correctness.
- **Duplicate or missing invitations** if the mode is wrong. Mitigated by the
  per-origin override and release check 4.
- **Time zones:** non-IANA TZIDs and floating times. Mitigated by the
  resolution chain and Unreadable rather than wrong times. Writes always emit
  VTIMEZONE.
- **Large recurring series and long histories:** bounded by the window and
  the 2,000-instance cap, with logs when truncated.
- **Credential exposure:** one cluster key per purpose; passwords never leave
  calendar_service after the PUT. The workspace-auth JWE remains a second
  sealed copy, a deliberate, existing admin-form design.
- **Dependency on the mail project:** calendar cannot be enabled without
  IMAP links (I1/I2) and, for client mode, I4/I5.
- **Upstream drift:** the provider-literal sweep (§11) must be re-run at each
  upstream sync. Add a check script line to
  `infra/k8s/self-host/upgrade/sync-upstream.sh` that greps for
  `IN ('google','outlook')` and fails the sync review when new hits appear.

## 20. Implementation notes

Where the code differs from the text above:

- Write safety (§6.5): replace and delete take a `ResourceRef` whose UID was
  compared client-side with the UID Macro stored for that href
  (`calendar_caldav_members.ical_uid`); imports and creation retries look up
  UIDs in stored members, never through `calendar-query` filters. The
  per-round bound applies to removals (explicit and by omission); Macro's own
  writes are single-resource and conditional.
- iTIP outbox rows are queued by the CalDAV client right after the provider
  accepted a change, not in the echo's transaction; a crash between the two
  loses that mail only (logged).
- Server-mode delivery failures (`SCHEDULE-STATUS` 3.x/5.x) are logged; the
  per-event warning with retry (§18.8) covers client-mode outbox failures.
- Received invitations from teammates are added as tentative; in client mode
  that sends a tentative reply to the organizer.
- `CALENDAR_DB_MAX_CONNECTIONS` (API pool) and
  `CALENDAR_WORKER_DB_MAX_CONNECTIONS` (CalDAV workers' pool) bound
  connections; with `CALENDAR_QUEUE_BACKEND=postgres` only the change-log
  retention of the Google outbox loop runs.
