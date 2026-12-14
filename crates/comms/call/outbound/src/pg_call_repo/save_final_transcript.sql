-- This record is already locked. Never overwrite an earlier transcript,
-- a speaker edit, or the result of a concurrent delivery.
WITH authorized AS MATERIALIZED (
    SELECT c.id
    FROM call_records c
    JOIN workspace_call_capture w ON w.call_id = c.id
    WHERE c.id = $1 AND c.room_name = $2 AND c.ended_at = $3
      AND c.summary IS NULL
      AND w.transcription <> 0 AND w.purged_at IS NULL
      AND w.expires_at > clock_timestamp()
      AND NOT EXISTS (SELECT 1 FROM calls WHERE id = $1)
      AND NOT EXISTS (SELECT 1 FROM call_record_transcripts WHERE call_record_id = $1)
    FOR UPDATE OF w
)
INSERT INTO call_record_transcripts
    (call_record_id, speaker_id, content, started_at, ended_at, sequence_num)
SELECT a.id, s.speaker, s.content, s.started_at, s.ended_at, s.ordinality::int
FROM authorized a
CROSS JOIN unnest($4::text[], $5::text[], $6::timestamptz[], $7::timestamptz[])
    WITH ORDINALITY AS s(speaker, content, started_at, ended_at, ordinality)
