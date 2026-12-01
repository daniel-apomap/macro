//! Collab-surface rooms: one bounded full Loro snapshot per surface, kept
//! apart from document rooms. The parent entity (a form or a project) owns
//! the surface's access; `form` and `description` hold each parent's rows.
use std::collections::BTreeMap;

use forms::domain::collaboration::{MAXIMUM_DOCUMENT_BYTES, MAXIMUM_REVISION_BYTES};
use loro::{LoroDoc, VersionVector};
use sqlx::PgPool;
use uuid::Uuid;

const MAX_OPERATIONS: u64 = 100_000;
const MAX_CHANGES: u64 = 10_000;
pub(crate) type Authors = BTreeMap<String, String>;

#[derive(Debug, thiserror::Error)]
pub(crate) enum Error {
    #[error("surface room not found")]
    NotFound,
    #[error("surface room is already initialized")]
    AlreadyInitialized,
    #[error("surface room revision changed")]
    Conflict,
    #[error("invalid surface room snapshot, revision, or update")]
    Invalid,
    #[error("surface room exceeds the size limit")]
    TooLarge,
    #[error("surface room database failure")]
    Storage(#[from] sqlx::Error),
    #[error("surface room snapshot could not be loaded or exported")]
    Snapshot,
}

pub(crate) struct Commit {
    pub(crate) revision: Vec<u8>,
    pub(crate) applied: bool,
}

/// The entity a live surface belongs to. Each parent has its own room table
/// and access rule; any other parent has no private room.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Parent {
    Form,
    Initiative,
}

/// The parent of a live surface that carries its parent's ID, as forms and
/// project descriptions do. Callers still check the parent's access.
pub(crate) async fn parent(pool: &PgPool, id: Uuid) -> Result<Option<Parent>, sqlx::Error> {
    let parent = sqlx::query_scalar!(
        r#"SELECT parent_entity_type FROM public.collab_surfaces
           WHERE id = $1 AND parent_entity_id = id AND deleted_at IS NULL"#,
        id,
    )
    .fetch_optional(pool)
    .await?;
    Ok(match parent.as_deref() {
        Some("form") => Some(Parent::Form),
        Some("initiative") => Some(Parent::Initiative),
        _ => None,
    })
}

/// Import client deltas into disposable state, bounding their size and work.
pub(crate) fn import_updates(doc: &LoroDoc, updates: &[&[u8]]) -> Result<(), Error> {
    if !(1..=256).contains(&updates.len()) {
        return Err(Error::Invalid);
    }
    let mut bytes = 0;
    let mut operations = 0_u64;
    let mut changes = 0_u64;
    for update in updates {
        bytes += update.len();
        if bytes > MAXIMUM_DOCUMENT_BYTES {
            return Err(Error::TooLarge);
        }
        let meta = LoroDoc::decode_import_blob_meta(update, true).map_err(|_| Error::Invalid)?;
        if meta.mode.is_snapshot() {
            return Err(Error::Invalid);
        }
        for (peer, end) in meta.partial_end_vv.iter() {
            let start = meta.partial_start_vv.get(peer).copied().unwrap_or(0);
            let count = end
                .checked_sub(start)
                .and_then(|count| u64::try_from(count).ok())
                .ok_or(Error::Invalid)?;
            operations = operations.checked_add(count).ok_or(Error::TooLarge)?;
        }
        changes = changes.saturating_add(u64::from(meta.change_num));
        if operations > MAX_OPERATIONS || changes > MAX_CHANGES {
            return Err(Error::TooLarge);
        }
        let imported = doc.import(update).map_err(|_| Error::Invalid)?;
        if imported.pending.is_some() || doc.state_vv() != doc.oplog_vv() {
            return Err(Error::Invalid);
        }
    }
    Ok(())
}

/// Record the first author of every new peer and refuse a peer that changes
/// hands, so history keeps attributing each peer to one person.
pub(crate) fn attribute(
    authors: &mut Authors,
    before: &VersionVector,
    after: &VersionVector,
    author: &str,
) -> Result<(), Error> {
    for span in after.sub_iter(before) {
        let first = authors
            .entry(span.peer.to_string())
            .or_insert_with(|| author.to_owned());
        if first != author {
            return Err(Error::Invalid);
        }
    }
    Ok(())
}

pub(crate) fn load(bytes: &[u8]) -> Result<LoroDoc, Error> {
    LoroDoc::from_snapshot(bytes).map_err(|_| Error::Snapshot)
}

pub(crate) fn check_size(bytes: &[u8], limit: usize) -> Result<(), Error> {
    if bytes.len() > limit {
        return Err(Error::TooLarge);
    }
    Ok(())
}

pub(crate) fn decode_revision(revision: &[u8]) -> Result<VersionVector, Error> {
    check_size(revision, MAXIMUM_REVISION_BYTES)?;
    VersionVector::decode(revision).map_err(|_| Error::Invalid)
}

pub(crate) fn encoded_revision(doc: &LoroDoc) -> Result<Vec<u8>, Error> {
    let revision = doc.oplog_vv().encode();
    check_size(&revision, MAXIMUM_REVISION_BYTES)?;
    Ok(revision)
}
