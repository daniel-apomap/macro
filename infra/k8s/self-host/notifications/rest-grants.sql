-- Run only in MacroDB as its owner. Pass -v notification_role=<non-owner login>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\set service_login :notification_role
\ir check-login.sql
SELECT NOT has_any_column_privilege(:'notification_role', 'public.user_notification', 'INSERT')
    AS dedicated_reader
\gset
\if :dedicated_reader
\else
    \echo 'Expected a dedicated REST notification login, not a recipient writer.'
    SELECT 1 / 0;
\endif

GRANT CONNECT ON DATABASE :"DBNAME" TO :"notification_role";
GRANT USAGE ON SCHEMA public TO :"notification_role";
GRANT SELECT (id, event_item_id, event_item_type, secondary_event_item_id, secondary_event_item_type,
              metadata, notification_event_type, sender_id)
    ON notification TO :"notification_role";
GRANT SELECT (user_id, notification_id, event_item_id, event_item_type, notification_event_type,
              sent, state, created_at, seen_at, deleted_at),
      UPDATE (state, seen_at, deleted_at)
    ON user_notification TO :"notification_role";

-- All of these records are scoped to the authenticated viewer by the API.
GRANT SELECT, INSERT, DELETE ON user_notification_type_preference, user_mute_notification
    TO :"notification_role";
GRANT SELECT, INSERT, UPDATE (item_type, snoozed_until, mentions_only), DELETE
    ON user_notification_item_unsubscribe TO :"notification_role";
GRANT SELECT, INSERT, UPDATE (disabled_event_types, section_mute_override, updated_at), DELETE
    ON user_channel_notification_setting TO :"notification_role";
GRANT SELECT, INSERT, UPDATE (disabled_event_types, muted, snoozed_until, updated_at), DELETE
    ON user_channel_section_notification_setting TO :"notification_role";
COMMIT;
