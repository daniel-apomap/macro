SET LOCAL lock_timeout = '2s';

-- Room heads restart at zero. A room ID must never own a second history,
-- because existing sockets and optional cached seeds identify it by ID and head.
CREATE TABLE workspace_sync.retired_rooms (
    document_id text PRIMARY KEY
);

-- The purge runs as DSS, while initialization runs as the documents role.
-- Neither role needs permission to modify the permanent IDs directly.
CREATE FUNCTION workspace_sync.guard_room_identity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO workspace_sync.retired_rooms (document_id)
        VALUES (OLD.document_id) ON CONFLICT DO NOTHING;
    ELSIF EXISTS (
        SELECT 1 FROM workspace_sync.retired_rooms WHERE document_id = NEW.document_id
    ) THEN
        RAISE unique_violation USING
            MESSAGE = 'document room ID was retired',
            CONSTRAINT = 'retired_rooms_pkey';
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION workspace_sync.guard_room_identity() FROM PUBLIC;

-- An AFTER INSERT trigger runs only for a new room, not a retried insert
-- that hit the room's primary key. The FK orders purge with initialization.
CREATE TRIGGER workspace_room_identity_guard
AFTER INSERT OR DELETE ON workspace_sync.rooms
FOR EACH ROW EXECUTE FUNCTION workspace_sync.guard_room_identity();
