-- Private publication receipts double as the deletion outbox. A job must
-- survive removal of the Document and its versions, so there is no FK.
CREATE TABLE private_drive_file_versions (
    document_id text PRIMARY KEY,
    user_id text NOT NULL,
    file_type text NOT NULL CHECK (file_type IN ('pdf', 'docx', 'png', 'jpg', 'jpeg', 'gif', 'webp')),
    document_version bigint NOT NULL,
    sha text NOT NULL,
    store_origin text NOT NULL,
    bucket text NOT NULL,
    original_version text NOT NULL CHECK (original_version NOT IN ('', 'null')),
    preview_version text CHECK (preview_version NOT IN ('', 'null')),
    available_at timestamptz,
    attempt bigint NOT NULL DEFAULT 0,
    CHECK ((file_type = 'docx') = (preview_version IS NOT NULL))
);

CREATE INDEX private_drive_file_versions_due
    ON private_drive_file_versions (store_origin, bucket, available_at, document_id)
    WHERE available_at IS NOT NULL;
