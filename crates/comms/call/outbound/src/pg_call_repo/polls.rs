//! PostgreSQL storage of call polls and their ballots.

use super::*;
use call_core::polls::{NewCallPoll, PollBallots, PollVoter, StoredCallPoll, StoredPollVote};

struct BallotRow {
    poll_id: Uuid,
    user_id: Option<String>,
    guest_id: Option<Uuid>,
    guest_name: Option<String>,
    choices: Vec<i16>,
}

impl BallotRow {
    /// A row names a user or a guest with a name; the table's checks
    /// guarantee one of the two.
    fn into_vote(self) -> Option<(Uuid, StoredPollVote)> {
        let voter = match (self.user_id, self.guest_id, self.guest_name) {
            (Some(user_id), None, None) => PollVoter::User(user_id),
            (None, Some(guest_id), Some(name)) => PollVoter::Guest {
                id: GuestId::from_uuid(guest_id),
                name,
            },
            _ => return None,
        };
        let choices = self
            .choices
            .into_iter()
            .filter_map(|choice| u16::try_from(choice).ok())
            .collect();
        Some((self.poll_id, StoredPollVote { voter, choices }))
    }
}

impl PgCallRepo {
    pub(super) async fn read_call_polls(
        &self,
        call_id: Uuid,
        ballots: PollBallots<'_>,
    ) -> Result<Vec<StoredCallPoll>, sqlx::Error> {
        let polls = sqlx::query!(
            r#"SELECT id, room_name, question, options, multiple_choice, anonymous,
                      created_at, closed_at
               FROM workspace_call_polls
               WHERE call_id = $1
               ORDER BY created_at DESC, id DESC"#,
            call_id,
        )
        .fetch_all(&self.pool)
        .await?;

        let rows = match ballots {
            PollBallots::All => {
                sqlx::query_as!(
                    BallotRow,
                    r#"SELECT v.poll_id, v.user_id, v.guest_id, v.guest_name, v.choices
                       FROM workspace_call_poll_votes v
                       JOIN workspace_call_polls p ON p.id = v.poll_id
                       WHERE p.call_id = $1
                       ORDER BY v.voted_at, v.poll_id"#,
                    call_id,
                )
                .fetch_all(&self.pool)
                .await?
            }
            PollBallots::Of(PollVoter::User(user_id)) => {
                sqlx::query_as!(
                    BallotRow,
                    r#"SELECT v.poll_id, v.user_id, v.guest_id, v.guest_name, v.choices
                       FROM workspace_call_poll_votes v
                       JOIN workspace_call_polls p ON p.id = v.poll_id
                       WHERE p.call_id = $1 AND v.user_id = $2"#,
                    call_id,
                    user_id,
                )
                .fetch_all(&self.pool)
                .await?
            }
            PollBallots::Of(PollVoter::Guest { id, .. }) => {
                sqlx::query_as!(
                    BallotRow,
                    r#"SELECT v.poll_id, v.user_id, v.guest_id, v.guest_name, v.choices
                       FROM workspace_call_poll_votes v
                       JOIN workspace_call_polls p ON p.id = v.poll_id
                       WHERE p.call_id = $1 AND v.guest_id = $2"#,
                    call_id,
                    id.as_uuid(),
                )
                .fetch_all(&self.pool)
                .await?
            }
        };

        let mut votes: HashMap<Uuid, Vec<StoredPollVote>> = HashMap::new();
        for (poll_id, vote) in rows.into_iter().filter_map(BallotRow::into_vote) {
            votes.entry(poll_id).or_default().push(vote);
        }

        Ok(polls
            .into_iter()
            .map(|poll| StoredCallPoll {
                votes: votes.remove(&poll.id).unwrap_or_default(),
                id: poll.id,
                room_name: poll.room_name,
                question: poll.question,
                options: poll.options,
                multiple_choice: poll.multiple_choice,
                anonymous: poll.anonymous,
                created_at: poll.created_at,
                closed_at: poll.closed_at,
            })
            .collect())
    }

    pub(super) async fn insert_call_poll(
        &self,
        call_id: Uuid,
        room_name: &str,
        created_by: &str,
        poll: &NewCallPoll,
    ) -> Result<bool, sqlx::Error> {
        let inserted = sqlx::query!(
            r#"INSERT INTO workspace_call_polls
                   (id, call_id, room_name, question, options, multiple_choice, anonymous, created_by)
               SELECT $1::uuid, $2::uuid, $3::text, $4::text, $5::text[], $6::bool, $7::bool, $8::text
               WHERE (SELECT count(*) FROM workspace_call_polls WHERE call_id = $2) < $9
               ON CONFLICT (id) DO NOTHING"#,
            poll.id,
            call_id,
            room_name,
            poll.question,
            poll.options.as_slice(),
            poll.multiple_choice,
            poll.anonymous,
            created_by,
            call_core::polls::MAX_POLLS_PER_CALL,
        )
        .execute(&self.pool)
        .await?;
        Ok(inserted.rows_affected() == 1)
    }

    pub(super) async fn mark_call_poll_closed(
        &self,
        call_id: Uuid,
        poll_id: Uuid,
    ) -> Result<bool, sqlx::Error> {
        let closed = sqlx::query!(
            "UPDATE workspace_call_polls SET closed_at = now()
             WHERE id = $1 AND call_id = $2 AND closed_at IS NULL",
            poll_id,
            call_id,
        )
        .execute(&self.pool)
        .await?;
        Ok(closed.rows_affected() == 1)
    }

    /// The poll row is share-locked, so a close committing meanwhile makes
    /// the ballot wait and then re-read `closed_at`. The live call row ties
    /// the ballot to the session the poll was asked in.
    pub(super) async fn upsert_call_poll_vote(
        &self,
        call_id: Uuid,
        poll_id: Uuid,
        room_name: &str,
        voter: &PollVoter,
        choices: &[u16],
    ) -> Result<bool, sqlx::Error> {
        let choices: Vec<i16> = choices
            .iter()
            .filter_map(|choice| i16::try_from(*choice).ok())
            .collect();
        let recorded = match voter {
            PollVoter::User(user_id) => {
                sqlx::query!(
                    r#"INSERT INTO workspace_call_poll_votes (poll_id, user_id, choices)
                       SELECT p.id, $4::text, $5::smallint[]
                       FROM workspace_call_polls p
                       JOIN calls c ON c.id = p.call_id AND c.room_name = p.room_name
                       WHERE p.id = $1 AND p.call_id = $2 AND p.room_name = $3
                         AND p.closed_at IS NULL
                       FOR SHARE OF p
                       ON CONFLICT (poll_id, user_id) WHERE user_id IS NOT NULL
                       DO UPDATE SET choices = EXCLUDED.choices, voted_at = now()"#,
                    poll_id,
                    call_id,
                    room_name,
                    user_id,
                    choices.as_slice(),
                )
                .execute(&self.pool)
                .await?
            }
            PollVoter::Guest { id, name } => {
                sqlx::query!(
                    r#"INSERT INTO workspace_call_poll_votes (poll_id, guest_id, guest_name, choices)
                       SELECT p.id, $4::uuid, $5::text, $6::smallint[]
                       FROM workspace_call_polls p
                       JOIN calls c ON c.id = p.call_id AND c.room_name = p.room_name
                       WHERE p.id = $1 AND p.call_id = $2 AND p.room_name = $3
                         AND p.closed_at IS NULL
                       FOR SHARE OF p
                       ON CONFLICT (poll_id, guest_id) WHERE guest_id IS NOT NULL
                       DO UPDATE SET choices = EXCLUDED.choices,
                                     guest_name = EXCLUDED.guest_name,
                                     voted_at = now()"#,
                    poll_id,
                    call_id,
                    room_name,
                    id.as_uuid(),
                    name,
                    choices.as_slice(),
                )
                .execute(&self.pool)
                .await?
            }
        };
        Ok(recorded.rows_affected() == 1)
    }
}
