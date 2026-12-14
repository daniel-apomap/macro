-- Optional, only for the workspace-auth digest command. Use a fresh login,
-- never the profile reader, settings writer or notification REST login.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;
\set service_login :digest_role
\ir check-login.sql

-- Do not turn either auth runtime role or the REST login into a digest writer.
SELECT NOT has_column_privilege(:'digest_role', 'public."User"', 'name', 'SELECT')
   AND NOT has_any_column_privilege(:'digest_role', 'public."User"', 'UPDATE')
   AND NOT has_column_privilege(:'digest_role', 'public.notification', 'metadata', 'SELECT')
   AS isolated_digest_login
\gset
\if :isolated_digest_login
\else
    \echo 'Use a separate digest login, not an auth or notification runtime login.'
    SELECT 1 / 0;
\endif

GRANT CONNECT ON DATABASE :"DBNAME" TO :"digest_role";
GRANT USAGE ON SCHEMA public TO :"digest_role";
GRANT SELECT (id, email, macro_user_id, "isAgent", "deactivatedAt") ON "User" TO :"digest_role";
GRANT SELECT (id, email) ON macro_user TO :"digest_role";
GRANT SELECT (macro_user_id, email, is_verified) ON macro_user_email_verification TO :"digest_role";
GRANT SELECT (email) ON "BlockedEmail", notification_email_unsubscribe TO :"digest_role";
GRANT SELECT (user_id, team_id) ON team_user TO :"digest_role";
GRANT SELECT (id, team_id) ON comms_channels TO :"digest_role";
GRANT SELECT (user_id, channel_id, joined_at, left_at) ON comms_channel_participants TO :"digest_role";

GRANT SELECT (user_id, notification_id, state, created_at, deleted_at) ON user_notification TO :"digest_role";
GRANT SELECT (id, publication_complete, event_item_type, event_item_id, notification_event_type, sender_id)
  ON notification TO :"digest_role";
GRANT SELECT (notification_id) ON notification_withdrawal TO :"digest_role";
GRANT SELECT (user_id) ON user_mute_notification TO :"digest_role";
GRANT SELECT (user_id, notification_event_type) ON user_notification_type_preference TO :"digest_role";
GRANT SELECT (user_id, item_id, snoozed_until, mentions_only) ON user_notification_item_unsubscribe TO :"digest_role";
GRANT SELECT (user_id, channel_id, disabled_event_types, section_mute_override)
  ON user_channel_notification_setting TO :"digest_role";
GRANT SELECT (user_id, muted, snoozed_until, disabled_event_types)
  ON user_channel_section_notification_setting TO :"digest_role";
GRANT SELECT (user_id, sent_at), INSERT (user_id, sent_at), UPDATE (sent_at)
  ON notification_email_sent TO :"digest_role";
COMMIT;
