//! Room operations for DSS. None of these operations creates a Document row.
use documents_core::content::{DocumentContent, DocumentContentLocation, DocumentContentState};
use loro::{ExportMode, Frontiers, ID, LoroDoc, ToJson};
use shared_types::sync_service::{DocumentMetadata, PeerWithUserId, SyncServiceVersionID};
use sqlx::{PgPool, Postgres, Transaction};

use super::{MAX_SNAPSHOT, Replica, RoomKind, catch_up, insert_seed, notify};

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
    #[error("invalid Loro snapshot for document type")]
    InvalidSnapshot,
    #[error("document was not staged for this native room operation")]
    InvalidTarget,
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

async fn load(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> Result<(LoroDoc, RoomKind), RoomError> {
    let mut replica = Replica::new();
    let head = catch_up(tx, id, &mut replica).await.map_err(|error| {
        if matches!(
            error.downcast_ref::<sqlx::Error>(),
            Some(sqlx::Error::RowNotFound)
        ) {
            RoomError::NotFound
        } else {
            RoomError::Storage(error)
        }
    })?;
    Ok((replica.doc, head.kind))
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
    source: Option<(&str, RoomKind)>,
) -> Result<(), RoomError> {
    // DSS commits the destination metadata first. Lock it against trash and
    // check the stored type; the request cannot select a different editor.
    let target = sqlx::query!(
        r#"SELECT "fileType" AS file_type, "contentState" AS content_state,
                  "contentLocation" AS content_location, "branchedFromId" AS branched_from
           FROM "Document" WHERE id = $1 AND "deletedAt" IS NULL FOR SHARE"#,
        id,
    )
    .fetch_one(&mut **tx)
    .await?;
    let kind = RoomKind::from_file_type(target.file_type.as_deref()).ok_or(RoomError::NotFound)?;
    if let Some((_, source_kind)) = source
        && source_kind != kind
    {
        return Err(RoomError::InvalidTarget);
    }
    if kind != RoomKind::Markdown {
        let content = DocumentContent::from_db_columns(
            &target.content_state,
            target.content_location.as_deref(),
            None, // Only pending content can seed a room; failure details are not needed.
        )
        .ok_or(RoomError::InvalidTarget)?;
        let staged = match source {
            None => content == DocumentContent::pending_at(DocumentContentLocation::SyncService),
            Some((source_id, _)) => {
                content.state == DocumentContentState::Pending
                    && content.location.is_none()
                    && target.branched_from.as_deref() == Some(source_id)
            }
        };
        if !staged {
            // A finalized seed still answers the existing initialize retry
            // contract; never repair a ready/legacy row without a stored room.
            if room_exists_in_transaction(tx, id).await? {
                return Err(RoomError::Conflict);
            }
            return Err(RoomError::InvalidTarget);
        }
        if source.is_none() && kind.creation_seed() != Some(bytes) {
            return Err(RoomError::InvalidSnapshot);
        }
    }
    if !kind.is_valid(seed) {
        return Err(RoomError::InvalidSnapshot);
    }

    match insert_seed(tx, id, bytes, seed, source.map(|(id, _)| id)).await {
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
    let (doc, _) = load(&mut tx, id).await?;
    tx.commit().await?;
    Ok(doc.get_deep_value().to_json())
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn metadata(pool: &PgPool, id: &str) -> Result<DocumentMetadata, RoomError> {
    let mut tx = pool.begin().await?;
    let (doc, _) = load(&mut tx, id).await?;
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
    let (doc, kind) = load(&mut tx, id).await?;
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
    save_seed(&mut tx, target, &bytes, &seed, Some((id, kind))).await?;
    tx.commit().await?;
    Ok(())
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn delete(pool: &PgPool, id: &str) -> Result<(), RoomError> {
    let mut tx = pool.begin().await?;
    // DSS purges Document before calling sync. The FK erases the room in
    // that transaction. Never erase a room behind still-restorable metadata.
    if room_exists_in_transaction(&mut tx, id).await? {
        return Err(RoomError::NotPurged);
    }
    notify(&mut tx, id).await?;
    tx.commit().await?;
    Ok(())
}

async fn room_exists_in_transaction(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
) -> sqlx::Result<bool> {
    sqlx::query_scalar!(
        r#"SELECT EXISTS(SELECT 1 FROM workspace_sync.rooms WHERE document_id=$1) AS "exists!""#,
        id,
    )
    .fetch_one(&mut **tx)
    .await
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn wakeup(pool: &PgPool, id: &str) -> Result<(), RoomError> {
    let mut tx = pool.begin().await?;
    notify(&mut tx, id).await?;
    tx.commit().await?;
    Ok(())
}
