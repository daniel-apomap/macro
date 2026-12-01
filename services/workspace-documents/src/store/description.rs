//! A project's description: the Markdown collab surface that carries the
//! initiative's ID, stored apart from document rooms. DSS's initiative
//! domain creates and retires the surface; access always comes from the
//! initiative.
use entity_access::domain::models::{EditAccessLevel, EntityAccessReceipt, EntityType};
use forms::domain::collaboration::MAXIMUM_DOCUMENT_BYTES;
use loro::{EncodedBlobMode, ExportMode, LoroDoc};
use sqlx::{PgPool, types::Json};
use uuid::Uuid;

use super::kind::RoomKind;
use super::surface::{Authors, Error, attribute, check_size, import_updates, load};

pub(crate) const WAKE_CHANNEL: &str = "workspace_description_changed";

#[derive(Default)]
pub(crate) struct Replica {
    revision: Option<i64>,
    pub(crate) doc: LoroDoc,
}

/// Seed a pending description once. DSS seeds a description given at
/// creation before it inserts the initiative, so only the surface binding is
/// checked here; every later read and write needs initiative access.
#[tracing::instrument(skip_all, fields(initiative.id = %id), err)]
pub(crate) async fn initialize(pool: &PgPool, id: Uuid, bytes: &[u8]) -> Result<(), Error> {
    let mut tx = pool.begin().await?;
    let binding = sqlx::query!(
        r#"SELECT s.state,
                  EXISTS (SELECT 1 FROM workspace_sync.initiative_description_rooms
                          WHERE surface_id = $1) AS "initialized!"
           FROM public.collab_surfaces s
           WHERE s.id = $1 AND s.parent_entity_type = 'initiative' AND s.parent_entity_id = s.id
             AND s.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM public."Document" WHERE id = $1::uuid::text)
           FOR SHARE OF s"#,
        id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    if binding.initialized {
        return Err(Error::AlreadyInitialized);
    }
    if binding.state != "pending" {
        // A ready surface without a private room belongs to another sync
        // service. Never replace it with a new, empty description.
        return Err(Error::NotFound);
    }

    check_size(bytes, MAXIMUM_DOCUMENT_BYTES)?;
    let meta = LoroDoc::decode_import_blob_meta(bytes, true).map_err(|_| Error::Invalid)?;
    if !matches!(
        meta.mode,
        EncodedBlobMode::Snapshot | EncodedBlobMode::OutdatedSnapshot
    ) {
        return Err(Error::Invalid);
    }
    let seed = LoroDoc::from_snapshot(bytes).map_err(|_| Error::Invalid)?;
    if !RoomKind::Markdown.is_valid(&seed) {
        return Err(Error::Invalid);
    }
    let authors: Authors = seed
        .oplog_vv()
        .keys()
        .map(|peer| (peer.to_string(), String::from("system")))
        .collect();
    let count = sqlx::query!(
        r#"INSERT INTO workspace_sync.initiative_description_rooms
               (surface_id, snapshot, peer_authors)
           VALUES ($1, $2, $3) ON CONFLICT (surface_id) DO NOTHING"#,
        id,
        bytes,
        Json(authors) as _,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    if count == 0 {
        return Err(Error::AlreadyInitialized);
    }
    tx.commit().await?;
    Ok(())
}

async fn state(
    pool: &PgPool,
    id: Uuid,
    revision: Option<i64>,
    read_snapshot: bool,
) -> Result<(i64, Option<Vec<u8>>), Error> {
    let row = sqlx::query!(
        r#"SELECT r.revision,
                  CASE WHEN $3 AND r.revision IS DISTINCT FROM $2 THEN r.snapshot END AS "snapshot?"
           FROM workspace_sync.initiative_description_rooms r
           JOIN public.collab_surfaces s ON s.id = r.surface_id
           WHERE r.surface_id = $1 AND s.parent_entity_type = 'initiative'
             AND s.parent_entity_id = s.id AND s.state = 'ready' AND s.deleted_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM public."Document" WHERE id = $1::uuid::text)"#,
        id,
        revision,
        read_snapshot,
    )
    .fetch_optional(pool)
    .await?
    .ok_or(Error::NotFound)?;
    Ok((row.revision, row.snapshot))
}

/// Whether a ready description has a private room, without reading it.
pub(crate) async fn exists(pool: &PgPool, id: Uuid) -> Result<bool, Error> {
    match state(pool, id, None, false).await {
        Ok(_) => Ok(true),
        Err(Error::NotFound) => Ok(false),
        Err(error) => Err(error),
    }
}

impl Replica {
    /// Reload the snapshot only when the durable revision moved.
    pub(crate) async fn refresh(&mut self, pool: &PgPool, id: Uuid) -> Result<(), Error> {
        let (revision, snapshot) = state(pool, id, self.revision, true).await?;
        if let Some(bytes) = snapshot {
            self.doc = load(&bytes)?;
        }
        self.revision = Some(revision);
        Ok(())
    }
}

/// Commit editor deltas under the room's row lock. The caller has a current
/// Edit receipt on the initiative; a delta already stored is a no-op.
#[tracing::instrument(skip_all, fields(update_count = updates.len() as i64), err)]
pub(crate) async fn write_editor(
    pool: &PgPool,
    receipt: &EntityAccessReceipt<EditAccessLevel>,
    updates: &[&[u8]],
) -> Result<(), Error> {
    let initiative = receipt.entity();
    if initiative.entity_type != EntityType::Initiative {
        return Err(Error::Invalid);
    }
    let id: Uuid = initiative.entity_id.parse().map_err(|_| Error::Invalid)?;
    let author = receipt.acting_user_id().ok_or(Error::Invalid)?;

    let mut tx = pool.begin().await?;
    let row = sqlx::query!(
        r#"SELECT r.snapshot, r.peer_authors AS "peer_authors!: Json<Authors>"
           FROM workspace_sync.initiative_description_rooms r
           JOIN public.collab_surfaces s ON s.id = r.surface_id
           WHERE r.surface_id = $1 AND s.parent_entity_type = 'initiative'
             AND s.parent_entity_id = s.id AND s.state = 'ready' AND s.deleted_at IS NULL
           FOR UPDATE OF r FOR SHARE OF s"#,
        id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    let doc = load(&row.snapshot)?;
    let before = doc.oplog_vv();
    import_updates(&doc, updates)?;
    let after = doc.oplog_vv();
    if after == before {
        tx.commit().await?;
        return Ok(());
    }
    if !RoomKind::Markdown.is_valid(&doc) {
        return Err(Error::Invalid);
    }

    let mut authors = row.peer_authors.0;
    attribute(&mut authors, &before, &after, author.as_ref())?;
    // Keep the full history so offline editors can still merge; refuse a
    // description that outgrows the bound instead of compacting it.
    let snapshot = doc
        .export(ExportMode::Snapshot)
        .map_err(|_| Error::Snapshot)?;
    check_size(&snapshot, MAXIMUM_DOCUMENT_BYTES)?;
    sqlx::query!(
        r#"UPDATE workspace_sync.initiative_description_rooms
           SET snapshot = $2, peer_authors = $3, revision = revision + 1
           WHERE surface_id = $1"#,
        id,
        &snapshot,
        Json(authors) as _,
    )
    .execute(&mut *tx)
    .await?;
    sqlx::query!("SELECT pg_notify($1,$2)", WAKE_CHANNEL, &id.to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(())
}
