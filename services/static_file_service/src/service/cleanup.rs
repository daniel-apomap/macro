//! Only a committed claim authorizes removal. It fences upload completion
//! even if the worker dies or a timed-out object delete finishes later.

use anyhow::Result;
use std::time::Duration;
use tokio::time::{MissedTickBehavior, interval, timeout};
use uuid::Uuid;

const SWEEP_INTERVAL: Duration = Duration::from_secs(5 * 60);
const DELETE_TIMEOUT: Duration = Duration::from_secs(5);

pub(crate) trait UploadReservations {
    /// Return one bounded page of newly claimed or retryable reservations.
    fn claim_abandoned(&self) -> impl Future<Output = Result<Vec<Uuid>>> + Send;
    fn finish_cleanup(&self, deleted: &[Uuid]) -> impl Future<Output = Result<()>> + Send;
}

pub(crate) trait UploadObjects {
    /// Deleting an already absent original also succeeds.
    fn delete_original(&self, id: Uuid) -> impl Future<Output = Result<()>> + Send;
}

pub(crate) async fn run(reservations: &impl UploadReservations, objects: &impl UploadObjects) {
    let mut ticks = interval(SWEEP_INTERVAL);
    ticks.set_missed_tick_behavior(MissedTickBehavior::Skip);
    loop {
        ticks.tick().await;
        let _ = sweep(reservations, objects).await;
    }
}

pub(crate) async fn sweep(
    reservations: &impl UploadReservations,
    objects: &impl UploadObjects,
) -> Result<()> {
    let mut deleted = Vec::new();
    let claimed = reservations
        .claim_abandoned()
        .await
        .inspect_err(|_| tracing::error!("abandoned upload claim failed"))?;
    for id in claimed {
        if delete_one(objects, id).await {
            deleted.push(id);
        }
    }
    if !deleted.is_empty() {
        reservations
            .finish_cleanup(&deleted)
            .await
            .inspect_err(|_| tracing::error!("abandoned upload metadata removal failed"))?;
    }
    Ok(())
}

#[tracing::instrument(skip_all, fields(file_id = %id))]
async fn delete_one(objects: &impl UploadObjects, id: Uuid) -> bool {
    match timeout(DELETE_TIMEOUT, objects.delete_original(id)).await {
        Ok(Ok(())) => true,
        result => {
            tracing::warn!(
                timed_out = result.is_err(),
                "abandoned upload deletion will retry"
            );
            false
        }
    }
}
