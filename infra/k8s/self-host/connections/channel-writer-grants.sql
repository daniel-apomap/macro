-- Run in MacroDB as its migration owner, after storage-api/runtime/grants.sql
-- and notifications/storage-grants.sql. Pass -v storage_role=<DSS login>.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- Channels, roster mutations, and per-viewer activity. The upstream receipt
-- and channel domain determine which rows each signed-in caller can change.
GRANT SELECT, DELETE,
      INSERT (id, name, owner_id, org_id, team_id, channel_type, auto_join_team, created_at, updated_at),
      UPDATE (name, channel_type, team_id, auto_join_team, join_code, updated_at)
    ON comms_channels TO :"storage_role";
GRANT SELECT, DELETE, INSERT (channel_id, user_id, role),
      UPDATE (role, joined_at, left_at)
    ON comms_channel_participants TO :"storage_role";
GRANT SELECT, INSERT (id, user_id, channel_id, created_at, updated_at, viewed_at, interacted_at),
      UPDATE (viewed_at, interacted_at, updated_at)
    ON comms_activity TO :"storage_role";
-- The message timeline interleaves system activity with messages, even on
-- the first read of an empty channel. The other columns are in the base role.
GRANT SELECT (action_payload) ON activity_events TO :"storage_role";
-- A timeline containing a call root reads its display status, even when the
-- requested search hit is an ordinary message. No recording or transcript.
GRANT SELECT (id, started_at, ended_at, duration_ms) ON call_entities TO :"storage_role";
-- The participant insert trigger reads the same columns for ordinary channels
-- and direct agent conversations, before it knows which case it is in.
GRANT SELECT (channel_id, kind, user_id, bot_id) ON comms_channel_agents TO :"storage_role";
GRANT SELECT, INSERT (id, channel_id, requester_id, status, created_at),
      UPDATE (status, resolved_at, resolved_by)
    ON comms_channel_access_request TO :"storage_role";

-- Shared message storage. Hydration serializes the existing rows as JSON.
-- The root insert trigger and upsert both need INSERT on thread rows.
GRANT SELECT,
      INSERT (id, parent_entity_type, parent_entity_id, thread_id, sender_id, triggered_by_user_id,
              triggered_via, content, client_message_id, guest_name, kind),
      UPDATE (content, updated_at, edited_at, deleted_at)
    ON comms_messages TO :"storage_role";
GRANT SELECT,
      INSERT (root_id, parent_entity_type, parent_entity_id, user_id, anchor, created_at, updated_at),
      UPDATE (anchor, resolved, updated_at, deleted_at)
    ON comms_message_threads TO :"storage_role";
GRANT SELECT, DELETE, INSERT (id, source_entity_type, source_entity_id, entity_type, entity_id, user_id)
    ON comms_entity_mentions TO :"storage_role";
GRANT SELECT, DELETE, INSERT (id, message_id, entity_type, entity_id, width, height)
    ON comms_attachments TO :"storage_role";
GRANT SELECT, DELETE, INSERT (message_id, user_id, emoji)
    ON comms_reactions TO :"storage_role";

-- Channel names, roster and sender metadata. No bot or profile writes.
GRANT SELECT (id, email, macro_user_id, "isAgent") ON "User" TO :"storage_role";
GRANT SELECT (id) ON macro_user TO :"storage_role";
GRANT SELECT (macro_user_id, first_name, last_name, profile_picture) ON macro_user_info TO :"storage_role";
GRANT SELECT (id, name, avatar_url, deleted_at) ON bots TO :"storage_role";

COMMIT;
