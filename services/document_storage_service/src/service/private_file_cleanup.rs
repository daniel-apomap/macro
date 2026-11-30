use std::time::Duration;

use documents_hex::domain::{
    private_file::RemovePrivateObjectVersion,
    private_file_deletion::{PrivateFileCleanup, PrivateFileCleanupQueue},
};
use macro_event_broker::MacroEventBroker;
use tokio_util::sync::CancellationToken;

/// Run one bounded attempt at a time. Shutdown can interrupt the attempt:
/// the lease expires and another worker replays the exact version deletions.
pub(crate) async fn run<
    Q: PrivateFileCleanupQueue,
    O: RemovePrivateObjectVersion,
    B: MacroEventBroker,
>(
    cleanup: PrivateFileCleanup<Q, O, B>,
    cancellation: CancellationToken,
) {
    loop {
        let result = tokio::select! {
            biased;
            _ = cancellation.cancelled() => return,
            result = tokio::time::timeout(Duration::from_secs(45), cleanup.run_one()) => result,
        };
        match result {
            Ok(Ok(true)) => continue,
            Ok(Ok(false)) => {}
            Ok(Err(error)) => tracing::warn!(?error, "private file cleanup will retry"),
            Err(_) => tracing::warn!("private file cleanup attempt timed out"),
        }
        tokio::select! {
            _ = cancellation.cancelled() => return,
            _ = tokio::time::sleep(Duration::from_secs(2)) => {}
        }
    }
}
