-- Repeatable grants for the calendar service login. Run in MacroDB as the
-- role that owns the tables and runs migrations, after the migrations
-- (including create_workspace_queue and the *caldav* migrations):
--   psql -X "$OWNER_URL" -v calendar_role=pilot_calendar \
--     -f infra/k8s/self-host/calendar/grants.sql
--
-- Tables come from the SQL in calendar_events, calendar_scheduling, teams,
-- macro_authorization, agent_correlation and calendar_service, plus what the
-- calendar triggers write. Calendar and scheduling state gets upstream's
-- full DML; everything else is the narrowest grant those queries need.
-- test_grants.py checks the service's cached queries against this file.
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\set service_login :calendar_role
\ir ../notifications/check-login.sql

GRANT CONNECT ON DATABASE :"DBNAME" TO :"calendar_role";
GRANT USAGE ON SCHEMA public TO :"calendar_role";

-- Calendar state, including the CalDAV credentials, sync work, members and
-- iTIP outbox, the projection outbox and change log, and the Google and
-- Outlook tables that shared queries join. No sequences: ids come from the
-- application.
GRANT SELECT, INSERT, UPDATE, DELETE ON
    calendars,
    calendar_accounts,
    calendar_availability_preferences,
    calendar_backfill_jobs,
    calendar_caldav_credentials,
    calendar_caldav_itip_outbox,
    calendar_caldav_members,
    calendar_caldav_work,
    calendar_change_counters,
    calendar_change_log,
    calendar_color_preferences,
    calendar_event_attendees,
    calendar_event_join_requests,
    calendar_event_occurrences,
    calendar_event_override_attendees,
    calendar_event_overrides,
    calendar_event_reminder_deliveries,
    calendar_event_reminder_firings,
    calendar_event_replacements,
    calendar_event_sources,
    calendar_events,
    calendar_outlook_away_checks,
    calendar_outlook_declines,
    calendar_outlook_members,
    calendar_outlook_work,
    calendar_projection_outbox,
    calendar_sync_outbox,
    calendar_team_sharing,
    calendar_time_zone_preferences
    TO :"calendar_role";

-- Booking pages.
GRANT SELECT, INSERT, UPDATE, DELETE ON
    scheduling_booking,
    scheduling_host_claim,
    scheduling_profile,
    scheduling_profile_calendarless_removal,
    scheduling_public_budget
    TO :"calendar_role";

-- Inboxes the calendars belong to: read, lock (FOR UPDATE needs a column
-- UPDATE grant) and the upstream reauth flag. Mail owns the rows; the
-- calendar never inserts or deletes them. The table holds no credentials.
GRANT SELECT, UPDATE (needs_reauth, last_sync_error_at, updated_at)
    ON email_links TO :"calendar_role";
-- Google and Outlook grant state that shared queries read; with both
-- providers off only their grant paths write it.
GRANT SELECT, INSERT, UPDATE ON email_link_google_scopes TO :"calendar_role";
GRANT SELECT, UPDATE ON email_link_microsoft_scopes TO :"calendar_role";
GRANT SELECT ON macro_user_links TO :"calendar_role";

-- Event shares into channels: membership reads, and the delete trigger that
-- removes a deleted event's grants (calendar_event_entity_access_cleanup).
GRANT SELECT ON comms_channel_participants TO :"calendar_role";
GRANT SELECT, DELETE ON entity_access TO :"calendar_role";
-- Join request notification cleanup triggers delete these rows.
GRANT SELECT (id, event_item_id, event_item_type, notification_event_type, metadata), DELETE
    ON notification TO :"calendar_role";

-- Teams, teammates and names (team sharing, availability and booking hosts).
GRANT SELECT ON team, team_user, team_crm_settings, macro_user, macro_user_info, "User"
    TO :"calendar_role";

-- Personal API keys and account manager keys (macro_authorization).
GRANT SELECT ON "UserApiKey" TO :"calendar_role";
GRANT SELECT, UPDATE (last_used_at) ON account_manager_grants TO :"calendar_role";
-- Checking any personal key also reads whether a manager is an agent of a team.
GRANT SELECT ON team_agents TO :"calendar_role";
-- Requests made with an account manager's key are recorded.
GRANT SELECT, INSERT ON account_manager_grant_events, account_manager_requests
    TO :"calendar_role";

-- Agent request correlation (agent_correlation).
GRANT SELECT, INSERT ON agent_correlations TO :"calendar_role";
GRANT SELECT (id, bot_id) ON agent_session TO :"calendar_role";

-- CALENDAR_QUEUE_BACKEND=postgres: send, claim, acknowledge and dead-letter
-- its queues (calendar_caldav_itip), as storage-api/queue grants DSS.
GRANT USAGE ON SCHEMA workspace_queue TO :"calendar_role";
GRANT SELECT,
      INSERT (queue, body, group_key, deduplication_key, visible_at),
      UPDATE (receive_count, visible_at),
      DELETE
    ON workspace_queue.messages TO :"calendar_role";
GRANT INSERT (id, queue, body, group_key, deduplication_key, receive_count, enqueued_at)
    ON workspace_queue.dead_letters TO :"calendar_role";

COMMIT;
