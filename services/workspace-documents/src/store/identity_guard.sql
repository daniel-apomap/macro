SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_class AS rooms
    JOIN pg_catalog.pg_trigger AS guard ON guard.tgrelid = rooms.oid
    JOIN pg_catalog.pg_proc AS retire ON retire.oid = guard.tgfoid
    JOIN pg_catalog.pg_class AS retired
        ON retired.oid = pg_catalog.to_regclass('workspace_sync.retired_rooms')
    WHERE rooms.oid = pg_catalog.to_regclass('workspace_sync.rooms')
      AND guard.tgname = 'workspace_room_identity_guard'
      AND guard.tgenabled IN ('O', 'A')
      -- ROW (1) + INSERT (4) + DELETE (8). AFTER has no bit.
      AND guard.tgtype = 13
      AND guard.tgqual IS NULL
      AND retire.oid = pg_catalog.to_regprocedure('workspace_sync.guard_room_identity()')
      AND retire.prosecdef
      AND retire.proconfig = ARRAY['search_path=pg_catalog, pg_temp']
      AND retire.proowner = rooms.relowner
      AND retired.relowner = rooms.relowner
      AND retired.relkind = 'r'
      AND retired.relpersistence = 'p'
      AND NOT pg_catalog.pg_has_role(rooms.relowner, 'MEMBER')
      AND pg_catalog.current_setting('session_replication_role') IN ('origin', 'local')
) AS "installed!"
