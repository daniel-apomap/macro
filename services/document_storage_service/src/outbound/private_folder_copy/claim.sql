WITH next_object AS MATERIALIZED (
    SELECT copy_id, object_key
    FROM private_drive_copy_objects
    WHERE store_origin = $1 AND bucket = $2 AND available_at <= now()
    ORDER BY available_at, copy_id, object_key
    LIMIT 1 FOR UPDATE SKIP LOCKED
)
UPDATE private_drive_copy_objects j
SET available_at = now() + interval '5 minutes', attempt = attempt + 1
FROM next_object n
WHERE j.copy_id = n.copy_id AND j.object_key = n.object_key
RETURNING j.copy_id, j.object_key, j.version_id, j.attempt
