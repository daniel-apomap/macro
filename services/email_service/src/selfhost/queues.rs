//! `EMAIL_QUEUE_BACKEND=postgres`: the SQS clients of both email processes
//! are answered from `workspace_queue` by `sqs_pg_connector`.
//!
//! Every queue either process sends to or receives from has a route, with
//! the hosted queue's visibility timeout and receive limit
//! (`infra/stacks/email-service/index.ts`). Queues nobody consumes in a
//! self-hosted installation (contacts, notification ingress, search events)
//! keep their messages in `workspace_queue` rather than failing the mailbox
//! projection that sends them.

use std::time::Duration;

use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use sqs_pg_connector::{PgSqsConnector, QueueRoute, QueueSettings};

use super::QueueBackend;
use crate::config::Config;

/// Connections the connector may hold; claims and sends are short.
const QUEUE_POOL_CONNECTIONS: u32 = 4;

const fn settings(visibility_seconds: u64, max_receives: u16) -> QueueSettings {
    QueueSettings {
        visibility_timeout: Duration::from_secs(visibility_seconds),
        max_receives,
    }
}

/// Every queue URL the email processes use, its `workspace_queue` name and
/// the hosted queue's settings (the infrastructure default is 30 s and 5).
fn routes() -> Vec<QueueRoute> {
    let route = |url: String, queue: &'static str, settings: QueueSettings| QueueRoute {
        url,
        queue,
        settings,
    };
    vec![
        route(
            macro_queues::LinkManagerQueue::new().to_string(),
            "email_link_manager",
            settings(300, 5),
        ),
        route(
            macro_queues::LinkMaintenanceQueue::new().to_string(),
            "email_link_maintenance",
            settings(300, 5),
        ),
        route(
            macro_queues::EmailScheduledQueue::new().to_string(),
            "email_scheduled",
            settings(30, 5),
        ),
        route(
            macro_queues::EmailBackfillQueue::new().to_string(),
            "email_backfill",
            settings(60, 20),
        ),
        route(
            macro_queues::EmailCrmCleanupQueue::new().to_string(),
            "email_crm_cleanup",
            settings(60, 5),
        ),
        // FIFO per mailbox: the message group is the queue's group key.
        route(
            macro_queues::EmailCrmPopulationQueue::new().to_string(),
            "email_crm_population",
            settings(60, 100),
        ),
        route(
            macro_queues::GmailInboxSyncQueue::new().to_string(),
            "email_gmail_inbox_sync",
            settings(60, 3),
        ),
        route(
            macro_queues::GmailInboxSyncRetryQueue::new().to_string(),
            "email_gmail_inbox_sync_retry",
            settings(60, 100),
        ),
        route(
            macro_queues::GmailOpsQueue::new().to_string(),
            "email_gmail_ops",
            settings(60, 3),
        ),
        route(
            macro_queues::GmailOpsRetryQueue::new().to_string(),
            "email_gmail_ops_retry",
            settings(60, 100),
        ),
        route(
            macro_queues::SfsUploaderQueue::new().to_string(),
            "email_sfs_uploader",
            settings(60, 5),
        ),
        route(
            macro_queues::SfsDeleteQueue::new().to_string(),
            "email_sfs_delete",
            settings(30, 5),
        ),
        // Produced here, consumed by services a self-hosted installation does
        // not run; kept for a later consumer.
        route(
            macro_queues::ContactsQueue::new().to_string(),
            "email_contacts",
            settings(30, 5),
        ),
        route(
            macro_queues::NotificationIngressQueue::new().to_string(),
            "email_notification_ingress",
            settings(30, 5),
        ),
        route(
            macro_queues::SearchEventQueue::new().to_string(),
            "email_search_event",
            settings(30, 5),
        ),
    ]
}

/// Builds the process's SQS clients on the configured transport.
#[derive(Clone, Debug)]
pub struct QueueTransport(Option<PgSqsConnector>);

impl QueueTransport {
    /// The transport `EMAIL_QUEUE_BACKEND` selects. The PostgreSQL pool is
    /// lazy and separate from the service's own.
    pub fn new(config: &Config) -> anyhow::Result<Self> {
        match config.email_queue_backend {
            QueueBackend::Sqs => Ok(Self(None)),
            QueueBackend::Postgres => {
                let options = config
                    .macro_db_url
                    .as_ref()
                    .parse::<PgConnectOptions>()?
                    .application_name("email_queue");
                let (_, max_connections) = super::pool_size(
                    config.email_queue_db_max_connections,
                    (0, QUEUE_POOL_CONNECTIONS),
                );
                let pool = PgPoolOptions::new()
                    .min_connections(0)
                    .max_connections(max_connections)
                    .idle_timeout(Duration::from_secs(60))
                    .connect_lazy_with(options);
                Ok(Self(Some(PgSqsConnector::new(pool, routes()))))
            }
        }
    }

    /// `client` itself on SQS; otherwise a client with the same
    /// configuration whose requests `workspace_queue` answers.
    pub fn client(&self, client: aws_sdk_sqs::Client) -> aws_sdk_sqs::Client {
        match &self.0 {
            None => client,
            Some(connector) => connector.client(client.config().to_builder()),
        }
    }
}
