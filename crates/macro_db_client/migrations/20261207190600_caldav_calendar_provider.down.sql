-- Rollback requires CalDAV calendars to have been removed first. Keep the
-- down migration fail-closed rather than deleting user calendar data.
SET LOCAL lock_timeout = '1s';
ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_canonical_source_kind_check;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_canonical_source_kind_check
    CHECK (canonical_source_kind IN ('google','outlook'));
ALTER TABLE calendar_event_sources DROP CONSTRAINT calendar_event_sources_source_kind_check;
ALTER TABLE calendar_event_sources ADD CONSTRAINT calendar_event_sources_source_kind_check
    CHECK (source_kind IN ('google','outlook'));
ALTER TABLE calendar_accounts DROP CONSTRAINT calendar_accounts_provider_check;
ALTER TABLE calendar_accounts ADD CONSTRAINT calendar_accounts_provider_check
    CHECK (provider IN ('google','outlook'));
