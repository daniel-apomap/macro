-- Repeatable grants for the email service login (API and workers). Preserve
-- existing public application grants, remove defaults for future objects,
-- and grant the private schemas the self-hosted mode reads and writes. A new
-- login's initial public object grants come from the compatibility
-- bootstrap; see README.md.
--
-- Run as the role that owns the MacroDB tables and runs migrations, after the
-- migrations (including create_workspace_queue and
-- workspace_managed_employees):
--   psql -X "$OWNER_URL" -v email_role=pilot_email -v owner_role=<owner> \
--     -f infra/k8s/self-host/mail/grants.sql
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

\set service_role :email_role
\ir ../upgrade/revoke-public-defaults.sql
GRANT CONNECT ON DATABASE :"DBNAME" TO :"email_role";
GRANT USAGE ON SCHEMA public TO :"email_role";

-- EMAIL_QUEUE_BACKEND=postgres: send, claim, acknowledge and dead-letter its
-- own queues (email_*), as storage-api/queue grants DSS.
GRANT USAGE ON SCHEMA workspace_queue TO :"email_role";
GRANT SELECT,
      INSERT (queue, body, group_key, deduplication_key, visible_at),
      UPDATE (receive_count, visible_at),
      DELETE
    ON workspace_queue.messages TO :"email_role";
GRANT INSERT (id, queue, body, group_key, deduplication_key, receive_count, enqueued_at)
    ON workspace_queue.dead_letters TO :"email_role";

-- WORKSPACE_EMPLOYEE_MAIL: read the connection an owner or admin saved. The
-- service opens the sealed envelope with the key workspace-auth sealed it
-- with; it cannot write or list other columns.
GRANT USAGE ON SCHEMA workspace_employees TO :"email_role";
GRANT SELECT (user_id, team_id, subject, sealed_credentials)
    ON workspace_employees.account TO :"email_role";
-- Offboarded addresses: their inboxes are disconnected.
GRANT SELECT (email) ON public."BlockedEmail" TO :"email_role";

-- Public tables upstream added after this login was bootstrapped
-- (8d27174a725): email focus and CRM contact phones.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_contact_phones,
    public.email_focus_inboxes,
    public.email_thread_focus_checks
TO :"email_role";
-- Creating a task binds its completion catalog (trigger on document_sub_type)
-- and completing one checks its blockers and the owner's or team's policy;
-- those triggers run as the writing login.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_company_deal_copy_pipelines,
    public.entity_access_inheritance_override,
    public.task_catalog_bindings,
    public.task_dependency_edges
TO :"email_role";
GRANT SELECT ON TABLE
    public.crm_retired_company_deal_definitions,
    public.task_catalog_binding_backfill
TO :"email_role";

-- Upstream 2d86135ba26: alias signatures, label refreshes, read receipts and
-- the clean-up after a mailbox stops sharing.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
    public.crm_email_teardown_queue,
    public.email_alias_signatures,
    public.email_label_refresh_work,
    public.email_message_read_receipt_events,
    public.email_thread_read_receipt_activity
TO :"email_role";
GRANT USAGE ON SEQUENCE public.crm_email_teardown_queue_token_seq TO :"email_role";
-- Requests made with an account manager's key are recorded.
GRANT SELECT, INSERT ON TABLE
    public.account_manager_grant_events,
    public.account_manager_requests
TO :"email_role";
GRANT SELECT ON TABLE
    public.artifacts,
    public.status_catalog_repoints
TO :"email_role";

COMMIT;
