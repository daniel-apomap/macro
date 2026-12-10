SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

-- Self-hosted CalDAV calendars are a third provider. The checks are replaced
-- NOT VALID here and validated in the next migration, so this transaction
-- holds its locks only briefly.
ALTER TABLE calendar_accounts DROP CONSTRAINT calendar_accounts_provider_check;
ALTER TABLE calendar_accounts ADD CONSTRAINT calendar_accounts_provider_check
    CHECK (provider IN ('google','outlook','caldav')) NOT VALID;
ALTER TABLE calendar_event_sources DROP CONSTRAINT calendar_event_sources_source_kind_check;
ALTER TABLE calendar_event_sources ADD CONSTRAINT calendar_event_sources_source_kind_check
    CHECK (source_kind IN ('google','outlook','caldav')) NOT VALID;
ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_canonical_source_kind_check;
ALTER TABLE calendar_events ADD CONSTRAINT calendar_events_canonical_source_kind_check
    CHECK (canonical_source_kind IN ('google','outlook','caldav')) NOT VALID;
