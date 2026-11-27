//! Room operations for DSS. None of these operations creates a Document row.
use loro::{ExportMode, Frontiers, ID, LoroDoc, ToJson};
use model::sync_service::{DocumentMetadata, PeerWithUserId, SyncServiceVersionID};
use sqlx::{PgPool, Postgres, Transaction};

use super::{MAX_SNAPSHOT, Replica, catch_up, insert_seed, notify};

#[derive(Debug, thiserror::Error)]
pub(crate) enum RoomError {
    #[error("document room not found")]
    NotFound,
    #[error("snapshot already exists")]
    Conflict,
    #[error("purge the document metadata before deleting its room")]
    NotPurged,
    #[error("document room ID was retired")]
    Retired,
    #[error("invalid Loro snapshot")]
    InvalidSnapshot,
    #[error("invalid document version")]
    InvalidVersion,
    #[error("document room exceeds the size limit")]
    TooLarge,
    #[error(transparent)]
    Storage(#[from] anyhow::Error),
}

impl From<sqlx::Error> for RoomError {
    fn from(error: sqlx::Error) -> Self {
        if matches!(error, sqlx::Error::RowNotFound) {
            return Self::NotFound;
        }
        Self::Storage(error.into())
    }
}

async fn load(tx: &mut Transaction<'_, Postgres>, id: &str) -> Result<LoroDoc, RoomError> {
    let mut replica = Replica::new();
    catch_up(tx, id, &mut replica).await.map_err(|error| {
        if matches!(
            error.downcast_ref::<sqlx::Error>(),
            Some(sqlx::Error::RowNotFound)
        ) {
            RoomError::NotFound
        } else {
            RoomError::Storage(error)
        }
    })?;
    Ok(replica.doc)
}

fn decode_seed(bytes: &[u8]) -> Result<LoroDoc, RoomError> {
    if bytes.len() > MAX_SNAPSHOT {
        return Err(RoomError::TooLarge);
    }
    LoroDoc::from_snapshot(bytes).map_err(|_| RoomError::InvalidSnapshot)
}

async fn save_seed(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    bytes: &[u8],
    seed: &LoroDoc,
    source_id: Option<&str>,
) -> Result<(), RoomError> {
    // DSS must have committed the destination metadata. The lock orders
    // this write with trash, and the room primary key is the retry fence.
    sqlx::query_scalar!(
        r#"SELECT id FROM "Document"
           WHERE id = $1 AND "fileType" = 'md' AND "deletedAt" IS NULL FOR SHARE"#,
        id,
    )
    .fetch_one(&mut **tx)
    .await?;

    match insert_seed(tx, id, bytes, seed, source_id).await {
        Ok(true) => Ok(()),
        Ok(false) => Err(RoomError::Conflict),
        Err(error)
            if error
                .downcast_ref::<sqlx::Error>()
                .and_then(sqlx::Error::as_database_error)
                .and_then(|error| error.constraint())
                == Some("retired_rooms_pkey") =>
        {
            Err(RoomError::Retired)
        }
        Err(error) => Err(RoomError::Storage(error)),
    }
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn initialize(pool: &PgPool, id: &str, bytes: &[u8]) -> Result<(), RoomError> {
    let seed = decode_seed(bytes)?;
    let mut tx = pool.begin().await?;
    save_seed(&mut tx, id, bytes, &seed, None).await?;
    tx.commit().await?;
    Ok(())
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn raw(pool: &PgPool, id: &str) -> Result<String, RoomError> {
    let mut tx = pool.begin().await?;
    let doc = load(&mut tx, id).await?;
    tx.commit().await?;
    Ok(doc.get_deep_value().to_json())
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn metadata(pool: &PgPool, id: &str) -> Result<DocumentMetadata, RoomError> {
    let mut tx = pool.begin().await?;
    let doc = load(&mut tx, id).await?;
    // Read the peer mappings at the same revision as the snapshot.
    let peers = sqlx::query_as!(
        PeerWithUserId,
        r#"SELECT peer AS peer_id,author AS user_id
            FROM workspace_sync.peers WHERE document_id=$1 ORDER BY peer LIMIT 4097"#,
        id
    )
    .fetch_all(&mut *tx)
    .await?;
    tx.commit().await?;
    if peers.len() > 4096 {
        return Err(RoomError::TooLarge);
    }

    Ok(DocumentMetadata {
        id: id.to_owned(),
        peers,
        version_id: doc
            .state_frontiers()
            .iter()
            .map(|op| op.to_string())
            .collect::<Vec<_>>()
            .join("|"),
    })
}

#[tracing::instrument(skip_all, fields(document.id = %id, target.id = %target), err)]
pub(crate) async fn copy(
    pool: &PgPool,
    id: &str,
    target: &str,
    version: Option<SyncServiceVersionID>,
) -> Result<(), RoomError> {
    let mut tx = pool.begin().await?;
    let doc = load(&mut tx, id).await?;
    let bytes = if let Some(version) = version {
        let peer = version
            .peer
            .parse()
            .map_err(|_| RoomError::InvalidVersion)?;
        let op = ID::new(peer, version.counter);
        if op.counter < 0 || !doc.oplog_vv().includes_id(op) {
            return Err(RoomError::InvalidVersion);
        }
        // Fork first so the state-only copy cannot contain newer operations.
        doc.fork_at(&Frontiers::from(op))
            .map_err(|_| RoomError::InvalidVersion)?
            .export(ExportMode::StateOnly(None))
    } else {
        doc.export(ExportMode::Snapshot)
    }
    .map_err(anyhow::Error::from)?;
    let seed = decode_seed(&bytes)?;
    save_seed(&mut tx, target, &bytes, &seed, Some(id)).await?;
    tx.commit().await?;
    Ok(())
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn delete(pool: &PgPool, id: &str) -> Result<(), RoomError> {
    let mut tx = pool.begin().await?;
    // DSS purges Document before calling sync. The FK erases the room in
    // that transaction. Never erase a room behind still-restorable metadata.
    let exists = sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM workspace_sync.rooms WHERE document_id=$1) AS "exists!""#,
        id,
    )
    .fetch_one(&mut *tx)
    .await?;
    if exists {
        return Err(RoomError::NotPurged);
    }
    notify(&mut tx, id).await?;
    tx.commit().await?;
    Ok(())
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn wakeup(pool: &PgPool, id: &str) -> Result<(), RoomError> {
    let mut tx = pool.begin().await?;
    notify(&mut tx, id).await?;
    tx.commit().await?;
    Ok(())
}
