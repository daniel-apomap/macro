-- Static file metadata for installations without DynamoDB. Only the static
-- file service with STATIC_FILE_METADATA_BACKEND=postgres uses it. Everything
-- here is new, so no existing table is locked or scanned.
CREATE SCHEMA workspace_static_files;
REVOKE ALL ON SCHEMA workspace_static_files FROM PUBLIC;

-- One row per reserved file, as in the hosted metadata table. The service
-- marks a row uploaded when it has stored the bytes itself, so no storage
-- event is needed.
CREATE TABLE workspace_static_files.files (
    file_id uuid PRIMARY KEY,
    owner_id text NOT NULL,
    content_type text NOT NULL,
    file_name text NOT NULL,
    -- Caller-supplied public metadata, stored as given.
    extension_data jsonb,
    s3_key text NOT NULL,
    -- The exact size the caller declared at reservation, if any. An upload of
    -- any other size is refused, as a presigned URL signed with it would be.
    content_length bigint CHECK (content_length >= 0),
    is_uploaded boolean NOT NULL DEFAULT false,
    -- SHA-256 of the stored bytes, so a retried upload can be recognised.
    sha256 bytea CHECK (octet_length(sha256) = 32),
    created_at timestamptz NOT NULL DEFAULT now(),
    last_accessed timestamptz NOT NULL DEFAULT now(),
    CHECK (is_uploaded = (sha256 IS NOT NULL))
);
