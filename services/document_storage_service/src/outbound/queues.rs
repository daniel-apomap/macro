//! The queues DSS both produces and consumes, on the transport that
//! `DSS_QUEUE_BACKEND` selects.
//!
//! `sqs` (the default) wraps the existing SQS adapters unchanged.
//! `postgres` keeps reminder dispatch, calendar reminder dispatch, webhook
//! events and document deletes in MacroDB's `workspace_queue` through
//! `pg_queue`, with each SQS queue's visibility timeout and receive limit, and
//! schedules the minutely dispatch sweeps that EventBridge sends on AWS.

mod dispatch;
mod document_delete;
mod webhook;

pub use dispatch::{CalendarReminderQueue, ReminderQueue, run_sweep_schedule};
pub use document_delete::{DocumentDeleteConsumer, DocumentDeleteQueue, QueueProjectSearchIndexer};
pub use webhook::WebhookQueue;
