SET LOCAL lock_timeout = '2s';

-- A project's description is the collab surface that carries the
-- initiative's ID. Keep its Loro state under that exact surface ID, apart
-- from Document rooms. The binding survives soft retirement.
CREATE TABLE workspace_sync.initiative_description_rooms (
    surface_id UUID PRIMARY KEY REFERENCES public.collab_surfaces(id) ON DELETE RESTRICT,
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
    snapshot BYTEA NOT NULL CHECK (octet_length(snapshot) BETWEEN 1 AND 4194304),
    peer_authors JSONB NOT NULL
);
