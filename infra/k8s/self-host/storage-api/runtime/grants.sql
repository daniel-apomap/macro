-- Base DSS role for the upstream workspace, in development and production.
-- Run in MacroDB as its owner with psql -X -v storage_role=<service login>.
-- Use a dedicated non-owner login with no inherited roles, no schema CREATE,
-- and no access to Better Auth. Never run this against a shared hosted DB.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;
GRANT CONNECT, TEMPORARY ON DATABASE :"DBNAME" TO :"storage_role";
GRANT USAGE ON SCHEMA public TO :"storage_role";

-- The upstream Project transaction creates sharing metadata, records a history
-- entry and registers the owner. Folder edits update the same Project row.
GRANT SELECT, INSERT, UPDATE (name, "parentId", "updatedAt") ON "Project" TO :"storage_role";
GRANT SELECT, INSERT ON "ProjectPermission", "SharePermission" TO :"storage_role";
-- The upstream Share dialog includes a folder's channel grants, even if empty.
GRANT SELECT (share_permission_id, channel_id, access_level) ON "ChannelSharePermission" TO :"storage_role";
GRANT SELECT, INSERT, UPDATE ("updatedAt") ON "UserHistory" TO :"storage_role";
GRANT SELECT, INSERT, UPDATE (id) ON entity TO :"storage_role";
GRANT SELECT, INSERT, UPDATE (access_level, updated_at) ON entity_access TO :"storage_role";
GRANT USAGE ON SEQUENCE entity_access_id_seq TO :"storage_role";
GRANT SELECT (id, default_link_share) ON team TO :"storage_role";
GRANT SELECT (id, team_id, owner_user_id, name, avatar_url, deleted_at) ON bots TO :"storage_role";

-- The deferred source_items triggers lock all of these tables in ACCESS
-- SHARE mode even when the item being filed is a project, and use temp tables.
GRANT SELECT ON "Document", "Chat", document_sub_type, source_items_control TO :"storage_role";
GRANT SELECT, INSERT, UPDATE, DELETE ON source_items TO :"storage_role";
GRANT SELECT, INSERT, UPDATE ON source_items_mutex TO :"storage_role";

-- Activity ingestion and the work feed use the same committed activity facts.
GRANT INSERT (id, actor_id, subject_id, action, action_payload, entity_type, entity_id,
              occurred_at, agent_correlation_id, agent_verb),
      SELECT (id, actor_id, subject_id, action, entity_type, entity_id, occurred_at, agent_correlation_id)
    ON activity_events TO :"storage_role";

-- WorkFeed selects candidate IDs by membership before loading the visible
-- rows. The combined query references each kind even for an empty table.
GRANT SELECT (team_id, user_id, team_role, crm_access) ON team_user TO :"storage_role";
GRANT SELECT (root_id, deleted_at) ON comms_message_threads TO :"storage_role";
GRANT SELECT (id, owner_id, source_link_id) ON calendar_events TO :"storage_role";
GRANT SELECT (id, thread_id, visibility) ON agent_session TO :"storage_role";
GRANT SELECT (agent_session_id, user_id) ON agent_session_follower TO :"storage_role";
GRANT SELECT (id, computer_id, deleted_at, owner_user_id, team_id) ON harnesses TO :"storage_role";
GRANT SELECT (id, owner_user_id, share_permission_id) ON initiative TO :"storage_role";
GRANT SELECT (id, stored_for_auth_entity, stored_for_id) ON foreign_entity TO :"storage_role";
GRANT SELECT (id, hidden, team_id) ON crm_companies TO :"storage_role";
GRANT SELECT (id, hidden, team_id, company_id) ON crm_contacts TO :"storage_role";
GRANT SELECT (id, inbox_visible, is_signal, link_id) ON email_threads TO :"storage_role";
GRANT SELECT (primary_macro_id, link_id) ON macro_user_links TO :"storage_role";
GRANT SELECT (id, macro_id, fusionauth_user_id, email_address, provider, is_sync_active,
              is_primary, created_at, updated_at) ON email_links TO :"storage_role";

-- The Chat sidebar and joined-channel directory use the same GraphQL endpoint
-- as Home and Drive. The upstream membership CTE selects c.*, including
-- join_code, although the directory does not return that field to the client.
GRANT SELECT (id, name, channel_type, owner_id, org_id, team_id, auto_join_team,
              join_code, label_id, profile_picture_id, created_at, updated_at)
    ON comms_channels TO :"storage_role";
GRANT SELECT (id, channel_id, user_id, viewed_at, interacted_at, created_at, updated_at)
    ON comms_activity TO :"storage_role";
GRANT SELECT (channel_id, user_id, role, joined_at, left_at) ON comms_channel_participants TO :"storage_role";
GRANT SELECT (id, macro_user_id) ON "User" TO :"storage_role";
GRANT SELECT (macro_user_id, first_name, last_name) ON macro_user_info TO :"storage_role";
GRANT SELECT (channel_id, kind, user_id, bot_id) ON comms_channel_agents TO :"storage_role";
GRANT SELECT (id, deleted_at, thread_id, parent_entity_id, parent_entity_type,
              content, sender_id, created_at, updated_at) ON comms_messages TO :"storage_role";
GRANT SELECT (source_entity_id, source_entity_type, entity_id, entity_type)
    ON comms_entity_mentions TO :"storage_role";

-- Hydrate the folder page and its notification, favorite and property edges.
GRANT SELECT (id, "documentId", "createdAt") ON "DocumentBom" TO :"storage_role";
GRANT SELECT (id, "documentId", "updatedAt", sha) ON "DocumentInstance" TO :"storage_role";
GRANT SELECT (id, event_item_id, event_item_type, secondary_event_item_id, secondary_event_item_type,
              metadata, notification_event_type, sender_id) ON notification TO :"storage_role";
GRANT SELECT (user_id, notification_id, event_item_id, event_item_type, notification_event_type,
              sent, state, created_at, seen_at, deleted_at) ON user_notification TO :"storage_role";
-- The browser lists, toggles and reorders the viewer's favorites through DSS.
GRANT SELECT (user_id, entity_type, entity_id, sort_order, created_at),
      INSERT (user_id, entity_type, entity_id, sort_order),
      UPDATE (sort_order, updated_at), DELETE ON favorite TO :"storage_role";
GRANT SELECT (id, entity_type, entity_id, property_definition_id, "values", created_at, updated_at)
    ON entity_properties TO :"storage_role";
GRANT SELECT (id, team_id, user_id, database_id, display_name, data_type, is_multi_select,
              specific_entity_type, is_system, created_at, updated_at) ON property_definitions TO :"storage_role";

-- The ordinary Drive list tests attachment membership and ranks recent items.
GRANT SELECT (document_id) ON document_email TO :"storage_role";
GRANT SELECT (entity_id, entity_type, event_count, first_event, frecency_score, recent_events, user_id)
    ON frecency_aggregates TO :"storage_role";

-- Drive's Soup query also reads the viewer's linked-account display metadata.
-- PostgreSQL checks these privileges even when no mailboxes have been linked.
-- No mailbox credentials or mail ingestion writes are needed.
GRANT SELECT (mailbox_unavailable_at, needs_reauth, sync_generation) ON email_links TO :"storage_role";
GRANT SELECT (calendar_disabled_at, granted_scopes, link_id) ON email_link_google_scopes TO :"storage_role";
GRANT SELECT (created_at, link_id, status) ON email_backfill_jobs TO :"storage_role";
GRANT SELECT (available_at, generation, is_import, link_id) ON email_message_reconciliation TO :"storage_role";
GRANT SELECT (generation, initial_complete, kind, link_id) ON email_sync_streams TO :"storage_role";
GRANT SELECT (email_address, link_id, sfs_photo_url) ON email_contacts TO :"storage_role";
GRANT SELECT (link_id, signature, signature_on_replies_forwards) ON email_settings TO :"storage_role";
GRANT SELECT (email_link_id) ON calendar_accounts TO :"storage_role";
COMMIT;
