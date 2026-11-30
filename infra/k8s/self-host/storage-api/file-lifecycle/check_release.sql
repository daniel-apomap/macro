-- Connect to the private MacroDB primary with an existing operator login.
-- Pass -v check=deletion-guards, deletion-drained, binary-drained or native-drained.
\set ON_ERROR_STOP on
\if :{?check}
\else
    \set check ''
\endif
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
SET LOCAL lock_timeout = '2s';
SET LOCAL search_path = pg_catalog;
SELECT set_config('drive_lifecycle.check', :'check', true) AS requested \gset

DO $$
BEGIN
    IF pg_is_in_recovery() THEN
        RAISE EXCEPTION 'Check the MacroDB primary, not a standby';
    END IF;

    CASE current_setting('drive_lifecycle.check')
    WHEN 'deletion-guards' THEN
        IF EXISTS (
            SELECT 1
            FROM (VALUES
                ('public.comms_messages'::regclass, 'private_drive_discussion_document_ref'),
                ('public.comms_attachments'::regclass, 'private_drive_attachment_document_ref')
            ) AS required(relation, trigger_name)
            WHERE NOT EXISTS (
                SELECT 1 FROM pg_trigger t
                WHERE t.tgrelid = required.relation AND t.tgname = required.trigger_name::name
                    AND t.tgfoid = 'public.guard_private_drive_document_reference()'::regprocedure
                    AND t.tgenabled IN ('O', 'A')
            )
        ) THEN
            RAISE EXCEPTION 'Both private Drive reference guards must be enabled before deletion admission';
        END IF;
    WHEN 'deletion-drained' THEN
        -- The partial due index contains queued jobs, including active leases.
        -- Ready publication receipts with a NULL available_at are not jobs.
        IF (SELECT true FROM public.private_drive_file_versions
            WHERE available_at IS NOT NULL
            ORDER BY store_origin, bucket, available_at, document_id LIMIT 1) THEN
            RAISE EXCEPTION 'Private file deletion work remains; keep file cleanup in drain';
        END IF;
    WHEN 'binary-drained' THEN
        -- Any intent matters, even if not yet due or missing a version ID.
        IF (SELECT true FROM public.private_drive_copy_objects
            ORDER BY copy_id, object_key LIMIT 1) THEN
            RAISE EXCEPTION 'Private binary copy work remains; keep binary_drain and its dependencies';
        END IF;
    WHEN 'native-drained' THEN
        IF (SELECT true FROM workspace_sync.folder_copy_tickets
            ORDER BY expires_at, ticket LIMIT 1) THEN
            RAISE EXCEPTION 'Native copy tickets remain; keep the room expiry worker running';
        END IF;
    ELSE
        RAISE EXCEPTION 'Pass check=deletion-guards, deletion-drained, binary-drained or native-drained';
    END CASE;
END
$$;
ROLLBACK;
\echo Drive lifecycle check passed.
