-- Named grants for tables that upstream migrations added after the route-all
-- login was bootstrapped. Default grants on future tables are revoked
-- (grants.sql), so each table DSS reads or writes is listed here. Repeatable:
-- apply after every upgrade's migrations, as the migration owner:
--   psql "$OWNER_URL" -v storage_role=pilot_storage \
--     -f infra/k8s/self-host/storage-api/route-all/release-grants.sql
--
-- Add a table only when a DSS code path the installation serves uses it.
-- Hosted computers, agent browsers, agent Git, agent mailboxes, passwords
-- and the IMAP engine's own tables stay out.
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Calls: recording parts, sessions and the owner's settings, which organizer
-- capture's stop and restart also use.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.call_record_sessions,
    public.call_recording_parts,
    public.call_recording_settings
TO :"storage_role";

-- Calls: polls asked during a live call and their ballots.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.workspace_call_poll_votes,
    public.workspace_call_polls
TO :"storage_role";

-- Calendar reads in DSS: calendar_events joins the CalDAV inbox state in its
-- owned-inbox and occurrence queries. Read only, and never the CalDAV
-- password columns (password_ciphertext, key_id).
GRANT SELECT (link_id, generation, calendar_user_addresses)
    ON TABLE public.calendar_caldav_credentials
TO :"storage_role";
GRANT SELECT ON TABLE
    public.calendar_caldav_itip_outbox,
    public.calendar_caldav_members,
    public.calendar_caldav_work
TO :"storage_role";

-- CRM record removal and import requests.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_import_requests,
    public.crm_record_removals,
    public.crm_removed_records
TO :"storage_role";

-- Email links and drafts read through DSS GraphQL. Without the link state,
-- `user.emailLinks` fails every Soup query that selects it.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.email_draft_reply_origins,
    public.email_draft_reply_settings,
    public.email_draft_reply_writes,
    public.email_imap_host_catchup,
    public.email_imap_host_catchup_deferred,
    public.email_imap_link_state,
    public.email_mailbox_work_decode_deferrals,
    public.email_mailbox_work_quarantine,
    public.email_projection_unpark_sweep
TO :"storage_role";

-- Project templates and agent session notification settings.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.project_template,
    public.project_template_application,
    public.user_agent_session_notification_setting
TO :"storage_role";

-- Upstream 8d27174a725: task dependencies and blocked-completion policy,
-- inherited-access overrides on project folders, CRM contact phones and
-- retired deal fields, email focus, team join notifications, conversation
-- defaults and agent approvals.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.agent_approval_request_events,
    public.agent_approval_requests,
    public.crm_contact_phones,
    public.email_focus_inboxes,
    public.email_thread_focus_checks,
    public.entity_access_inheritance_override,
    public.task_dependency_edges,
    public.team_join_notification_outbox,
    public.user_agent_defaults
TO :"storage_role";
-- Creating a task binds its completion catalog (trigger on document_sub_type)
-- and completing one checks its blockers and the owner's or team's policy;
-- those triggers run as the writing login.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_company_deal_copy_pipelines,
    public.task_catalog_bindings
TO :"storage_role";
GRANT SELECT ON TABLE
    public.task_catalog_binding_backfill
TO :"storage_role";
GRANT SELECT ON TABLE
    public.connector_connections,
    public.connector_grants,
    public.crm_retired_company_deal_definitions
TO :"storage_role";

-- Upstream 2d86135ba26: account manager history, agent permissions,
-- artifacts, alias signatures, read receipts, label refreshes, mailbox sharing
-- clean-up, MCP event subscriptions and the queue that moves tasks to changed
-- statuses.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.account_manager_grant_events,
    public.account_manager_requests,
    public.account_manager_setting_events,
    public.agent_permission_agent_policy,
    public.agent_permission_policy,
    public.agent_permission_policy_entry,
    public.agent_permission_session_entry,
    public.artifact_versions,
    public.artifacts,
    public.crm_email_teardown_queue,
    public.email_alias_signatures,
    public.email_label_refresh_work,
    public.email_message_read_receipt_events,
    public.email_thread_read_receipt_activity,
    public.mcp_event_subscription,
    public.mcp_event_subscription_event,
    public.status_catalog_repoints
TO :"storage_role";
-- Stopping a mailbox's sharing takes the next token itself.
GRANT USAGE ON SEQUENCE public.crm_email_teardown_queue_token_seq TO :"storage_role";
-- The connector catalog and the hosted connector sources: read only, as no
-- connector is installed here.
GRANT SELECT ON TABLE
    public.composio_connections,
    public.integration_apps,
    public.integration_catalog_history,
    public.integration_sources,
    public.nango_connections,
    public.sources
TO :"storage_role";

COMMIT;
