//! A PostgreSQL message queue with the SQS semantics Macro's workers rely on,
//! for installations without SQS. The database needs no extension.
//!
//! All queues share `workspace_queue.messages`, told apart by name. A receive
//! claims visible messages with `FOR UPDATE SKIP LOCKED` and hides them for
//! the queue's visibility timeout, so concurrent consumers never hold the same
//! message at once. A message that is not deleted before its timeout lapses
//! is delivered again, and one received `max_receives` times moves to
//! `workspace_queue.dead_letters` instead. Like SQS, delivery is at least once.
//!
//! Each delivery gets its own [`Receipt`]. A message received again after its
//! timeout lapsed no longer answers to the earlier receipt, so a slow consumer
//! cannot delete or hide work that another consumer now holds.
//!
//! Only the oldest message of a group has a `visible_at`; the rest wait with
//! none until it is deleted or dead-lettered, which makes the next one
//! visible. Changes to a group's membership take a transaction-scoped
//! advisory lock on the group, so a send and an acknowledgement racing on the
//! same group cannot both decide the other will make the next one visible.

#![deny(missing_docs)]

use std::{collections::BTreeSet, fmt, str::FromStr, time::Duration};

use sqlx::{PgPool, Postgres, Transaction};

#[cfg(test)]
mod test;

/// How often a waiting receive looks again for visible messages.
const POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Delivery settings of one queue, the counterparts of an SQS queue's
/// visibility timeout and redrive policy.
#[derive(Clone, Copy, Debug)]
pub struct QueueSettings {
    /// How long a received message stays hidden from other receives.
    pub visibility_timeout: Duration,
    /// Deliveries after which a message is dead-lettered instead of
    /// delivered again.
    pub max_receives: u16,
}

/// One named queue in the shared message table.
#[derive(Clone, Debug)]
pub struct PgQueue {
    pool: PgPool,
    name: &'static str,
    settings: QueueSettings,
}

/// A message to send.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OutgoingMessage {
    /// The payload, stored and delivered unparsed.
    pub body: String,
    /// How long the message stays hidden after it is sent. Ignored in a
    /// group, as in an SQS FIFO queue: a grouped message becomes visible as
    /// soon as it is the oldest of its group.
    pub delay: Duration,
    /// Messages of one group are delivered one at a time, in the order the
    /// database accepted them: a group's next message stays back until the
    /// one before it is deleted or dead-lettered, as in an SQS FIFO group.
    pub group: Option<String>,
    /// A send is dropped while a message with the same key is still in the
    /// queue. Unlike SQS, the key is free again once that message is gone.
    pub deduplication_key: Option<String>,
}

impl OutgoingMessage {
    /// A message visible at once, in no group and never deduplicated.
    pub fn new(body: String) -> Self {
        Self {
            body,
            delay: Duration::ZERO,
            group: None,
            deduplication_key: None,
        }
    }
}

/// One delivery of a message.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ReceivedMessage {
    /// Identifies this delivery to [`PgQueue::delete`] and
    /// [`PgQueue::change_visibility`].
    pub receipt: Receipt,
    /// The payload as it was sent.
    pub body: String,
}

/// Names one delivery of one message. Its text form is the receipt handle the
/// queue ports pass around.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Receipt {
    message_id: i64,
    receive_count: i32,
}

impl Receipt {
    /// The message's identifier, the same across its deliveries.
    pub fn message_id(&self) -> i64 {
        self.message_id
    }

    /// How many times the message has been delivered, this delivery included.
    pub fn receive_count(&self) -> i32 {
        self.receive_count
    }
}

impl fmt::Display for Receipt {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}.{}", self.message_id, self.receive_count)
    }
}

impl FromStr for Receipt {
    type Err = QueueError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        let (message_id, receive_count) =
            value.split_once('.').ok_or(QueueError::MalformedReceipt)?;

        Ok(Self {
            message_id: message_id
                .parse()
                .map_err(|_| QueueError::MalformedReceipt)?,
            receive_count: receive_count
                .parse()
                .map_err(|_| QueueError::MalformedReceipt)?,
        })
    }
}

/// A queue operation that failed.
#[derive(Debug, thiserror::Error)]
pub enum QueueError {
    /// The database refused or could not run the statement.
    #[error("queue database request failed")]
    Database(#[from] sqlx::Error),
    /// A receipt handle did not come from [`Receipt`].
    #[error("malformed queue receipt handle")]
    MalformedReceipt,
}

/// Whole milliseconds, saturating; Postgres rejects an interval that long
/// rather than wrapping it.
fn milliseconds(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

impl PgQueue {
    /// Address the queue `name` in the shared message table.
    pub fn new(pool: PgPool, name: &'static str, settings: QueueSettings) -> Self {
        Self {
            pool,
            name,
            settings,
        }
    }

    /// The queue's name in the message table.
    pub fn name(&self) -> &'static str {
        self.name
    }

    /// Send messages in one transaction, in order. Returns how many were
    /// added; deduplicated sends are not counted.
    #[tracing::instrument(err, skip(self, messages), fields(queue = self.name, message_count = messages.len()))]
    pub async fn send(&self, messages: &[OutgoingMessage]) -> Result<u64, QueueError> {
        if messages.is_empty() {
            return Ok(0);
        }

        let bodies: Vec<String> = messages.iter().map(|m| m.body.clone()).collect();
        let groups: Vec<Option<String>> = messages.iter().map(|m| m.group.clone()).collect();
        let keys: Vec<Option<String>> = messages
            .iter()
            .map(|m| m.deduplication_key.clone())
            .collect();
        let delays: Vec<i64> = messages.iter().map(|m| milliseconds(m.delay)).collect();
        let touched: BTreeSet<String> = messages.iter().filter_map(|m| m.group.clone()).collect();

        let mut transaction = self.pool.begin().await?;
        self.lock_groups(&mut transaction, &touched).await?;

        // Grouped messages arrive without a visible_at; the promotion below
        // gives one to each group's oldest. Ordering the insert by position
        // gives a group's messages ascending identities in the order passed.
        let result = sqlx::query!(
            r#"
            INSERT INTO workspace_queue.messages (queue, body, group_key, deduplication_key, visible_at)
            SELECT $1, m.body, m.group_key, m.deduplication_key,
                   CASE WHEN m.group_key IS NULL
                        THEN now() + m.delay_ms * interval '1 millisecond'
                   END
            FROM UNNEST($2::text[], $3::text[], $4::text[], $5::bigint[])
                WITH ORDINALITY AS m(body, group_key, deduplication_key, delay_ms, position)
            ORDER BY m.position
            ON CONFLICT (queue, deduplication_key) WHERE deduplication_key IS NOT NULL
            DO NOTHING
            "#,
            self.name,
            &bodies,
            &groups as &[Option<String>],
            &keys as &[Option<String>],
            &delays,
        )
        .execute(&mut *transaction)
        .await?;

        self.promote_group_heads(&mut transaction, &touched).await?;
        transaction.commit().await?;

        Ok(result.rows_affected())
    }

    /// Claim up to `limit` visible messages without waiting. Messages already
    /// delivered `max_receives` times are dead-lettered instead of returned.
    pub async fn claim(&self, limit: u16) -> Result<Vec<ReceivedMessage>, QueueError> {
        // Exhausted messages are claimed like any other, so finding them costs
        // no separate scan, and moved to the dead letters below.
        let mut claimed = sqlx::query!(
            r#"
            WITH claimable AS (
                SELECT id
                FROM workspace_queue.messages
                WHERE queue = $1 AND visible_at <= now()
                ORDER BY visible_at, id
                LIMIT $2
                FOR UPDATE SKIP LOCKED
            )
            UPDATE workspace_queue.messages m
            SET receive_count = m.receive_count + 1,
                visible_at = now() + $3::bigint * interval '1 millisecond'
            FROM claimable
            WHERE m.id = claimable.id
            RETURNING m.id, m.body, m.receive_count
            "#,
            self.name,
            i64::from(limit),
            milliseconds(self.settings.visibility_timeout),
        )
        .fetch_all(&self.pool)
        .await?;

        claimed.sort_by_key(|row| row.id);
        let max_receives = i32::from(self.settings.max_receives);
        let (delivered, exhausted): (Vec<_>, Vec<_>) = claimed
            .into_iter()
            .partition(|row| row.receive_count <= max_receives);

        if !exhausted.is_empty() {
            let ids: Vec<i64> = exhausted.iter().map(|row| row.id).collect();
            self.dead_letter(&ids).await?;
        }

        Ok(delivered
            .into_iter()
            .map(|row| ReceivedMessage {
                receipt: Receipt {
                    message_id: row.id,
                    receive_count: row.receive_count,
                },
                body: row.body,
            })
            .collect())
    }

    /// Claim up to `limit` messages, waiting up to `wait` for the first one
    /// when none is visible, like an SQS long poll. One span per receive,
    /// not per claim: an idle queue is claimed once a second.
    #[tracing::instrument(err, skip(self), fields(queue = self.name, received = tracing::field::Empty))]
    pub async fn receive(
        &self,
        limit: u16,
        wait: Duration,
    ) -> Result<Vec<ReceivedMessage>, QueueError> {
        let deadline = tokio::time::Instant::now() + wait;

        loop {
            let messages = self.claim(limit).await?;
            let now = tokio::time::Instant::now();
            if !messages.is_empty() || now >= deadline {
                tracing::Span::current().record("received", messages.len());
                return Ok(messages);
            }

            tokio::time::sleep(POLL_INTERVAL.min(deadline - now)).await;
        }
    }

    /// Acknowledge a delivery. Returns `false`, deleting nothing, when the
    /// message has since been delivered again or is already gone.
    #[tracing::instrument(err, skip(self), fields(queue = self.name))]
    pub async fn delete(&self, receipt: Receipt) -> Result<bool, QueueError> {
        let mut transaction = self.pool.begin().await?;
        let deleted = sqlx::query!(
            r#"
            DELETE FROM workspace_queue.messages
            WHERE id = $1 AND queue = $2 AND receive_count = $3
            RETURNING group_key
            "#,
            receipt.message_id,
            self.name,
            receipt.receive_count,
        )
        .fetch_optional(&mut *transaction)
        .await?;

        let Some(row) = deleted else {
            return Ok(false);
        };
        let touched: BTreeSet<String> = row.group_key.into_iter().collect();
        self.lock_groups(&mut transaction, &touched).await?;
        self.promote_group_heads(&mut transaction, &touched).await?;
        transaction.commit().await?;

        Ok(true)
    }

    /// Hide a delivered message for `timeout` from now, to delay its retry or
    /// to keep it while slow work finishes. Returns `false` when the receipt
    /// is no longer current.
    #[tracing::instrument(err, skip(self), fields(queue = self.name))]
    pub async fn change_visibility(
        &self,
        receipt: Receipt,
        timeout: Duration,
    ) -> Result<bool, QueueError> {
        let result = sqlx::query!(
            r#"
            UPDATE workspace_queue.messages
            SET visible_at = now() + $4::bigint * interval '1 millisecond'
            WHERE id = $1 AND queue = $2 AND receive_count = $3
            "#,
            receipt.message_id,
            self.name,
            receipt.receive_count,
            milliseconds(timeout),
        )
        .execute(&self.pool)
        .await?;

        Ok(result.rows_affected() > 0)
    }

    /// Move claimed messages to the dead letters, recording the deliveries
    /// they had before this claim.
    async fn dead_letter(&self, ids: &[i64]) -> Result<(), QueueError> {
        // The groups come from the deleted rows, not from the dead letters,
        // which the service login may write but not read.
        let mut transaction = self.pool.begin().await?;
        let moved = sqlx::query!(
            r#"
            WITH exhausted AS (
                DELETE FROM workspace_queue.messages
                WHERE id = ANY($1) AND queue = $2
                RETURNING id, queue, body, group_key, deduplication_key, receive_count, enqueued_at
            ), buried AS (
                INSERT INTO workspace_queue.dead_letters
                    (id, queue, body, group_key, deduplication_key, receive_count, enqueued_at)
                SELECT id, queue, body, group_key, deduplication_key, receive_count - 1, enqueued_at
                FROM exhausted
            )
            SELECT group_key FROM exhausted
            "#,
            ids,
            self.name,
        )
        .fetch_all(&mut *transaction)
        .await?;

        let touched: BTreeSet<String> = moved
            .iter()
            .filter_map(|row| row.group_key.clone())
            .collect();
        self.lock_groups(&mut transaction, &touched).await?;
        self.promote_group_heads(&mut transaction, &touched).await?;
        transaction.commit().await?;

        tracing::warn!(
            queue = self.name,
            dead_lettered = moved.len(),
            "moved messages that reached the receive limit to the dead letters"
        );

        Ok(())
    }

    /// Serialize membership changes of `groups` until the transaction ends.
    /// Locks are taken in key order, so two transactions cannot deadlock.
    async fn lock_groups(
        &self,
        transaction: &mut Transaction<'_, Postgres>,
        groups: &BTreeSet<String>,
    ) -> Result<(), QueueError> {
        for group in groups {
            // The seed keeps these keys apart from other hashtextextended locks.
            sqlx::query!(
                "SELECT pg_advisory_xact_lock(hashtextextended($1::text || '/' || $2::text, 7461))",
                self.name,
                group,
            )
            .execute(&mut **transaction)
            .await?;
        }

        Ok(())
    }

    /// Make the oldest message of each locked group visible if it has no
    /// `visible_at` yet: a new group's first message, or the next message
    /// after a deleted or dead-lettered one.
    async fn promote_group_heads(
        &self,
        transaction: &mut Transaction<'_, Postgres>,
        groups: &BTreeSet<String>,
    ) -> Result<(), QueueError> {
        if groups.is_empty() {
            return Ok(());
        }

        let groups: Vec<String> = groups.iter().cloned().collect();
        sqlx::query!(
            r#"
            UPDATE workspace_queue.messages m
            SET visible_at = now()
            FROM UNNEST($2::text[]) AS g(group_key)
            CROSS JOIN LATERAL (
                SELECT head.id
                FROM workspace_queue.messages head
                WHERE head.queue = $1 AND head.group_key = g.group_key
                ORDER BY head.id
                LIMIT 1
            ) oldest
            WHERE m.id = oldest.id AND m.visible_at IS NULL
            "#,
            self.name,
            &groups,
        )
        .execute(&mut **transaction)
        .await?;

        Ok(())
    }
}
