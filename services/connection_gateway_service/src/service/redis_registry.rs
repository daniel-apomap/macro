//! Redis implementation of the WebSocket connection registry.
//!
//! A leased hash per connection owns the entries. Each entity's sorted set
//! indexes its connection IDs by lease deadline. An index alone never
//! makes a connection routable: readers must find the entry in its hash.

use std::sync::LazyLock;

use anyhow::{Context, Result, ensure};
use async_trait::async_trait;
use entity_kind::{Entity, EntityType};
use redis::{AsyncCommands, Script, aio::ConnectionManager};

use crate::{
    constants::GRANT_REVALIDATION_INTERVAL,
    model::{
        connection::StoredConnectionEntity,
        tracking::{EntityConnection, UserEntityConnection},
    },
};

use super::connection::ConnectionRepo;

#[cfg(test)]
mod test;

const PREFIX: &str = "connection_gateway:registry:v1";
// Allow two missed renewal intervals without expiring an idle socket.
const LEASE_MS: u64 = GRANT_REVALIDATION_INTERVAL.as_secs() * 3 * 1_000;
static WRITE_LEASE: LazyLock<Script> =
    LazyLock::new(|| Script::new(include_str!("redis_registry/write_lease.lua")));
static PING: LazyLock<Script> =
    LazyLock::new(|| Script::new(include_str!("redis_registry/ping.lua")));

fn connection_key(connection_id: &str) -> String {
    format!("{PREFIX}:connection:{connection_id}")
}

fn entity_key(entity_type: EntityType, id: &str) -> String {
    format!("{PREFIX}:entity:{entity_type}:{id}")
}

fn decode_entry(bytes: &[u8]) -> Option<StoredConnectionEntity> {
    match serde_json::from_slice(bytes) {
        Ok(entry) => Some(entry),
        Err(error) => {
            tracing::warn!(
                line = error.line(),
                column = error.column(),
                "unreadable Redis connection entry"
            );
            None
        }
    }
}

/// Shares the gateway's Redis connection with the message relay.
pub struct RedisConnectionRepo {
    redis: ConnectionManager,
}

impl RedisConnectionRepo {
    /// Creates a registry on the gateway's existing Redis service.
    pub fn new(redis: ConnectionManager) -> Self {
        Self { redis }
    }

    async fn write_entry(&self, entry: &StoredConnectionEntity, operation: &str) -> Result<()> {
        let written: bool = WRITE_LEASE
            .key(connection_key(&entry.connection_id))
            .key(entity_key(entry.entity_type, &entry.entity_id))
            .arg(&entry.connection_id)
            .arg(LEASE_MS)
            .arg(operation)
            .arg(serde_json::to_vec(entry)?)
            .invoke_async(&mut self.redis.clone())
            .await?;
        ensure!(written, "connection is no longer registered");
        Ok(())
    }

    async fn update_ping(
        &self,
        connection_id: &str,
        entity: &str,
        timestamp: u64,
    ) -> Result<Option<StoredConnectionEntity>> {
        let bytes: Option<Vec<u8>> = PING
            .key(connection_key(connection_id))
            .arg(entity)
            .arg(timestamp)
            .invoke_async(&mut self.redis.clone())
            .await?;
        Ok(bytes.as_deref().and_then(decode_entry))
    }
}

#[async_trait]
impl ConnectionRepo for RedisConnectionRepo {
    #[tracing::instrument(name = "connection_gateway.redis_register", skip_all, fields(connection_id = %connection.extra.connection_id), err)]
    async fn register_connection(&self, connection: UserEntityConnection<'_>) -> Result<()> {
        self.write_entry(&connection.into(), "register").await
    }

    #[tracing::instrument(
        name = "connection_gateway.redis_renew",
        skip_all,
        fields(connection_id),
        err
    )]
    async fn renew_connection_lease(&self, connection_id: &str) -> Result<()> {
        let key = connection_key(connection_id);
        let mut redis = self.redis.clone();
        // The socket's receiver serializes tracking and renewal. A concurrent
        // removal can still happen, so the script checks each field again.
        let keys: Vec<String> = redis.hkeys(&key).await?;
        let renewed: bool = WRITE_LEASE
            .key(key)
            .key(keys.as_slice())
            .arg(connection_id)
            .arg(LEASE_MS)
            .arg("renew")
            .invoke_async(&mut redis)
            .await?;
        ensure!(renewed, "connection registry lease expired");
        Ok(())
    }

    #[tracing::instrument(
        name = "connection_gateway.redis_refresh_expiry",
        skip_all,
        fields(connection_id),
        err
    )]
    async fn refresh_connection_expiry(&self, connection_id: &str) -> Result<()> {
        let key = connection_key(connection_id);
        let mut redis = self.redis.clone();
        let keys: Vec<String> = redis.hkeys(&key).await?;
        // A lease that already expired is not renewed: the script never
        // re-creates entries removed since they were read.
        let _renewed: bool = WRITE_LEASE
            .key(key)
            .key(keys.as_slice())
            .arg(connection_id)
            .arg(LEASE_MS)
            .arg("renew")
            .invoke_async(&mut redis)
            .await?;
        Ok(())
    }

    #[tracing::instrument(name = "connection_gateway.redis_track", skip_all, fields(connection_id = %connection.extra.connection_id), err)]
    async fn insert_connection_entry(
        &self,
        connection: UserEntityConnection<'_>,
    ) -> Result<StoredConnectionEntity> {
        let entry = connection.into();
        self.write_entry(&entry, "track").await?;
        Ok(entry)
    }

    #[tracing::instrument(
        name = "connection_gateway.redis_lookup",
        skip_all,
        fields(
            entity_type = %entity.entity_type,
            entity_id = ?(entity.entity_type != EntityType::User).then_some(entity.entity_id.as_ref())
        ),
        err
    )]
    async fn get_entries_by_entity(
        &self,
        entity: &Entity<'_>,
    ) -> Result<Vec<StoredConnectionEntity>> {
        let key = entity_key(entity.entity_type, &entity.entity_id);
        let mut redis = self.redis.clone();
        let ids: Vec<String> = redis.zrange(&key, 0, -1).await?;
        if ids.is_empty() {
            return Ok(Vec::new());
        }

        let mut pipeline = redis::pipe();
        for id in ids {
            pipeline.cmd("HGET").arg(connection_key(&id)).arg(&key);
        }
        let entries: Vec<redis::RedisResult<Option<Vec<u8>>>> =
            pipeline.ignore_errors().query_async(&mut redis).await?;
        let mut stored = Vec::new();
        for entry in entries {
            match entry {
                Ok(Some(bytes)) => stored.extend(decode_entry(&bytes)),
                Ok(None) => {}
                Err(error) if error.code() == Some("WRONGTYPE") => {
                    tracing::warn!("unreadable Redis connection row");
                }
                Err(error) => return Err(error.into()),
            }
        }
        Ok(stored)
    }

    async fn get_entries_by_connection_id(
        &self,
        connection_id: &str,
    ) -> Result<Vec<StoredConnectionEntity>> {
        let entries: Vec<Vec<u8>> = self
            .redis
            .clone()
            .hvals(connection_key(connection_id))
            .await?;
        Ok(entries
            .iter()
            .filter_map(|bytes| decode_entry(bytes))
            .collect())
    }

    async fn get_connection(&self, connection_id: &str) -> Result<StoredConnectionEntity> {
        self.get_entries_by_connection_id(connection_id)
            .await?
            .into_iter()
            .find(|entry| entry.entity_type == EntityType::User)
            .context("user connection not found")
    }

    async fn get_entry_for_connection_entity(
        &self,
        entity: EntityConnection<'_>,
    ) -> Result<Option<StoredConnectionEntity>> {
        let bytes: Option<Vec<u8>> = self
            .redis
            .clone()
            .hget(
                connection_key(&entity.connection_id),
                entity_key(entity.extra.entity_type, &entity.extra.entity_id),
            )
            .await?;
        Ok(bytes.as_deref().and_then(decode_entry))
    }

    #[tracing::instrument(
        name = "connection_gateway.redis_disconnect",
        skip_all,
        fields(connection_id),
        err
    )]
    async fn remove_all_entries_for_by_connection_id(&self, connection_id: &str) -> Result<()> {
        let key = connection_key(connection_id);
        let mut redis = self.redis.clone();
        // Invalidate every entry before dropping its index. If index cleanup
        // fails or is cancelled, readers cannot see a row and Redis expires
        // the dangling index members without another disconnect.
        let (keys,): (Vec<String>,) = redis::pipe()
            .atomic()
            .cmd("HKEYS")
            .arg(&key)
            .cmd("DEL")
            .arg(&key)
            .ignore()
            .query_async(&mut redis)
            .await?;
        if keys.is_empty() {
            return Ok(());
        }
        let mut pipeline = redis::pipe();
        for key in keys {
            pipeline.cmd("ZREM").arg(key).arg(connection_id).ignore();
        }
        pipeline.exec_async(&mut redis).await?;
        Ok(())
    }

    #[tracing::instrument(name = "connection_gateway.redis_untrack", skip_all, fields(connection_id = %entity.connection_id), err)]
    async fn remove_entity(&self, entity: &EntityConnection<'_>) -> Result<()> {
        let key = entity_key(entity.extra.entity_type, &entity.extra.entity_id);
        redis::pipe()
            .atomic()
            .cmd("HDEL")
            .arg(connection_key(&entity.connection_id))
            .arg(&key)
            .ignore()
            .cmd("ZREM")
            .arg(&key)
            .arg(entity.connection_id.as_ref())
            .ignore()
            .exec_async(&mut self.redis.clone())
            .await?;
        Ok(())
    }

    #[tracing::instrument(name = "connection_gateway.redis_entity_ping", skip_all, fields(connection_id = %entity.connection_id), err)]
    async fn update_last_entity_ping(
        &self,
        entity: &EntityConnection<'_>,
        timestamp: u64,
    ) -> Result<Option<StoredConnectionEntity>> {
        self.update_ping(
            &entity.connection_id,
            &entity_key(entity.extra.entity_type, &entity.extra.entity_id),
            timestamp,
        )
        .await
    }

    #[tracing::instrument(
        name = "connection_gateway.redis_user_ping",
        skip_all,
        fields(connection_id),
        err
    )]
    async fn update_user_connection_last_ping(
        &self,
        connection_id: &str,
        user: &str,
        timestamp: u64,
    ) -> Result<()> {
        self.update_ping(
            connection_id,
            &entity_key(EntityType::User, user),
            timestamp,
        )
        .await?
        .context("user connection no longer exists")?;
        Ok(())
    }
}
