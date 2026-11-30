//! Reminder and calendar reminder dispatch queues, and the minutely sweep
//! tick that an EventBridge rule puts on their SQS queues.

use std::time::Duration;

use calendar_events::{
    domain::{
        models::CalendarReminderDispatchMessage,
        ports::{CalendarReminderDispatchQueue, RawCalendarDispatchMessage},
    },
    outbound::sqs_dispatch_queue::SqsCalendarDispatchQueue,
};
use chrono::{DateTime, DurationRound, TimeDelta, Utc};
use pg_queue::{OutgoingMessage, PgQueue, QueueError, QueueSettings, ReceivedMessage};
use reminders::{
    domain::{
        models::ReminderDispatchMessage,
        ports::{RawDispatchMessage, ReminderDispatchQueue},
    },
    outbound::sqs_dispatch_queue::{DispatchQueueErr, SqsDispatchQueue},
};
use rootcause::Report;
use sqlx::PgPool;
use tokio_util::sync::CancellationToken;

use crate::config::QueueBackend;

const REMINDER_DISPATCH_QUEUE: &str = "reminder_dispatch";
const CALENDAR_REMINDER_DISPATCH_QUEUE: &str = "calendar_reminder_dispatch";

/// The SQS dispatch queues' visibility timeout and redrive policy
/// (`infra/stacks/cloud-storage-service`).
const DISPATCH_SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(60),
    max_receives: 5,
};

/// The SQS adapters' receive batch and long poll.
const RECEIVE_LIMIT: u16 = 10;
const RECEIVE_WAIT: Duration = Duration::from_secs(20);

/// The payload both EventBridge rules publish every minute. Both
/// `ReminderDispatchOperation::Sweep` and
/// `CalendarReminderDispatchOperation::Sweep` read it.
const SWEEP_PAYLOAD: &str = r#"{"operation":"sweep"}"#;

#[cfg(test)]
mod test;

/// The reminder dispatch queue on the selected transport.
#[derive(Clone)]
pub enum ReminderQueue {
    Sqs(SqsDispatchQueue),
    Postgres(PgQueue),
}

impl ReminderQueue {
    /// The SQS variant uses the hosted queue name, as before.
    pub fn new(backend: QueueBackend, sqs: aws_sdk_sqs::Client, db: PgPool) -> Self {
        match backend {
            QueueBackend::Sqs => Self::Sqs(SqsDispatchQueue::new(
                sqs,
                macro_queues::ReminderDispatchQueue::new().to_string(),
            )),
            QueueBackend::Postgres => {
                Self::Postgres(PgQueue::new(db, REMINDER_DISPATCH_QUEUE, DISPATCH_SETTINGS))
            }
        }
    }
}

/// A reminder dispatch queue operation that failed.
#[derive(Debug, thiserror::Error)]
pub enum ReminderQueueError {
    #[error(transparent)]
    Sqs(#[from] DispatchQueueErr),
    #[error(transparent)]
    Postgres(#[from] QueueError),
    #[error("failed to serialize a dispatch message")]
    Serialize(#[from] serde_json::Error),
}

impl ReminderDispatchQueue for ReminderQueue {
    type Err = ReminderQueueError;

    async fn publish_batch(&self, messages: &[ReminderDispatchMessage]) -> Result<(), Self::Err> {
        match self {
            Self::Sqs(queue) => Ok(queue.publish_batch(messages).await?),
            Self::Postgres(queue) => {
                let messages = messages
                    .iter()
                    .map(|message| serde_json::to_string(message).map(OutgoingMessage::new))
                    .collect::<Result<Vec<_>, _>>()?;
                queue.send(&messages).await?;
                Ok(())
            }
        }
    }

    async fn receive_messages(&self) -> Result<Vec<RawDispatchMessage>, Self::Err> {
        match self {
            Self::Sqs(queue) => Ok(queue.receive_messages().await?),
            Self::Postgres(queue) => Ok(queue
                .receive(RECEIVE_LIMIT, RECEIVE_WAIT)
                .await?
                .into_iter()
                .map(|ReceivedMessage { receipt, body }| RawDispatchMessage {
                    body,
                    receipt_handle: receipt.to_string(),
                })
                .collect()),
        }
    }

    async fn delete_message(&self, receipt_handle: &str) -> Result<(), Self::Err> {
        match self {
            Self::Sqs(queue) => Ok(queue.delete_message(receipt_handle).await?),
            Self::Postgres(queue) => {
                queue.delete(receipt_handle.parse()?).await?;
                Ok(())
            }
        }
    }
}

/// The calendar reminder dispatch queue on the selected transport.
#[derive(Clone)]
pub enum CalendarReminderQueue {
    Sqs(SqsCalendarDispatchQueue),
    Postgres(PgQueue),
}

impl CalendarReminderQueue {
    /// The SQS variant uses the hosted queue name, as before.
    pub fn new(backend: QueueBackend, sqs: aws_sdk_sqs::Client, db: PgPool) -> Self {
        match backend {
            QueueBackend::Sqs => Self::Sqs(SqsCalendarDispatchQueue::new(
                sqs,
                macro_queues::CalendarReminderDispatchQueue::new().to_string(),
            )),
            QueueBackend::Postgres => Self::Postgres(PgQueue::new(
                db,
                CALENDAR_REMINDER_DISPATCH_QUEUE,
                DISPATCH_SETTINGS,
            )),
        }
    }
}

fn report(error: impl std::error::Error + Send + Sync + 'static) -> Report {
    rootcause::report!(error).into()
}

impl CalendarReminderDispatchQueue for CalendarReminderQueue {
    async fn publish_batch(
        &self,
        messages: &[CalendarReminderDispatchMessage],
    ) -> Result<(), Report> {
        match self {
            Self::Sqs(queue) => queue.publish_batch(messages).await,
            Self::Postgres(queue) => {
                let messages = messages
                    .iter()
                    .map(|message| serde_json::to_string(message).map(OutgoingMessage::new))
                    .collect::<Result<Vec<_>, _>>()
                    .map_err(report)?;
                queue.send(&messages).await.map_err(report)?;
                Ok(())
            }
        }
    }

    async fn receive_messages(&self) -> Result<Vec<RawCalendarDispatchMessage>, Report> {
        match self {
            Self::Sqs(queue) => queue.receive_messages().await,
            Self::Postgres(queue) => Ok(queue
                .receive(RECEIVE_LIMIT, RECEIVE_WAIT)
                .await
                .map_err(report)?
                .into_iter()
                .map(
                    |ReceivedMessage { receipt, body }| RawCalendarDispatchMessage {
                        body,
                        receipt_handle: receipt.to_string(),
                    },
                )
                .collect()),
        }
    }

    async fn delete_message(&self, receipt_handle: &str) -> Result<(), Report> {
        match self {
            Self::Sqs(queue) => queue.delete_message(receipt_handle).await,
            Self::Postgres(queue) => {
                let receipt = receipt_handle.parse().map_err(report)?;
                queue.delete(receipt).await.map_err(report)?;
                Ok(())
            }
        }
    }
}

/// The next whole minute strictly after `now`.
fn next_minute(now: DateTime<Utc>) -> Option<DateTime<Utc>> {
    let minute = TimeDelta::minutes(1);
    now.duration_trunc(minute).ok()?.checked_add_signed(minute)
}

/// Stand in for the EventBridge rules: put one sweep tick on each PostgreSQL
/// dispatch queue at every minute boundary until cancelled.
///
/// Every replica runs this. Each sends the next minute's tick before that
/// minute starts, under a key naming it, while the tick is still hidden and
/// pending, so the replicas' sends collapse into one. Only clock skew between
/// replicas and the database could let a second tick through, and a second
/// sweep claims nothing a first one already claimed.
pub async fn run_sweep_schedule(db: PgPool, cancellation_token: CancellationToken) {
    let queues = [
        PgQueue::new(db.clone(), REMINDER_DISPATCH_QUEUE, DISPATCH_SETTINGS),
        PgQueue::new(db, CALENDAR_REMINDER_DISPATCH_QUEUE, DISPATCH_SETTINGS),
    ];

    loop {
        let now = Utc::now();
        let Some(tick) = next_minute(now) else {
            tracing::error!("cannot schedule a dispatch sweep past the end of time");
            return;
        };
        let delay = (tick - now).to_std().unwrap_or(Duration::ZERO);

        let message = OutgoingMessage {
            delay,
            deduplication_key: Some(format!("sweep:{}", tick.timestamp())),
            ..OutgoingMessage::new(SWEEP_PAYLOAD.to_owned())
        };
        for queue in &queues {
            if let Err(error) = queue.send(std::slice::from_ref(&message)).await {
                tracing::error!(error = ?error, queue = queue.name(), "failed to schedule a dispatch sweep");
            }
        }

        tokio::select! {
            biased;
            () = cancellation_token.cancelled() => return,
            () = tokio::time::sleep(delay) => {}
        }
    }
}
