//! PostgreSQL ownership of one capture attempt and its retention deadline.

use super::*;
use crate::domain::capture::{CaptureAttempt, CaptureSelection, CaptureState};

pub(super) fn state_from_db(state: i16) -> CaptureState {
    match state {
        0 => CaptureState::Off,
        1 => CaptureState::Starting,
        2 => CaptureState::Active,
        3 => CaptureState::Finished,
        _ => CaptureState::Unknown,
    }
}

fn state_to_db(state: CaptureState) -> i16 {
    match state {
        CaptureState::Unavailable | CaptureState::Off => 0,
        CaptureState::Starting => 1,
        CaptureState::Active => 2,
        CaptureState::Finished => 3,
        CaptureState::Unknown => 4,
    }
}

impl PgCallRepo {
    pub(super) async fn verified_capture_participant(
        &self,
        call_id: Uuid,
        actor: &str,
    ) -> Result<bool, sqlx::Error> {
        Ok(sqlx::query!(
            "SELECT p.call_id FROM call_participants p
             JOIN \"User\" u ON u.id = p.user_id AND NOT u.\"isAgent\"
             JOIN macro_user m ON m.id = u.macro_user_id AND m.email = u.email
             JOIN macro_user_email_verification v ON v.email = u.email
                 AND v.macro_user_id = m.id AND v.is_verified
             WHERE p.call_id = $1 AND p.user_id = $2 AND p.left_at IS NULL
               AND p.client = 'person'",
            call_id,
            actor,
        )
        .fetch_optional(&self.pool)
        .await?
        .is_some())
    }

    pub(super) async fn capture_attempt(
        &self,
        call_id: Uuid,
    ) -> Result<Option<CaptureAttempt>, sqlx::Error> {
        let row = sqlx::query!(
            "SELECT requested_at, recording, transcription FROM workspace_call_capture WHERE call_id = $1 AND expires_at IS NULL",
            call_id
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|row| CaptureAttempt {
            requested_at: row.requested_at,
            recording: state_from_db(row.recording),
            transcription: state_from_db(row.transcription),
        }))
    }

    pub(super) async fn reserve_capture(
        &self,
        call_id: Uuid,
        actor: &str,
        selection: CaptureSelection,
    ) -> Result<bool, sqlx::Error> {
        // Archival locks the same active row before moving it. Only a
        // committed reservation can authorize external side effects.
        let changed = sqlx::query!(
            "WITH live AS (
                SELECT c.id FROM calls c
                JOIN call_participants p ON p.call_id = c.id AND p.user_id = $2
                JOIN team_user membership ON membership.user_id = p.user_id
                JOIN team workspace ON workspace.id = membership.team_id
                WHERE c.id = $1 AND p.left_at IS NULL AND p.client = 'person'
                  AND (c.created_by = $2 OR (
                      (membership.team_role = 'admin' OR
                       (membership.team_role = 'owner' AND workspace.owner_id = $2))
                      AND EXISTS (SELECT 1 FROM team_user initiator
                                  WHERE initiator.user_id = c.created_by
                                    AND initiator.team_id = membership.team_id)
                  ))
                  AND (c.channel_id IS NULL OR EXISTS (
                      SELECT 1 FROM comms_channel_participants
                      WHERE channel_id = c.channel_id AND user_id = $2 AND left_at IS NULL
                      OFFSET 0
                  ))
                FOR UPDATE OF c
             )
             INSERT INTO workspace_call_capture (call_id, recording, transcription)
             SELECT id, $3, $4 FROM live ON CONFLICT (call_id) DO NOTHING",
            call_id,
            actor,
            i16::from(selection.recording),
            i16::from(selection.transcription)
        )
        .execute(&self.pool)
        .await?;
        Ok(changed.rows_affected() == 1)
    }

    pub(super) async fn change_capture_state(
        &self,
        call_id: Uuid,
        recording: bool,
        expected: &[CaptureState],
        next: CaptureState,
    ) -> Result<bool, sqlx::Error> {
        let expected = expected
            .iter()
            .copied()
            .map(state_to_db)
            .collect::<Vec<_>>();
        let changed = sqlx::query!(
            "UPDATE workspace_call_capture
             SET recording = CASE WHEN $2 THEN $4 ELSE recording END,
                 transcription = CASE WHEN $2 THEN transcription ELSE $4 END
             WHERE call_id = $1 AND expires_at IS NULL
               AND (CASE WHEN $2 THEN recording ELSE transcription END) = ANY($3::smallint[])",
            call_id,
            recording,
            expected.as_slice(),
            state_to_db(next)
        )
        .execute(&self.pool)
        .await?;
        Ok(changed.rows_affected() == 1)
    }

    pub(super) async fn purge_capture_batch(&self) -> Result<(), sqlx::Error> {
        let mut tx = self.pool.begin().await?;
        // Single owner per expiry batch. If cleanup is interrupted, no partial
        // purge is visible and the row remains due on the next pass.
        sqlx::query!("SET LOCAL statement_timeout = '4s'")
            .execute(tx.as_mut())
            .await?;
        sqlx::query!(
            "WITH due AS MATERIALIZED (
                SELECT call_id FROM workspace_call_capture
                WHERE expires_at <= now() AND purged_at IS NULL
                ORDER BY expires_at, call_id LIMIT 8 FOR UPDATE SKIP LOCKED
             ), transcripts AS (
                DELETE FROM call_record_transcripts t USING (
                    SELECT segment.id FROM due
                    CROSS JOIN LATERAL (
                        SELECT id FROM call_record_transcripts
                        WHERE call_record_id = due.call_id LIMIT 1000
                    ) segment
                ) bounded WHERE t.id = bounded.id
             ), records AS (
                UPDATE call_records SET recording_key = NULL, preview_url = NULL,
                    recording_started_at = NULL, summary = NULL, egress_id = NULL
                WHERE id IN (SELECT call_id FROM due)
             )
             UPDATE workspace_call_capture SET purged_at = now()
             WHERE call_id IN (SELECT call_id FROM due)
               AND NOT EXISTS (
                   SELECT 1 FROM call_record_transcripts
                   WHERE call_record_id = workspace_call_capture.call_id OFFSET 1000 LIMIT 1
               )"
        )
        .execute(tx.as_mut())
        .await?;
        tx.commit().await
    }
}
