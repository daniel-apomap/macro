SET LOCAL lock_timeout = '1s';

-- One CalDAV login per connected inbox. calendar_service seals the password
-- (purpose caldav-credentials-v1, bound to the link and its owner); no other
-- service reads it. `generation` rises on every replacement and fences every
-- sync commit, like an OAuth grant generation.
CREATE TABLE calendar_caldav_credentials (
    link_id uuid PRIMARY KEY REFERENCES email_links(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    generation bigint NOT NULL CHECK (generation > 0),
    -- The provider profile the administrator chose (a key of the client's
    -- profile table), checked against the allowed origins.
    provider text NOT NULL,
    server_origin text NOT NULL,
    username text NOT NULL,
    password_ciphertext bytea NOT NULL,
    key_id smallint NOT NULL,
    principal_path text,
    calendar_home_path text,
    primary_collection_path text NOT NULL,
    -- Lower-case addresses without mailto:, for self and organizer detection.
    calendar_user_addresses text[] NOT NULL DEFAULT '{}',
    scheduling_mode text NOT NULL DEFAULT 'client'
        CHECK (scheduling_mode IN ('server','client')),
    -- Detected capabilities (CalDavServerFeatures).
    server_features jsonb NOT NULL DEFAULT '{}',
    state text NOT NULL DEFAULT 'unverified'
        CHECK (state IN ('unverified','valid','rejected')),
    consecutive_auth_failures integer NOT NULL DEFAULT 0,
    verified_at timestamptz,
    rejected_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- Discovery (calendar_id IS NULL) and per-calendar sync work, shaped like
-- calendar_outlook_work. Ids are UUIDv7 from the application.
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
    -- The current round's listing is staged in members and pending_hrefs.
    listed boolean NOT NULL DEFAULT false,
    pending_hrefs text[] NOT NULL DEFAULT '{}',
    -- Token committed once the pending fetches drain.
    pending_token text,
    pending_ctag text,
    -- Set when a round would have removed or replaced more events than the
    -- per-round bound allows; the calendar stops syncing until an operator
    -- or a credential change clears it.
    held_for_review_at timestamptz,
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
CREATE INDEX calendar_caldav_work_due
    ON calendar_caldav_work (next_run_at) WHERE held_for_review_at IS NULL;
-- The claim's maintenance compares every row's generations and window with
-- its link and credential; keep that an index probe per account.
CREATE INDEX calendar_caldav_work_account_generation
    ON calendar_caldav_work (account_id, sync_generation, credential_generation, ends_at);

-- Resources the collection held at the last listing, for deletion diffs and
-- for skipping unchanged ETags. Unreadable resources stay members.
CREATE TABLE calendar_caldav_members (
    work_id uuid NOT NULL REFERENCES calendar_caldav_work(id) ON DELETE CASCADE,
    href text NOT NULL,
    -- NULL: listed, not yet fetched.
    etag text,
    -- The iCalendar UID read from the resource, so writes find their href
    -- only through a UID-matched read of our own.
    ical_uid text,
    scan_id uuid NOT NULL,
    PRIMARY KEY (work_id, href)
);

-- Scheduling messages Macro sends itself for client-scheduled accounts,
-- committed with the provider echo of the write that caused them. The id is
-- also the idempotency key of the mail service's scheduling route. Sent and
-- failed rows are deleted after 30 days by the change-log retention job.
CREATE TABLE calendar_caldav_itip_outbox (
    id uuid PRIMARY KEY,
    link_id uuid NOT NULL REFERENCES email_links(id) ON DELETE CASCADE,
    user_id text NOT NULL,
    ical_uid text NOT NULL,
    method text NOT NULL CHECK (method IN ('REQUEST','CANCEL','REPLY','DECLINECOUNTER')),
    recipients text[] NOT NULL CHECK (cardinality(recipients) BETWEEN 1 AND 100),
    subject text NOT NULL,
    body_text text NOT NULL,
    ics text NOT NULL CHECK (octet_length(ics) <= 1048576),
    created_at timestamptz NOT NULL DEFAULT now(),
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
CREATE INDEX calendar_caldav_itip_outbox_failed
    ON calendar_caldav_itip_outbox (user_id, failed_at) WHERE failed_at IS NOT NULL;
CREATE INDEX calendar_caldav_itip_outbox_link
    ON calendar_caldav_itip_outbox (link_id);
