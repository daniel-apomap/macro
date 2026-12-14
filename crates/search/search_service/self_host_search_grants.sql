-- Apply after the standard self-host DSS runtime grants, as the MacroDB owner.
-- psql -X --set storage_role=<non-owner DSS DATABASE_URL login> -f <this file>
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
GRANT SELECT (document_id) ON public.document_email TO :"storage_role";
GRANT SELECT (id, macro_id, deleting_at, disconnect_requested_at)
    ON public.email_links TO :"storage_role";
GRANT SELECT (primary_macro_id, link_id) ON public.macro_user_links TO :"storage_role";
GRANT SELECT (id, link_id, project_id, created_at, updated_at, latest_non_spam_message_ts,
    is_signal, is_read, has_received_mail, inbox_visible)
    ON public.email_threads TO :"storage_role";
GRANT SELECT (id, thread_id, link_id, subject, body_text, snippet, from_contact_id,
    internal_date_ts, sent_at, is_draft, has_attachments) ON public.email_messages TO :"storage_role";
GRANT SELECT (id, link_id, email_address, name) ON public.email_contacts TO :"storage_role";
GRANT SELECT (message_id, contact_id, recipient_type, name)
    ON public.email_message_recipients TO :"storage_role";
GRANT SELECT (id, link_id, name) ON public.email_labels TO :"storage_role";
GRANT SELECT (message_id, label_id) ON public.email_effective_message_labels TO :"storage_role";
GRANT SELECT (id, is_present, in_trash, in_junk)
    ON public.email_message_mailbox_facts TO :"storage_role";
GRANT SELECT (id, owner_id, name, channel_type, created_at, updated_at)
    ON public.comms_channels TO :"storage_role";
GRANT SELECT (content, sender_id, kind, created_at, updated_at)
    ON public.comms_messages TO :"storage_role";
GRANT SELECT (source_entity_type, source_entity_id, entity_type, entity_id)
    ON public.comms_entity_mentions TO :"storage_role";
GRANT SELECT (id, property_definition_id) ON public.property_options TO :"storage_role";
GRANT SELECT (id, owner_id, name, bot_id, visibility, created_at, modified_at)
    ON public.agent_session TO :"storage_role";
GRANT SELECT (id, team_id, hidden, custom_name, email_sync, first_interaction, last_interaction)
    ON public.crm_companies TO :"storage_role";
GRANT SELECT (id, company_id, team_id, domain, created_at)
    ON public.crm_domains TO :"storage_role";
GRANT SELECT (domain, name, description) ON public.crm_domain_directory TO :"storage_role";
GRANT USAGE ON SCHEMA workspace_sync TO :"storage_role";
GRANT SELECT (document_id, body, indexed, wanted)
    ON workspace_sync.search_documents TO :"storage_role";
GRANT SELECT (document_id, head) ON workspace_sync.rooms TO :"storage_role";
COMMIT;
