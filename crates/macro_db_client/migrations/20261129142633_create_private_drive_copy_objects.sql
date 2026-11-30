-- Unpublished destinations by copy operation. There is deliberately no
-- Document FK: intents must survive the failure of the publishing transaction.
CREATE TABLE private_drive_copy_objects (
    copy_id uuid NOT NULL,
    object_key text NOT NULL,
    store_origin text NOT NULL,
    bucket text NOT NULL,
    version_id text CHECK (version_id NOT IN ('', 'null')),
    available_at timestamptz NOT NULL,
    attempt bigint NOT NULL DEFAULT 0,
    PRIMARY KEY (copy_id, object_key)
);

CREATE INDEX private_drive_copy_objects_due
    ON private_drive_copy_objects (store_origin, bucket, available_at, copy_id, object_key);
