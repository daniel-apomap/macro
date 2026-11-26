-- Only new private document attachments use this binding. A file UUID or its
-- original uploader is not authority to read it: access follows the document.
SET LOCAL lock_timeout = '2s';
CREATE TABLE workspace_sync.media (
    id uuid PRIMARY KEY,
    document_id text NOT NULL REFERENCES workspace_sync.rooms ON DELETE CASCADE,
    uploader text NOT NULL,
    sha256 bytea NOT NULL CHECK (octet_length(sha256) = 32),
    content_type text NOT NULL,
    size integer NOT NULL CHECK (size > 0 AND size <= 26214400),
    object_version text,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX workspace_media_document ON workspace_sync.media(document_id);
