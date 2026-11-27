SET LOCAL lock_timeout = '5s';

CREATE TABLE bulk_upload_requests (
    request_id UUID PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES "User" (id) ON DELETE CASCADE ON UPDATE CASCADE,
    name TEXT,
    -- Project IDs are historical request metadata, even after a folder is removed.
    parent_id TEXT,
    root_project_id TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (
        status IN ('pending', 'uploaded', 'processing', 'partially_completed', 'completed', 'failed', 'unknown')
    ),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at TIMESTAMPTZ,
    error_message TEXT,
    -- Null until the extractor knows the number of files.
    progress JSONB CHECK (jsonb_typeof(progress) = 'object')
);

CREATE INDEX bulk_upload_requests_user_id_idx ON bulk_upload_requests (user_id);

CREATE TABLE bulk_upload_request_documents (
    request_id UUID NOT NULL REFERENCES bulk_upload_requests (request_id) ON DELETE CASCADE,
    -- A deleted document does not erase the extractor's result for that file.
    document_id TEXT COLLATE "C" NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed', 'unknown')),
    PRIMARY KEY (request_id, document_id)
);
