-- Run after the standard storage grants, on MacroDB only. Pass -v storage_role.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\set service_login :storage_role
\ir check-login.sql

-- Persist upstream in-app notifications, retry a publication by ID, and
-- acknowledge/reopen the viewer's rows from Home and the notification inbox.
GRANT SELECT (id, event_item_id, event_item_type, secondary_event_item_id,
              secondary_event_item_type, metadata, notification_event_type,
              sender_id, publication_complete)
    ON notification TO :"storage_role";
GRANT INSERT (id, event_item_id, event_item_type, secondary_event_item_id,
              secondary_event_item_type, metadata, notification_event_type,
              sender_id, service_sender, apns_collapse_key, publication_complete),
      UPDATE (publication_complete)
    ON notification TO :"storage_role";

GRANT SELECT (user_id, notification_id, event_item_id, event_item_type,
              notification_event_type, sent, state, created_at, seen_at, deleted_at, done_by),
      INSERT (notification_id, user_id, event_item_type, event_item_id, notification_event_type),
      UPDATE (state, seen_at, done_by)
    ON user_notification TO :"storage_role";
GRANT SELECT (notification_id), INSERT (notification_id)
    ON notification_withdrawal TO :"storage_role";

-- The existing comms_messages soft-delete trigger deletes the associated
-- channel notifications and PostgreSQL cascades their recipient rows.
GRANT DELETE ON notification TO :"storage_role";

GRANT SELECT (user_id) ON user_mute_notification TO :"storage_role";
GRANT SELECT (user_id, item_id, snoozed_until, mentions_only)
    ON user_notification_item_unsubscribe TO :"storage_role";
GRANT SELECT (user_id, notification_event_type)
    ON user_notification_type_preference TO :"storage_role";
GRANT SELECT (user_id, channel_id, disabled_event_types, section_mute_override)
    ON user_channel_notification_setting TO :"storage_role";
GRANT SELECT (user_id, label_id, built_in_section, disabled_event_types, muted, snoozed_until)
    ON user_channel_section_notification_setting TO :"storage_role";

-- Section preferences resolve a recipient's manual and rule sections.
GRANT SELECT (id, name, team_id, channel_type) ON comms_channels TO :"storage_role";
GRANT SELECT (channel_id, user_id, left_at) ON comms_channel_participants TO :"storage_role";
GRANT SELECT (id, scope_key, name_contains) ON channel_label TO :"storage_role";
GRANT SELECT (scope_key, channel_id, label_id) ON channel_label_channel TO :"storage_role";
GRANT SELECT (user_id, team_id) ON team_user TO :"storage_role";
GRANT SELECT (user_id, entity_id, entity_type) ON favorite TO :"storage_role";

-- The upstream Inbox Clear worker and recovery use their own action ledger.
-- The storage process must be able to recover an action after restart.
GRANT SELECT, INSERT, UPDATE, DELETE ON notification_bulk_action TO :"storage_role";
GRANT SELECT, INSERT, UPDATE ON notification_bulk_action_item TO :"storage_role";
COMMIT;
