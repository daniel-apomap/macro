-- Drive file and document direct-share additions. Apply the runtime and sync writer grants first.
-- Run as the MacroDB owner: psql -X -v storage_role=... -f grants.sql
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog, public;

-- The canonical create transaction and metadata reader refer to the Word BOM
-- even though a private upload does not produce any editable BOM parts.
GRANT INSERT ("documentId", "createdAt", "updatedAt"),
      SELECT ("updatedAt") ON "DocumentBom" TO :"storage_role";
GRANT USAGE ON SEQUENCE "DocumentBom_id_seq" TO :"storage_role";

-- Only a checked, pending reservation can take this soft-trash path.
GRANT UPDATE ("deletedAt") ON "Document" TO :"storage_role";
GRANT UPDATE (deleted_at) ON entity TO :"storage_role";
GRANT SELECT ("pinnedItemId", "pinnedItemType"), DELETE ON "Pin" TO :"storage_role";
GRANT DELETE ON "UserHistory" TO :"storage_role";

-- The upstream Share dialog reads state. Only the direct-grant routes write.
-- DSS scopes grant DML to the checked document and recipient.
GRANT SELECT (id, entity_type, entity_id, requester_id, requested_level, status,
              revision, created_at, updated_at, resolved_at, granted_level,
              retry_after, requested_by_agent) ON entity_access_request TO :"storage_role";
GRANT INSERT (id, request_id, payload) ON entity_access_request_event TO :"storage_role";
GRANT DELETE ON entity_access TO :"storage_role";

-- The private native share projection runs as the grant writer. It probes
-- room identity before it skips binary files. Keep the existing notification
-- projection for native documents without giving DSS access to room content.
GRANT USAGE ON SCHEMA workspace_sync TO :"storage_role";
GRANT SELECT (document_id) ON workspace_sync.rooms TO :"storage_role";
GRANT SELECT ("isAgent") ON "User" TO :"storage_role";
GRANT SELECT (user_id, document_id), INSERT (user_id, document_id, event_id), DELETE
    ON workspace_sync.share_notifications TO :"storage_role";
COMMIT;
