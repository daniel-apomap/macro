SET LOCAL lock_timeout = '2s';

-- A single durable opt-in per live call. Keep the receipt across archival.
CREATE TABLE workspace_call_capture (
    call_id uuid PRIMARY KEY REFERENCES call_entities(id) ON DELETE CASCADE,
    requested_at timestamptz NOT NULL DEFAULT now(),
    recording smallint NOT NULL CHECK (recording BETWEEN 0 AND 4),
    transcription smallint NOT NULL CHECK (transcription BETWEEN 0 AND 4),
    expires_at timestamptz,
    purged_at timestamptz
);

CREATE INDEX workspace_call_capture_due
    ON workspace_call_capture (expires_at, call_id)
    WHERE expires_at IS NOT NULL AND purged_at IS NULL;
