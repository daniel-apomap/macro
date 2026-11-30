//! User-initiated deletion and durable cleanup of published private files.

use std::future::Future;

use anyhow::Context;
use entity_access::domain::models::{EntityAccessReceipt, OwnerAccessLevel};
use futures::future::BoxFuture;
use macro_event_broker::MacroEventBroker;
use macro_user_id::user_id::MacroUserIdStr;
use model_entity::EntityType;
use uuid::Uuid;

use super::{
    events::{DocumentMacroEvent, DocumentPurgedMetadata},
    models::DocumentError,
    private_file::{RemovePrivateObjectVersion, WrittenVersion},
};

/// User-facing private deletion. This is not an internal or account purge.
pub trait PrivateFileDeletion: Send + Sync {
    /// Remove the checked trashed file and return its former folder, if any.
    fn delete(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
    ) -> BoxFuture<'_, Result<Option<String>, DocumentError>>;
}

/// Atomic persistence boundary for private file deletion.
pub trait PrivateFileDeletionRepo: Send + Sync {
    /// Recheck persisted ownership and trash state, remove the document, and
    /// enqueue its recorded versions for cleanup in the same commit.
    fn delete_and_enqueue(
        &self,
        document_id: Uuid,
        owner: &MacroUserIdStr<'_>,
    ) -> impl Future<Output = Result<Option<String>, DocumentError>> + Send;
}

/// Deletes only records admitted by the private publication adapter.
pub struct PrivateFileDeletionService<R>(pub R);

impl<R: PrivateFileDeletionRepo> PrivateFileDeletion for PrivateFileDeletionService<R> {
    fn delete(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
    ) -> BoxFuture<'_, Result<Option<String>, DocumentError>> {
        Box::pin(async move {
            let owner = receipt
                .get_authenticated_user()
                .map_err(|_| DocumentError::Unauthorized)?;
            if receipt.entity().entity_type != EntityType::Document {
                return Err(DocumentError::Unauthorized);
            }
            let document_id = Uuid::parse_str(&receipt.entity().entity_id)
                .map_err(|_| DocumentError::BadRequest("invalid document ID".into()))?;
            self.0.delete_and_enqueue(document_id, owner).await
        })
    }
}

/// A leased private file cleanup. Object IDs come only from publication.
pub struct PrivateFileCleanupJob {
    /// The retired document.
    pub document_id: Uuid,
    /// The lease generation. A stale worker cannot acknowledge a new lease.
    pub attempt: i64,
    /// The original version and, for DOCX, its PDF rendition.
    pub versions: Vec<WrittenVersion>,
}

/// Only committed deletion work is visible to the worker.
pub trait PrivateFileCleanupQueue: Send + Sync {
    /// Lease one due job. An unacknowledged job will become due again.
    fn claim(&self) -> impl Future<Output = anyhow::Result<Option<PrivateFileCleanupJob>>> + Send;
    /// Acknowledge a specific attempt after all its effects complete.
    fn acknowledge(
        &self,
        job: &PrivateFileCleanupJob,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;
}

/// Deletes the versions and tells readers about the retired document.
pub struct PrivateFileCleanup<Q, O, B> {
    queue: Q,
    objects: O,
    broker: B,
}

impl<Q: PrivateFileCleanupQueue, O: RemovePrivateObjectVersion, B: MacroEventBroker>
    PrivateFileCleanup<Q, O, B>
{
    /// Compose the canonical outbox, exact-version S3 deleter, and event broker.
    pub fn new(queue: Q, objects: O, broker: B) -> Self {
        Self {
            queue,
            objects,
            broker,
        }
    }

    /// Try one due job. A failed or interrupted attempt leaves the lease to expire.
    pub async fn run_one(&self) -> anyhow::Result<bool> {
        let Some(job) = self.queue.claim().await? else {
            return Ok(false);
        };
        self.process(job).await?;
        Ok(true)
    }

    #[tracing::instrument(name = "private_file.cleanup", skip_all, fields(
        document_id = %job.document_id,
        attempt = job.attempt,
        versions = job.versions.len() as i64,
    ), err)]
    async fn process(&self, job: PrivateFileCleanupJob) -> anyhow::Result<()> {
        for version in &job.versions {
            // A retry is safe even if S3 removed this version on the previous
            // attempt and we stopped before sending the event or acknowledging.
            self.objects
                .remove_version(version)
                .await
                .context("remove published object version")?;
        }

        let document_id = job.document_id.to_string();
        let event =
            DocumentMacroEvent::purged(document_id.clone(), DocumentPurgedMetadata { document_id });
        self.broker.send_event(&event)?.await??;
        self.queue.acknowledge(&job).await
    }
}
