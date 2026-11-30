-- Operator-only, one page per invocation. Supply after_id='' for the first
-- page. Use the room writer, not DSS. No checkpoint, update or body is read.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL search_path = pg_catalog;
SET LOCAL statement_timeout = '3s';
SET LOCAL lock_timeout = '250ms';

-- Page the room PK before checking type or Trash. A page of entirely
-- ineligible rooms still advances the cursor without scanning ahead. Take
-- the writer's room lock rather than skipping busy rows behind the cursor.
WITH page AS MATERIALIZED (
    SELECT r.document_id, r.head
    FROM workspace_sync.rooms AS r
    WHERE r.document_id > :'after_id'
    ORDER BY r.document_id
    LIMIT 64
    FOR NO KEY UPDATE OF r
), queued AS (
    INSERT INTO workspace_sync.search_documents AS s (document_id, wanted)
    SELECT p.document_id, p.head
    FROM page AS p
    CROSS JOIN LATERAL (
        SELECT 1 FROM public."Document" AS d
        WHERE d.id = p.document_id AND d."deletedAt" IS NULL
          AND d."fileType" IN ('canvas', 'spreadsheet')
        FOR SHARE OF d
    ) AS live
    ORDER BY p.document_id
    ON CONFLICT (document_id) DO UPDATE SET wanted = EXCLUDED.wanted
    WHERE s.wanted < EXCLUDED.wanted
    RETURNING 1
)
SELECT count(*) AS scanned, (SELECT count(*) FROM queued) AS enqueued,
       coalesce(max(document_id), '') AS next_after_id
FROM page
\gset
COMMIT;
\echo scanned=:scanned enqueued=:enqueued next_after_id=:next_after_id
