use std::time::Duration;

use documents_core::{
    private_search_text::{PrivateSearchTextQueue, PrivateSearchTextWorker, ReadPrivateSearchPdf},
    text::private::PdfTextExtractor,
};
use tokio::time::{sleep, timeout};
use tokio_util::sync::CancellationToken;

/// Run one attempt at a time. An interrupted attempt becomes due after its lease.
pub(crate) async fn run<Q: PrivateSearchTextQueue, O: ReadPrivateSearchPdf, E: PdfTextExtractor>(
    worker: PrivateSearchTextWorker<Q, O, E>,
    cancellation: CancellationToken,
) {
    loop {
        // The sandbox also serves interactive Office conversion. Leave a gap
        // even after a slow extraction instead of catching up missed ticks.
        tokio::select! {
            biased;
            _ = cancellation.cancelled() => return,
            _ = sleep(Duration::from_secs(2)) => {}
        }
        tokio::select! {
            biased;
            _ = cancellation.cancelled() => return,
            result = timeout(Duration::from_secs(45), worker.run_one()) => match result {
                Ok(Ok(())) => {}
                Ok(Err(_)) => tracing::warn!("private Drive search queue unavailable"),
                Err(_) => tracing::warn!("private Drive search attempt timed out"),
            },
        }
    }
}
