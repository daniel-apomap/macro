SET LOCAL lock_timeout = '2s';
-- A work item and its last successful projection. A new revision makes the
-- body ineligible for search until the worker catches up.
CREATE TABLE workspace_sync.search_documents (
    document_id text PRIMARY KEY REFERENCES workspace_sync.rooms ON DELETE CASCADE,
    wanted bigint NOT NULL,
    indexed bigint NOT NULL DEFAULT -1,
    available_at timestamptz NOT NULL DEFAULT now(),
    lease uuid,
    body text NOT NULL DEFAULT ''
);
CREATE INDEX workspace_search_pending ON workspace_sync.search_documents (available_at, document_id)
    WHERE indexed < wanted;
