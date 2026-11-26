//! Shallow snapshots are optional editor seeds, not the durable sync log.
//! The internal publisher overwrites one expiring key. Only DSS may access
//! this cache; a browser reads through the existing View-protected route.

use std::time::Duration;

use anyhow::Context;
use redis::AsyncCommands;
use redis::aio::{ConnectionManager, ConnectionManagerConfig};

#[cfg(test)]
mod test;

const TTL_SECONDS: u64 = 300;
const MAX_SEED_BYTES: usize = 4 * 1024 * 1024;
const REQUEST_BUDGET: Duration = Duration::from_millis(150);

/// A dedicated, evictable Redis-compatible store shared by the DSS replicas.
pub struct SnapshotCache(ConnectionManager);

impl SnapshotCache {
    /// Validate the URI at startup without making DSS startup depend on a cache hit.
    pub fn new(uri: &str) -> anyhow::Result<Self> {
        let client =
            redis::Client::open(uri).map_err(|_| anyhow::anyhow!("invalid snapshot cache URI"))?;
        // redis-rs builds its TLS connector lazily. A binary with more than one
        // crypto backend cannot let rustls guess; preserve an existing choice.
        if rustls::crypto::CryptoProvider::get_default().is_none() {
            let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
        }
        let config = ConnectionManagerConfig::new()
            .set_connection_timeout(Some(REQUEST_BUDGET))
            .set_response_timeout(Some(REQUEST_BUDGET));
        Ok(Self(ConnectionManager::new_lazy_with_config(
            client, config,
        )?))
    }

    #[tracing::instrument(
        name = "document.seed.read",
        skip_all,
        fields(document_id, outcome),
        err
    )]
    /// Read an optional seed. An unreachable cache is a miss.
    pub async fn read(&self, document_id: &str) -> anyhow::Result<Option<Vec<u8>>> {
        let key = super::snapshot_key(document_id);
        let mut conn = self.0.clone();
        // Bound the whole operation, including waiting for a reconnect.
        let result =
            tokio::time::timeout(REQUEST_BUDGET, conn.get::<_, Option<Vec<u8>>>(&key)).await;
        let (bytes, outcome) = match result {
            Ok(Ok(Some(bytes))) => (Some(bytes), "hit"),
            Ok(Ok(None)) => (None, "miss"),
            Ok(Err(_)) | Err(_) => (None, "unavailable"),
        };
        tracing::Span::current().record("outcome", outcome);
        Ok(bytes)
    }

    #[tracing::instrument(name = "document.seed.publish", skip_all, fields(document_id, bytes = bytes.len() as i64), err)]
    /// Publish a bounded seed with a short expiry.
    pub async fn publish(&self, document_id: &str, bytes: &[u8]) -> anyhow::Result<()> {
        let key = super::snapshot_key(document_id);
        let mut conn = self.0.clone();
        tokio::time::timeout(REQUEST_BUDGET, async {
            if bytes.len() > MAX_SEED_BYTES {
                // Don't leave a previous (smaller) seed after skipping this one.
                conn.del::<_, ()>(&key).await
            } else {
                conn.set_ex::<_, _, ()>(&key, bytes, TTL_SECONDS).await
            }
        })
        .await
        .context("snapshot cache deadline exceeded")??;
        Ok(())
    }
}
