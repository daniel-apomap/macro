SET LOCAL lock_timeout = '2s';

-- The binding survives soft retirement. Keep the snapshot under that exact
-- surface ID; never attach a form draft to a Document row.
CREATE TABLE workspace_sync.form_rooms (
    surface_id UUID PRIMARY KEY REFERENCES public.collab_surfaces(id) ON DELETE RESTRICT,
    revision BIGINT NOT NULL DEFAULT 0 CHECK (revision >= 0),
    snapshot BYTEA NOT NULL CHECK (octet_length(snapshot) BETWEEN 1 AND 4194304),
    peer_authors JSONB NOT NULL
);
