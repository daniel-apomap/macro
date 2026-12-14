-- no-transaction
-- Fail closed if two reservations share bytes. Investigate duplicates and
-- drop an INVALID index before retrying an interrupted build.
CREATE UNIQUE INDEX CONCURRENTLY static_file_object_key
    ON workspace_static_files.files (s3_key);
