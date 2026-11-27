-- Run in a fresh connection as the document service role, not the grant owner.
-- The same statement trigger fires for zero inserted rows as for a new note or
-- task. This exercises its permissions without creating a workspace document.
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL statement_timeout = '5s';
INSERT INTO public."Document" (id) SELECT NULL WHERE false;
ROLLBACK;
