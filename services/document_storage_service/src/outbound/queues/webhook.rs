//! The webhook event queue. On PostgreSQL it keeps the FIFO contract in the
//! webhook crate's README: one group per webhook and deduplication by
//! `<webhook_id>:<event_id>`.

use std::{sync::Arc, time::Duration};

use anyhow::Context;
use pg_queue::{OutgoingMessage, PgQueue, QueueSettings, ReceivedMessage};
use sqlx::PgPool;
use webhook_core::{
    models::{RawWebhookEventQueueMessage, WebhookEventQueueMessage},
    ports::{WebhookEventEnqueuer, WebhookEventQueue},
};
use webhook_outbound::SqsWebhookQueue;

use crate::config::QueueBackend;

#[cfg(test)]
mod test;

const WEBHOOK_EVENT_QUEUE: &str = "webhook_event";

/// The SQS webhook queue's visibility timeout and FIFO redrive policy
/// (`infra/stacks/cloud-storage-service`).
const WEBHOOK_SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(30),
    max_receives: 20,
};

/// The webhook event queue on the selected transport.
#[derive(Clone)]
pub enum WebhookQueue {
    Sqs(SqsWebhookQueue),
    Postgres {
        queue: PgQueue,
        receive_limit: u16,
        receive_wait: Duration,
    },
}

impl WebhookQueue {
    /// Both transports receive `max_messages` at a time and wait up to
    /// `wait_time_seconds` for the first.
    pub fn new(
        backend: QueueBackend,
        sqs: Arc<sqs_client::SQS>,
        db: PgPool,
        max_messages: i32,
        wait_time_seconds: i32,
    ) -> anyhow::Result<Self> {
        Ok(match backend {
            QueueBackend::Sqs => Self::Sqs(SqsWebhookQueue::new(
                sqs,
                macro_queues::WebhookEventQueue::new().to_string(),
                max_messages,
                wait_time_seconds,
            )),
            QueueBackend::Postgres => Self::Postgres {
                queue: PgQueue::new(db, WEBHOOK_EVENT_QUEUE, WEBHOOK_SETTINGS),
                receive_limit: u16::try_from(max_messages)
                    .context("WEBHOOK_QUEUE_MAX_MESSAGES out of range")?,
                receive_wait: Duration::from_secs(
                    u64::try_from(wait_time_seconds)
                        .context("WEBHOOK_QUEUE_WAIT_TIME_SECONDS out of range")?,
                ),
            },
        })
    }
}

impl WebhookEventEnqueuer for WebhookQueue {
    type Err = anyhow::Error;

    async fn enqueue(&self, message: WebhookEventQueueMessage) -> Result<(), Self::Err> {
        match self {
            Self::Sqs(queue) => queue.enqueue(message).await,
            Self::Postgres { queue, .. } => {
                let outgoing = OutgoingMessage {
                    group: Some(message.webhook_id.clone()),
                    deduplication_key: Some(format!(
                        "{}:{}",
                        message.webhook_id, message.event.event_id
                    )),
                    ..OutgoingMessage::new(
                        serde_json::to_string(&message)
                            .context("unable to serialize webhook queue message")?,
                    )
                };
                queue.send(&[outgoing]).await?;
                Ok(())
            }
        }
    }
}

impl WebhookEventQueue for WebhookQueue {
    type Err = anyhow::Error;

    async fn receive_messages(&self) -> Result<Vec<RawWebhookEventQueueMessage>, Self::Err> {
        match self {
            Self::Sqs(queue) => queue.receive_messages().await,
            Self::Postgres {
                queue,
                receive_limit,
                receive_wait,
            } => Ok(queue
                .receive(*receive_limit, *receive_wait)
                .await?
                .into_iter()
                .map(
                    |ReceivedMessage { receipt, body }| RawWebhookEventQueueMessage {
                        message_id: Some(receipt.message_id().to_string()),
                        body: Some(body),
                        receipt_handle: Some(receipt.to_string()),
                        // The PostgreSQL queue reports neither.
                        receive_count: None,
                        trace_context: Default::default(),
                    },
                )
                .collect()),
        }
    }

    async fn delete_message(&self, receipt_handle: &str) -> Result<(), Self::Err> {
        match self {
            Self::Sqs(queue) => queue.delete_message(receipt_handle).await,
            Self::Postgres { queue, .. } => {
                queue.delete(receipt_handle.parse()?).await?;
                Ok(())
            }
        }
    }

    async fn delay_message(&self, receipt_handle: &str, delay: Duration) -> Result<(), Self::Err> {
        match self {
            Self::Sqs(queue) => queue.delay_message(receipt_handle, delay).await,
            Self::Postgres { queue, .. } => {
                queue
                    .change_visibility(receipt_handle.parse()?, delay)
                    .await?;
                Ok(())
            }
        }
    }
}
