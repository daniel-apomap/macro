-- General files follow the live folder's grants. They are not editor media
-- or documents, and a reservation is not visible until its version is pinned.
SET LOCAL lock_timeout = '2s';
CREATE TABLE workspace_sync.folder_files (
    folder_id text NOT NULL REFERENCES "Project"(id) ON DELETE CASCADE,
    id uuid NOT NULL,
    user_id text NOT NULL,
    name text NOT NULL CHECK (octet_length(name) BETWEEN 1 AND 240),
    size integer NOT NULL CHECK (size BETWEEN 0 AND 26214400),
    sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
    object_version text CHECK (object_version NOT IN ('', 'null')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (folder_id, id)
);
CREATE INDEX workspace_folder_files_ready ON workspace_sync.folder_files (folder_id, id DESC)
    WHERE object_version IS NOT NULL;
