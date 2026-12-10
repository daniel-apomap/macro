//! The document delete queue: its producers (document purge, permanent
//! deletion, folder purge and the legacy user purge) and the delete document
//! worker's receive side.
//!
//! The worker reads a document ID and an optional owner from SQS message
//! attributes. A PostgreSQL message carries the same two values in its body
//! and is handed to the worker in that SQS shape, so the worker itself does
//! not depend on the transport.

use std::{sync::Arc, time::Duration};

use anyhow::Context;
use aws_sdk_sqs::types::{Message, MessageAttributeValue};
use documents_core::{models::DocumentError, purge::DocumentPurgeQueue};
use macro_event_broker_core::MacroEventBroker;
use model_owner::Owner;
use pg_queue::{OutgoingMessage, PgQueue, QueueSettings, ReceivedMessage};
use folder_core::ports::ProjectSearchIndexer;
use folder_outbound::SqsProjectSearchIndexer;
use sqlx::PgPool;

use crate::config::QueueBackend;

#[cfg(test)]
mod test;

const DOCUMENT_DELETE_QUEUE: &str = "document_delete";

/// The SQS delete queue's default visibility timeout and redrive policy
/// (`infra/stacks/cloud-storage-service/delete-document-handler.ts`).
const DOCUMENT_DELETE_SETTINGS: QueueSettings = QueueSettings {
    visibility_timeout: Duration::from_secs(30),
    max_receives: 5,
};

/// A PostgreSQL delete message: the SQS message's two attributes, under the
/// same names. `user_id` is the owner principal; without it the worker loads
/// the owner and deletes the document's rows itself.
#[derive(Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
struct DocumentDeleteMessage {
    document_id: String,
    use r_id: Option<String>,
}

fn queue(db: PgPool) -> PgQueue {
    PgQueue::new(db, DOCUMENT_DELETE_QUEUE, DOCUMENT_DELETE_SETTINGS)
}

/// Sends document delete work on the selected transport.
#[derive(Clone)]
pub enum DocumentDeleteQueue {
    Sqs(Arc<sqs_client::SQS>),
    Postgres(PgQueue),
}

impl DocumentDeleteQueue {
    /// `sqs` must carry the document delete queue.
    pub fn new(backend: QueueBackend, sqs: Arc<sqs_client::SQS>, db: PgPool) -> Self {
        match backend {
            QueueBackend::Sqs => Self::Sqs(sqs),
            QueueBackend::Postgres => Self::Postgres(queue(db)),
        }
    }

    /// Schedule cleanup of one document whose rows are already gone or
    /// that its caller deletes, owned by the `owner` principal.
    pub async fn enqueue_for_owner(&self, owner: &str, document_id: &str) -> anyhow::Result<()> {
        match self {
            Self::Sqs(sqs) => sqs.enqueue_document_delete(owner, document_id).await,
            Self::Postgres(_) => {
                self.enqueue_with_owners(vec![(document_id.to_owned(), owner.to_owned())])
                    .await
            }
        }
    }

    /// Schedule cleanup of `(document_id, owner)` pairs.
    pub async fn enqueue_with_owners(
        &self,
        documents: Vec<(String, String)>,
    ) -> anyhow::Result<()> {
        match self {
            Self::Sqs(sqs) => sqs.bulk_enqueue_document_delete_with_owner(documents).await,
            Self::Postgres(queue) => {
                let messages = documents
                    .into_iter()
                    .map(|(document_id, user_id)| {
                        serde_json::to_string(&DocumentDeleteMessage {
                            document_id,
                            use r_id: Some(user_id),
                        })
                        .map(OutgoingMessage::new)
                    })
                    .collect::<Result<Vec<_>, _>>()?;
                queue.send(&messages).await?;
                Ok(())
            }
        }
    }
}

impl DocumentPurgeQueue for DocumentDeleteQueue {
    async fn enqueue(&self, document_id: String, owner: Owner) -> Result<(), DocumentError> {
        self.enqueue_for_owner(&owner.principal_id(), &document_id)
            .await
            .map_err(DocumentError::Internal)
    }
}

/// Folder purge cleanup: search removal stays on the event broker, document
/// deletes follow the selected transport.
#[derive(Clone)]
pub struct QueueProjectSearchIndexer<B: MacroEventBroker> {
    search: SqsProjectSearchIndexer<B>,
    deletes: DocumentDeleteQueue,
}

impl<B: MacroEventBroker> QueueProjectSearchIndexer<B> {
    /// On SQS, `search` also sends the deletes, exactly as before.
    pub fn new(search: SqsProjectSearchIndexer<B>, deletes: DocumentDeleteQueue) -> Self {
        Self { search, deletes }
    }
}

impl<B: MacroEventBroker> ProjectSearchIndexer for QueueProjectSearchIndexer<B> {
    async fn remove_documents(&self, document_ids: Vec<String>) -> anyhow::Result<()> {
        self.search.remove_documents(document_ids).await
    }

    async fn enqueue_document_deletes(
        &self,
        documents: Vec<(String, String)>,
    ) -> anyhow::Result<()> {
        match &self.deletes {
            DocumentDeleteQueue::Sqs(_) => self.search.enqueue_document_deletes(documents).await,
            DocumentDeleteQueue::Postgres(_) => self.deletes.enqueue_with_owners(documents).await,
        }
    }
}

/// The delete document worker's receive side on the selected transport.
pub enum DocumentDeleteConsumer {
    Sqs(sqs_worker::SQSWorker),
    Postgres {
        queue: PgQueue,
        receive_limit: u16,
        receive_wait: Duration,
    },
}

impl DocumentDeleteConsumer {
    /// Both transports receive `max_messages` at a time and wait up to
    /// `wait_time_seconds` for the first.
    pub fn new(
        backend: QueueBackend,
        sqs: aws_sdk_sqs::Client,
        queue_url: String,
        db: PgPool,
        max_messages: i32,
        wait_time_seconds: i32,
    ) -> anyhow::Result<Self> {
        Ok(match backend {
            QueueBackend::Sqs => Self::Sqs(sqs_worker::SQSWorker::new(
                sqs,
                queue_url,
                max_messages,
                wait_time_seconds,
            )),
            QueueBackend::Postgres => Self::Postgres {
                queue: queue(db),
                receive_limit: u16::try_from(max_messages)
                    .context("QUEUE_MAX_MESSAGES out of range")?,
                receive_wait: Duration::from_secs(
                    u64::try_from(wait_time_seconds)
                        .context("QUEUE_WAIT_TIME_SECONDS out of range")?,
                ),
            },
        })
    }

    /// Receive a batch, waiting for the first message as configured.
    pub async fn receive_messages(&self) -> anyhow::Result<Vec<Message>> {
        match self {
            Self::Sqs(worker) => worker.receive_messages().await,
            Self::Postgres {
                queue,
                receive_limit,
                receive_wait,
            } => queue
                .receive(*receive_limit, *receive_wait)
                .await?
                .into_iter()
                .map(sqs_message)
                .collect(),
        }
    }

    /// Acknowledge a handled or unusable message.
    pub async fn cleanup_message(&self, message: &Message) -> anyhow::Result<()> {
        match self {
            Self::Sqs(worker) => worker.cleanup_message(message).await,
            Self::Postgres { queue, .. } => {
                let receipt = message
                    .receipt_handle
                    .as_deref()
                    .context("no receipt handle found for message")?;
                queue.delete(receipt.parse()?).await?;
                Ok(())
            }
        }
    }
}

/// The SQS form of a PostgreSQL delete message.
fn sqs_message(ReceivedMessage { receipt, body }: ReceivedMessage) -> anyhow::Result<Message> {
    let mut message = Message::builder()
        .message_id(receipt.message_id().to_string())
        .receipt_handle(receipt.to_string());

    // A body that does not parse leaves the message without attributes, which
    // the worker acknowledges and reports, as it does for such an SQS message.
    match serde_json::from_str::<DocumentDeleteMessage>(&body) {
        Ok(delete) => {
            message =
                message.message_attributes("document_id", string_attribute(delete.document_id)?);
            if let Some(owner) = delete.user_id {
                message = message.message_attributes("user_id", string_attribute(owner)?);
            }
        }
        Err(error) => tracing::error!(error = ?error, "unparseable document delete message"),
    }

    Ok(message.body(body).build())
}

fn string_attribute(value: String) -> anyhow::Result<MessageAttributeValue> {
    Ok(MessageAttributeValue::builder()
        .data_type("String")
        .string_value(value)
        .build()?)
}
