-- Run as the MacroDB migration owner after SQLx, only on installations
-- that leave SOUP_SOURCE_ITEMS_ENABLED off.
\set ON_ERROR_STOP on

BEGIN;
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '10s';
SELECT public.source_items_remove_triggers();
COMMIT;
