//! The durable draft of a form-owned collab surface, separate from document rooms.
use entity_access::domain::models::{EditAccessLevel, EntityAccessReceipt, EntityType};
use forms::domain::collaboration::{MAXIMUM_DOCUMENT_BYTES, read_layout};
use loro::{EncodedBlobMode, ExportMode, LoroDoc, VersionVector};
use sqlx::{PgPool, Postgres, Transaction, types::Json};
use uuid::Uuid;

use super::surface::{
    Authors, attribute, check_size, decode_revision, encoded_revision, import_updates, load,
};
pub(crate) use super::surface::{Commit, Error};

pub(crate) const WAKE_CHANNEL: &str = "workspace_form_changed";

#[derive(Default)]
pub(crate) struct Replica {
    revision: Option<i64>,
    pub(crate) doc: LoroDoc,
}

pub(crate) struct Snapshot {
    pub(crate) snapshot: Vec<u8>,
    pub(crate) revision: Vec<u8>,
}

/// Authorize only the owning form's own surface. Keep pending and ready
/// bindings locked through initialization, so trashed forms cannot be seeded.
#[tracing::instrument(skip_all, fields(form.id = %id), err)]
pub(crate) async fn initialize(pool: &PgPool, id: Uuid, bytes: &[u8]) -> Result<(), Error> {
    let mut tx = pool.begin().await?;
    let binding = sqlx::query!(
        r#"SELECT s.state, f.layout_draft_enabled,
                  EXISTS (SELECT 1 FROM workspace_sync.form_rooms WHERE surface_id = $1)
                      AS "initialized!"
           FROM public.collab_surfaces s JOIN public.forms f ON f.id = s.id
           WHERE s.id = $1 AND s.parent_entity_type = 'form' AND s.parent_entity_id = s.id
             AND s.deleted_at IS NULL AND f.trashed_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM public."Document" WHERE id = $1::uuid::text)
           FOR SHARE OF s, f"#,
        id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    if binding.initialized {
        return Err(Error::AlreadyInitialized);
    }
    if binding.state != "pending" || binding.layout_draft_enabled {
        // Never reinterpret ready metadata for a previously hosted draft as
        // permission to create a new, empty private snapshot.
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
    // Validate the seed with the real form codec. Subsequent drafts can be
    // temporarily invalid, and only the forms service publishes a layout.
    let seed = read_layout(bytes).map_err(|_| Error::Invalid)?;
    let vector = decode_revision(&seed.revision)?;
    let mut authors = Authors::new();
    for peer in vector.keys() {
        authors.insert(peer.to_string(), String::from("system"));
    }
    let count = sqlx::query!(
        r#"INSERT INTO workspace_sync.form_rooms (surface_id, snapshot, peer_authors)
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
           FROM workspace_sync.form_rooms r
           JOIN public.collab_surfaces s ON s.id = r.surface_id
           JOIN public.forms f ON f.id = r.surface_id
           WHERE r.surface_id = $1 AND s.parent_entity_type = 'form' AND s.parent_entity_id = s.id
             AND s.state = 'ready' AND s.deleted_at IS NULL AND f.trashed_at IS NULL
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

/// Read liveness without retrieving the stored draft. The caller still needs
/// to bind the human cookie, scoped token and Edit receipt before upgrading.
pub(crate) async fn exists(pool: &PgPool, id: Uuid) -> Result<bool, Error> {
    match state(pool, id, None, false).await {
        Ok(_) => Ok(true),
        Err(Error::NotFound) => Ok(false),
        Err(error) => Err(error),
    }
}

impl Replica {
    pub(crate) async fn refresh(
        &mut self,
        pool: &PgPool,
        receipt: &EntityAccessReceipt<EditAccessLevel>,
    ) -> Result<(), Error> {
        let (revision, snapshot) = state(pool, form_id(receipt)?, self.revision, true).await?;
        if let Some(bytes) = snapshot {
            self.doc = load(&bytes)?;
        }
        self.revision = Some(revision);
        Ok(())
    }
}

#[tracing::instrument(skip_all, fields(form.id = %id), err)]
pub(crate) async fn snapshot(pool: &PgPool, id: Uuid, shallow: bool) -> Result<Snapshot, Error> {
    let (_, bytes) = state(pool, id, None, true).await?;
    let bytes = bytes.ok_or(Error::Snapshot)?;
    let doc = load(&bytes)?;
    let snapshot = if shallow {
        doc.export(ExportMode::shallow_snapshot(&doc.state_frontiers()))
            .map_err(|_| Error::Snapshot)?
    } else {
        bytes
    };
    let revision = encoded_revision(&doc)?;
    check_size(&snapshot, MAXIMUM_DOCUMENT_BYTES)?;
    Ok(Snapshot { snapshot, revision })
}

pub(crate) async fn write_editor(
    pool: &PgPool,
    receipt: &EntityAccessReceipt<EditAccessLevel>,
    updates: &[&[u8]],
) -> Result<(), Error> {
    let author = receipt.acting_user_id().ok_or(Error::Invalid)?;
    commit(pool, form_id(receipt)?, author.as_ref(), None, updates).await?;
    Ok(())
}

pub(crate) async fn write_service(
    pool: &PgPool,
    id: Uuid,
    expected_revision: &[u8],
    update: &[u8],
) -> Result<Commit, Error> {
    let expected = decode_revision(expected_revision)?;
    commit(pool, id, "system", Some(expected), &[update]).await
}

fn form_id(receipt: &EntityAccessReceipt<EditAccessLevel>) -> Result<Uuid, Error> {
    let form = receipt.entity();
    if form.entity_type != EntityType::Form {
        return Err(Error::Invalid);
    }
    form.entity_id.parse().map_err(|_| Error::Invalid)
}

/// Serialize HTTP CAS and socket updates on the same Postgres row. All Loro
/// imports below are into disposable state; only a committed row can be read.
#[tracing::instrument(skip_all, fields(form.id = %id, update_count = updates.len() as i64), err)]
async fn commit(
    pool: &PgPool,
    id: Uuid,
    author: &str,
    expected: Option<VersionVector>,
    updates: &[&[u8]],
) -> Result<Commit, Error> {
    let mut tx = pool.begin().await?;
    let row = sqlx::query!(
        r#"SELECT r.snapshot, r.peer_authors AS "peer_authors!: Json<Authors>"
           FROM workspace_sync.form_rooms r
           JOIN public.collab_surfaces s ON s.id = r.surface_id
           JOIN public.forms f ON f.id = r.surface_id
           WHERE r.surface_id = $1 AND s.parent_entity_type = 'form' AND s.parent_entity_id = s.id
             AND s.state = 'ready' AND s.deleted_at IS NULL AND f.trashed_at IS NULL
             AND NOT EXISTS (SELECT 1 FROM public."Document" WHERE id = $1::uuid::text)
           FOR UPDATE OF r FOR SHARE OF s, f"#,
        id,
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(Error::NotFound)?;
    let doc = load(&row.snapshot)?;
    let before = doc.oplog_vv();
    import_updates(&doc, updates)?;
    let after = doc.oplog_vv();
    let revision = encoded_revision(&doc)?;
    if after == before {
        // A lost response can be retried even after subsequent edits.
        tx.commit().await?;
        return Ok(Commit {
            revision,
            applied: false,
        });
    }
    if expected.is_some_and(|expected| expected != before) {
        return Err(Error::Conflict);
    }

    let mut authors = row.peer_authors.0;
    attribute(&mut authors, &before, &after, author)?;
    save(&mut tx, id, &doc, authors).await?;
    sqlx::query!("SELECT pg_notify($1,$2)", WAKE_CHANNEL, &id.to_string())
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Commit {
        revision,
        applied: true,
    })
}

async fn save(
    tx: &mut Transaction<'_, Postgres>,
    id: Uuid,
    doc: &LoroDoc,
    authors: Authors,
) -> Result<(), Error> {
    // Forms already cap their layout snapshot. Persist one bounded full
    // export; a shallow snapshot would lose dependencies for offline edits.
    let snapshot = doc
        .export(ExportMode::Snapshot)
        .map_err(|_| Error::Snapshot)?;
    check_size(&snapshot, MAXIMUM_DOCUMENT_BYTES)?;
    sqlx::query!(
        r#"UPDATE workspace_sync.form_rooms
           SET snapshot = $2, peer_authors = $3, revision = revision + 1
           WHERE surface_id = $1"#,
        id,
        &snapshot,
        Json(authors) as _,
    )
    .execute(&mut **tx)
    .await?;
    Ok(())
}
