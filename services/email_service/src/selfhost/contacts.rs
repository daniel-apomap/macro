//! Run the upstream contact workers next to the IMAP workers. Both use the
//! mail pool and the same PostgreSQL queue transport as the producer.
use std::sync::Arc;

use contacts_core::service::{ContactsDomainService, ContactsOutboxServiceImpl};
use contacts_inbound::worker::{ContactsWorker, OutboxWorker};
use contacts_outbound::{gateway::ConnectionGatewayNotifier, repository::DbContactsRepository};
use sqlx::PgPool;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

/// This transport always has a matching, list-aware consumer in the same
/// release. Hosted rollouts continue to follow their existing flag.
pub fn producer(
    config: &crate::config::Config,
    client: aws_sdk_sqs::Client,
    flags: Option<feature_flags_outbound::posthog::PostHogFeatureFlags>,
) -> crate::composition::ContactsProducer {
    let mut producer = crate::composition::contacts_producer(
        client,
        macro_queues::ContactsQueue::new().to_string(),
        config.environment,
        flags,
    );
    if config.email_queue_backend == super::QueueBackend::Postgres {
        producer.writes = contacts_core::list_writes::ContactListWrites::Fixed(true);
    }
    producer
}

/// One claim at a time so visibility doesn't expire behind earlier work.
/// A claim interrupted on shutdown is redelivered, not acknowledged.
pub fn start(
    db: &PgPool,
    client: aws_sdk_sqs::Client,
    internal_key: String,
    tracker: &TaskTracker,
    shutdown: &CancellationToken,
) -> anyhow::Result<()> {
    let gateway = service_urls::ConnectionGatewayUrl::new()?;
    let notifier = ConnectionGatewayNotifier::new(internal_key, gateway.to_string())
        .map_err(|_| anyhow::anyhow!("invalid contacts gateway configuration"))?;
    let service = Arc::new(ContactsDomainService {
        repository: DbContactsRepository::new(db.clone()),
        notifier: Some(notifier),
    });
    let queue = sqs_worker::SQSWorker::new(
        client,
        macro_queues::ContactsQueue::new().to_string(),
        1,
        10,
    );
    let contacts = ContactsWorker::new(queue, service.clone());
    let outbox = OutboxWorker {
        service: ContactsOutboxServiceImpl {
            outbox_repo: DbContactsRepository::new(db.clone()),
            inner_service: service,
        },
    };
    let stop = shutdown.clone();
    tracker.spawn(async move {
        tokio::select! {
            _ = stop.cancelled() => {},
            _ = contacts.poll() => {},
            _ = outbox.run() => {},
        }
    });
    Ok(())
}
