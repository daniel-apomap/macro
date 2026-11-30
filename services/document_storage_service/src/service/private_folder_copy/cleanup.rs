//! Reclaim only object versions owned by an abandoned private copy intent.

use std::{future::Future, time::Duration};

use documents_hex::domain::private_file::{WrittenVersion, copy::PrivateCopyObjects};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

pub(crate) struct StagedObject {
    pub(crate) copy_id: Uuid,
    pub(crate) object_key: String,
    pub(crate) version_id: Option<String>,
    pub(crate) attempt: i64,
}

pub(crate) trait CopyCleanupQueue: Send + Sync {
    fn claim(&self) -> impl Future<Output = anyhow::Result<Option<StagedObject>>> + Send;

    fn remember(
        &self,
        job: &StagedObject,
        version: &WrittenVersion,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;

    fn acknowledge(&self, job: &StagedObject) -> impl Future<Output = anyhow::Result<()>> + Send;
}

pub(crate) async fn run(
    queue: impl CopyCleanupQueue,
    objects: impl PrivateCopyObjects,
    cancellation: CancellationToken,
) {
    loop {
        let result = tokio::select! {
            biased;
            _ = cancellation.cancelled() => return,
            result = tokio::time::timeout(Duration::from_secs(25), run_one(&queue, &objects)) => result,
        };
        match result {
            Ok(Ok(true)) => continue,
            Ok(Ok(false)) => {}
            Ok(Err(error)) => tracing::warn!(?error, "private Drive copy cleanup will retry"),
            Err(_) => tracing::warn!("private Drive copy cleanup attempt timed out"),
        }
        tokio::select! {
            _ = cancellation.cancelled() => return,
            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
        }
    }
}

pub(super) async fn run_one(
    queue: &impl CopyCleanupQueue,
    objects: &impl PrivateCopyObjects,
) -> anyhow::Result<bool> {
    let Some(job) = queue.claim().await? else {
        return Ok(false);
    };
    reclaim(queue, objects, job).await?;
    Ok(true)
}

#[tracing::instrument(name = "private_drive_copy.cleanup", skip_all, fields(copy_id = %job.copy_id, attempt = job.attempt), err)]
async fn reclaim(
    queue: &impl CopyCleanupQueue,
    objects: &impl PrivateCopyObjects,
    job: StagedObject,
) -> anyhow::Result<()> {
    let version = if let Some(version_id) = &job.version_id {
        WrittenVersion {
            key: job.object_key.clone(),
            version_id: version_id.clone(),
        }
    } else {
        let Some(recovered) = objects
            .find_copy_version(job.copy_id, &job.object_key)
            .await?
        else {
            // HEAD can race a PUT whose response was lost. Keep the intent;
            // do not acknowledge absence or guess from a different version.
            return Ok(());
        };
        queue.remember(&job, &recovered).await?;
        recovered
    };
    objects.remove_version(&version).await?;
    queue.acknowledge(&job).await
}
