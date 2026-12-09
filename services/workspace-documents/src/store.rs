//! Persistent Loro log. One row lock orders writers across all replicas.
use std::borrow::Cow;

use anyhow::{Context, ensure};
use entity_access::domain::models::{
    CommentAccessLevel, EditAccessLevel, EntityAccessReceipt, ViewAccessLevel,
};
use kind::RoomKind;
use loro::{ExportMode, LoroDoc, ToJson, VersionVector};
use model::sync_service::DocumentMetadata;
use sqlx::{PgPool, Postgres, Transaction};

pub(crate) mod description;
pub(crate) mod form;
pub(crate) mod identity;
pub(crate) mod kind;
pub(crate) mod management;
mod native_search;
pub(crate) mod surface;

#[cfg(test)]
mod tests;

pub const MAX_UPDATE: usize = 4 * 1024 * 1024;
pub(crate) const MAX_SNAPSHOT: usize = 32 * 1024 * 1024;
const CHECKPOINT_INTERVAL: i64 = 64;
pub const SEED: &[u8] = include_bytes!("../../../static_assets/markdown-golden.1.bin");
pub const WAKE_CHANNEL: &str = "workspace_document_changed";

pub enum Writer {
    Full(EntityAccessReceipt<EditAccessLevel>),
    Comment(EntityAccessReceipt<CommentAccessLevel>),
}

impl Writer {
    /// A signed socket grant is a ceiling. A current receipt can reduce it,
    /// never widen it. Comment frames always require the content validator.
    pub fn authorize(
        view: EntityAccessReceipt<ViewAccessLevel>,
        ceiling: entity_access::domain::models::AccessLevel,
        comment_frame: bool,
    ) -> anyhow::Result<Self> {
        use entity_access::domain::models::{AccessLevel, EntityPermission};
        let EntityPermission::AccessLevel { access_level } = view.entity_permission() else {
            anyhow::bail!("not a document grant")
        };
        let level = ceiling.min(*access_level);
        ensure!(level >= AccessLevel::Comment, "read-only connection");
        if level == AccessLevel::Comment || comment_frame {
            Ok(Self::Comment(view.try_into_requirement()?))
        } else {
            Ok(Self::Full(view.try_into_requirement()?))
        }
    }
}

#[derive(Clone, Copy)]
struct RoomHead {
    revision: i64,
    checkpoint: i64,
    kind: RoomKind,
}

pub struct Replica {
    pub doc: LoroDoc,
    head: Option<RoomHead>,
}

impl Replica {
    pub(crate) fn is_markdown(&self) -> bool {
        self.head
            .is_some_and(|head| head.kind == RoomKind::Markdown)
    }

    pub(crate) fn editor_state(&self) -> anyhow::Result<serde_json::Value> {
        ensure!(self.is_markdown(), "not a Markdown room");
        let mut value: serde_json::Value =
            serde_json::from_str(&self.doc.get_deep_value().to_json())?;
        Ok(
            serde_json::json!({"root":value.get_mut("root").context("missing Lexical root")?.take()}),
        )
    }
    pub fn seed_key(&self, id: uuid::Uuid) -> Option<String> {
        self.head
            .map(|head| format!("private:{id}:{}", head.revision))
    }
    pub fn new() -> Self {
        Self {
            doc: LoroDoc::new(),
            head: None,
        }
    }
}

async fn insert_seed(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    bytes: &[u8],
    seed: &LoroDoc,
    source_id: Option<&str>,
) -> anyhow::Result<bool> {
    let inserted = sqlx::query!(
        "INSERT INTO workspace_sync.rooms(document_id, checkpoint) VALUES ($1, $2)
         ON CONFLICT (document_id) DO NOTHING",
        id,
        bytes
    )
    .execute(&mut **tx)
    .await?
    .rows_affected();
    if inserted == 0 {
        return Ok(false);
    }

    crate::search::enqueue(tx, id, 0).await?;
    let peers: Vec<String> = seed.oplog_vv().keys().map(ToString::to_string).collect();
    // Copy only authors whose operations are in the copy. A historical
    // snapshot does not need to disclose participants from later revisions.
    sqlx::query!(
        r#"INSERT INTO workspace_sync.peers(document_id, peer, author)
           SELECT $1, seed.peer, COALESCE(source.author, 'system')
           FROM unnest($2::text[]) AS seed(peer)
           LEFT JOIN LATERAL (
               SELECT author FROM workspace_sync.peers
               WHERE document_id = $3 AND peer = seed.peer OFFSET 0
           ) AS source ON true"#,
        id,
        &peers,
        source_id,
    )
    .execute(&mut **tx)
    .await?;
    Ok(true)
}

pub(crate) async fn room_exists(pool: &PgPool, id: &str) -> Result<bool, sqlx::Error> {
    let file_type = sqlx::query_scalar!(
        r#"SELECT d."fileType" FROM workspace_sync.rooms r
           JOIN "Document" d ON d.id = r.document_id
           WHERE r.document_id = $1 AND d."deletedAt" IS NULL"#,
        id,
    )
    .fetch_optional(pool)
    .await?
    .flatten();
    Ok(RoomKind::from_file_type(file_type.as_deref()).is_some())
}

pub(crate) async fn metadata(
    pool: &PgPool,
    access: &EntityAccessReceipt<ViewAccessLevel>,
) -> Result<DocumentMetadata, management::RoomError> {
    management::metadata(pool, &access.entity().entity_id).await
}

// Reads also take the room lock while catching up: a checkpoint cannot prune
// the tail between the header and delta reads. Don't retrieve a snapshot just
// to discover that the socket already has the latest revision.
async fn catch_up(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    local: &mut Replica,
) -> anyhow::Result<RoomHead> {
    let head = lock_head(tx, id).await?;
    hydrate(tx, id, local, head).await?;
    Ok(head)
}

async fn lock_head(tx: &mut Transaction<'_, Postgres>, id: &str) -> anyhow::Result<RoomHead> {
    let room = sqlx::query!(
        r#"SELECT r.head,r.checkpoint_seq,d."fileType" AS file_type FROM workspace_sync.rooms r
        JOIN "Document" d ON d.id = r.document_id
        WHERE r.document_id=$1 AND d."deletedAt" IS NULL FOR UPDATE OF r FOR SHARE OF d"#,
        id
    )
    .fetch_one(&mut **tx)
    .await?;
    let kind = RoomKind::from_file_type(room.file_type.as_deref())
        .context("unsupported document room type")?;
    Ok(RoomHead {
        revision: room.head,
        checkpoint: room.checkpoint_seq,
        kind,
    })
}

async fn hydrate(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    local: &mut Replica,
    head: RoomHead,
) -> anyhow::Result<()> {
    ensure!(
        local.head.is_none_or(|local| local.kind == head.kind),
        "document room type changed"
    );
    let start = match local.head {
        Some(local) if (head.checkpoint..=head.revision).contains(&local.revision) => {
            local.revision
        }
        _ => {
            let bytes = sqlx::query_scalar!(
                "SELECT checkpoint FROM workspace_sync.rooms WHERE document_id=$1",
                id
            )
            .fetch_one(&mut **tx)
            .await?;
            local.doc = LoroDoc::from_snapshot(&bytes)?;
            head.checkpoint
        }
    };
    if start < head.revision {
        let tail = sqlx::query_scalar!(
            "SELECT delta FROM workspace_sync.updates WHERE document_id=$1 AND seq>$2 ORDER BY seq",
            id,
            start
        )
        .fetch_all(&mut **tx)
        .await?;
        ensure!(
            i64::try_from(tail.len())? == head.revision - start,
            "room log gap"
        );
        ensure!(
            local.doc.import_batch(&tail)?.pending.is_none(),
            "incomplete room log"
        );
    }
    if local
        .head
        .is_none_or(|local| local.revision != head.revision)
    {
        ensure!(
            head.kind.is_valid(&local.doc),
            "invalid document room format"
        );
    }
    local.head = Some(head);
    Ok(())
}

pub async fn refresh(
    pool: &PgPool,
    access: &EntityAccessReceipt<ViewAccessLevel>,
    local: &mut Replica,
) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    catch_up(&mut tx, &access.entity().entity_id, local).await?;
    tx.commit().await?;
    Ok(())
}

/// A revisioned write was built on a version the room has since moved past.
#[derive(Debug, thiserror::Error)]
#[error("document room revision changed")]
pub(crate) struct Conflict;

/// The caller must discard its replica on any error. Only commit can make
/// speculative imports visible to any other client.
///
/// With `expected`, a write that adds operations applies only if the room's
/// version under the row lock is still `expected`; otherwise it fails with
/// [`Conflict`]. A write that adds nothing succeeds either way, so a request
/// whose response was lost can be retried. Returns whether anything was added.
#[tracing::instrument(skip_all, err)]
pub async fn append(
    pool: &PgPool,
    access: Writer,
    local: &mut Replica,
    updates: &[&[u8]],
    lexical: &crate::service::Lexical,
    expected: Option<&VersionVector>,
) -> anyhow::Result<bool> {
    let (id, author) = match &access {
        Writer::Full(r) => (&r.entity().entity_id, r.acting_user_id()),
        Writer::Comment(r) => (&r.entity().entity_id, r.acting_user_id()),
    };
    let author = author.context("no human author")?;
    ensure!(
        !updates.is_empty() && updates.len() <= 256,
        "invalid update batch"
    );
    let mut tx = pool.begin().await?;
    let head = catch_up(&mut tx, id, local).await?;
    let comment = matches!(access, Writer::Comment(_));
    ensure!(
        !comment || head.kind == RoomKind::Markdown,
        "comment frames require a Markdown room"
    );
    let before = local.doc.oplog_vv();
    let before_json = if comment {
        Some(serde_json::from_str::<
            serde_json::Map<String, serde_json::Value>,
        >(&local.doc.get_deep_value().to_json())?)
    } else {
        None
    };
    let mut ops = 0i64;
    for update in updates {
        let meta = LoroDoc::decode_import_blob_meta(update, true)?;
        ensure!(!meta.mode.is_snapshot(), "expected an incremental update");
        for (peer, end) in meta.partial_end_vv.iter() {
            let start = meta.partial_start_vv.get(peer).copied().unwrap_or(0);
            ensure!(start >= 0 && *end >= start, "invalid operation range");
            ops += i64::from(*end) - i64::from(start);
        }
        ensure!(ops <= 100_000, "too many operations");
        ensure!(
            local.doc.import(update)?.pending.is_none(),
            "missing dependencies"
        );
    }
    let after = local.doc.oplog_vv();
    let applied = before != after;
    if applied {
        if expected.is_some_and(|expected| *expected != before) {
            anyhow::bail!(Conflict);
        }
        ensure!(
            head.kind.is_valid(&local.doc),
            "invalid document room format"
        );
        if let Some(mut original) = before_json {
            let mut changed: serde_json::Map<String, serde_json::Value> =
                serde_json::from_str(&local.doc.get_deep_value().to_json())?;
            let before_root = original.remove("root").context("missing root")?;
            let after_root = changed.remove("root").context("missing root")?;
            ensure!(
                original == changed && lexical.comment_only(before_root, after_root).await?,
                "not a comment-only update"
            );
        }
        let writers: Vec<String> = after
            .sub_iter(&before)
            .map(|s| s.peer.to_string())
            .collect();
        sqlx::query!("INSERT INTO workspace_sync.peers(document_id,peer,author) SELECT $1,p,$3 FROM unnest($2::text[]) p ON CONFLICT DO NOTHING",id,&writers,author.as_ref())
            .execute(&mut *tx).await?;
        let mismatch = sqlx::query_scalar!(r#"SELECT EXISTS(SELECT 1 FROM workspace_sync.peers WHERE document_id=$1 AND peer=ANY($2) AND author<>$3) AS "mismatch!""#,id,&writers,author.as_ref())
            .fetch_one(&mut *tx).await?;
        ensure!(!mismatch, "peer belongs to another author");
        let delta = local.doc.export(ExportMode::Updates {
            from: Cow::Borrowed(&before),
        })?;
        ensure!(delta.len() <= MAX_UPDATE, "delta exceeds limit");
        let next = head.revision + 1;
        if next - head.checkpoint >= CHECKPOINT_INTERVAL {
            let bytes = local.doc.export(ExportMode::Snapshot)?;
            ensure!(bytes.len() <= MAX_SNAPSHOT, "checkpoint exceeds limit");
            sqlx::query!("UPDATE workspace_sync.rooms SET head=$2,checkpoint_seq=$2,checkpoint=$3 WHERE document_id=$1",id,next,&bytes)
                .execute(&mut *tx).await?;
            sqlx::query!(
                "DELETE FROM workspace_sync.updates WHERE document_id=$1",
                id
            )
            .execute(&mut *tx)
            .await?;
        } else {
            sqlx::query!(
                "INSERT INTO workspace_sync.updates(document_id,seq,delta) VALUES ($1,$2,$3)",
                id,
                next,
                &delta
            )
            .execute(&mut *tx)
            .await?;
            sqlx::query!(
                "UPDATE workspace_sync.rooms SET head=$2 WHERE document_id=$1",
                id,
                next
            )
            .execute(&mut *tx)
            .await?;
        }
        crate::search::enqueue(&mut tx, id, next).await?;
        notify(&mut tx, id).await?;
        local.head = Some(RoomHead {
            revision: next,
            ..head
        });
    }
    tx.commit().await?;
    Ok(applied)
}

async fn notify(tx: &mut Transaction<'_, Postgres>, id: &str) -> anyhow::Result<()> {
    sqlx::query!("SELECT pg_notify($1,$2)", WAKE_CHANNEL, id)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub fn delta(doc: &LoroDoc, since: &VersionVector) -> anyhow::Result<Vec<u8>> {
    Ok(doc.export(ExportMode::Updates {
        from: Cow::Borrowed(since),
    })?)
}

pub(crate) enum SearchContent {
    Markdown(serde_json::Value),
    Native(String),
}

/// Release the room lock before projecting text. The worker may publish only
/// this exact revision; an over-budget native room publishes an empty body.
#[tracing::instrument(skip_all, fields(document.id = %id), err)]
pub(crate) async fn indexing_state(
    pool: &PgPool,
    id: &str,
) -> anyhow::Result<(i64, SearchContent)> {
    let mut local = Replica::new();
    let mut tx = pool.begin().await?;
    let head = lock_head(&mut tx, id).await?;
    if head.kind != RoomKind::Markdown {
        sqlx::query!("SET LOCAL statement_timeout = '2s'")
            .execute(&mut *tx)
            .await?;
        // The header is locked and append checkpoints every 64 revisions.
        // An unexpected gap does not get to expand the native decode budget.
        if !head
            .revision
            .checked_sub(head.checkpoint)
            .is_some_and(|gap| (0..CHECKPOINT_INTERVAL).contains(&gap))
            || !native_search_fits(&mut tx, id, head).await?
        {
            tx.commit().await?;
            return Ok((head.revision, SearchContent::Native(String::new())));
        }
        hydrate(&mut tx, id, &mut local, head)
            .await
            .map_err(|_| anyhow::anyhow!("could not load native search snapshot"))?;
    } else {
        hydrate(&mut tx, id, &mut local, head).await?;
    }
    tx.commit().await?;

    let content = match head.kind {
        RoomKind::Markdown => SearchContent::Markdown(local.editor_state()?),
        RoomKind::Spreadsheet | RoomKind::Canvas => {
            SearchContent::Native(native_search::project(head.kind, &local.doc))
        }
    };
    Ok((head.revision, content))
}

async fn native_search_fits(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    head: RoomHead,
) -> sqlx::Result<bool> {
    sqlx::query_scalar!(
        r#"SELECT (octet_length(r.checkpoint)::bigint + COALESCE((
                SELECT sum(octet_length(u.delta))
                FROM workspace_sync.updates u
                WHERE u.document_id = $1 AND u.seq > $2 AND u.seq <= $3
            ), 0)) <= $4 AS "fits!"
           FROM workspace_sync.rooms r WHERE r.document_id = $1"#,
        id,
        head.checkpoint,
        head.revision,
        native_search::MAX_SNAPSHOT_BYTES,
    )
    .fetch_one(&mut **tx)
    .await
}
