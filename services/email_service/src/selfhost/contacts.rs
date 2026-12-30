//! Run the upstream contact workers next to the IMAP workers. Both use the
//! mail pool and the same PostgreSQL queue transport as the producer.
use std::sync::Arc;

use contacts_core::service::{ContactsDomainService, ContactsOutboxServiceImpl};
use contacts_inbound::worker::{ContactsWorker, OutboxWorker};
use contacts_outbound::{gateway::ConnectionGatewayNotifier, repository::DbContactsRepository};
use sqlx::PgPool;
use tokio_util::{sync::CancellationToken, task::TaskTracker};

/// The contacts producer on the configured queue transport. A self-hosted
/// installation runs the list-aware consumer in the same release, so it lists
/// `contacts-list-writes` among its flags.
pub fn producer(
    client: aws_sdk_sqs::Client,
    flags: feature_flags_outbound::FeatureFlagsClient,
    refresh: feature_flags_core::FlagRefresh,
) -> crate::composition::ContactsProducer {
    crate::composition::contacts_producer(
        client,
        macro_queues::ContactsQueue::new().to_string(),
        Some(flags),
        refresh,
    )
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
