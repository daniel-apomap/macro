SET LOCAL lock_timeout = '2s';

-- A claim is permanent, even when S3 times out. Also fence older upload
-- handlers that do not yet test the claim in their completion UPDATE.
ALTER TABLE workspace_static_files.files
    ADD COLUMN cleanup_claimed_at timestamptz,
    ADD CONSTRAINT static_file_cleanup_pending
        CHECK (cleanup_claimed_at IS NULL OR NOT is_uploaded) NOT VALID;
