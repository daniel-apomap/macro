//! The room service alone reads and sanitizes the durable source.

use std::time::Duration;

use macro_sync_service_jwt::folder_copy::CopyBinding;
use sqlx::PgPool;
use uuid::Uuid;

use super::{CHECKPOINT_INTERVAL, Replica, RoomKind, hydrate, lock_head};

mod plain;

const MAX_ROOM_BYTES: i64 = 2 * 1024 * 1024;

#[tracing::instrument(name = "workspace_sync.stage_folder_copy", skip_all, fields(copy_id = %binding.copy, document.id = %binding.source), err)]
pub(crate) async fn stage(
    pool: &PgPool,
    binding: &CopyBinding,
    subject: Uuid,
    expires: u64,
) -> anyhow::Result<Option<Uuid>> {
    let source = Uuid::parse_str(&binding.source)?;
    let root = Uuid::parse_str(&binding.root)?;
    let source_folder = Uuid::parse_str(&binding.source_folder)?;
    let destination = Uuid::parse_str(&binding.destination)?;
    let copy = Uuid::parse_str(&binding.copy)?;
    if source == destination {
        return Ok(None);
    }
    let mut tx = pool.begin().await?;
    sqlx::query!("SET LOCAL lock_timeout = '1s'")
        .execute(&mut *tx)
        .await?;
    let head = match lock_head(&mut tx, &binding.source).await {
        Ok(head) => head,
        Err(error)
            if matches!(
                error.downcast_ref::<sqlx::Error>(),
                Some(sqlx::Error::RowNotFound)
            ) =>
        {
            return Ok(None);
        }
        Err(_) => anyhow::bail!("source room could not be locked"),
    };
    if head.kind != RoomKind::Markdown
        || !head
            .revision
            .checked_sub(head.checkpoint)
            .is_some_and(|gap| (0..CHECKPOINT_INTERVAL).contains(&gap))
    {
        return Ok(None);
    }
    let eligible = sqlx::query_file_scalar!(
        "src/store/folder_copy/eligible.sql",
        binding.source,
        binding.caller,
        binding.source_folder,
        binding.root,
        binding.destination,
    )
    .fetch_one(&mut *tx)
    .await?;
    if !eligible {
        return Ok(None);
    }
    let fits = sqlx::query_scalar!(
        r#"SELECT (octet_length(r.checkpoint)::bigint + COALESCE((
               SELECT sum(octet_length(delta)) FROM (
                   SELECT delta FROM workspace_sync.updates
                   WHERE document_id = $1 AND seq > $2 LIMIT 64
               ) tail
           ), 0)) <= $3 AND NOT EXISTS (
               SELECT 1 FROM workspace_sync.updates WHERE document_id = $1 AND seq > $4
           ) AS "fits!"
           FROM workspace_sync.rooms r WHERE r.document_id = $1"#,
        binding.source,
        head.checkpoint,
        MAX_ROOM_BYTES,
        head.revision,
    )
    .fetch_one(&mut *tx)
    .await?;
    if !fits {
        return Ok(None);
    }
    let mut replica = Replica::new();
    hydrate(&mut tx, &binding.source, &mut replica, head)
        .await
        .map_err(|_| anyhow::anyhow!("could not read source room revision"))?;
    // Never attach Loro errors, editor state or ticket bytes to traces.
    let Ok(seed) = plain::rebuild(&replica.doc) else {
        return Ok(None);
    };
    let expires = sqlx::types::chrono::DateTime::from_timestamp(i64::try_from(expires)?, 0)
        .ok_or_else(|| anyhow::anyhow!("invalid copy deadline"))?;
    // This is a bearer capability, not a time-sortable entity identifier.
    let ticket = Uuid::new_v4();
    let rows = sqlx::query!(
        r#"INSERT INTO workspace_sync.folder_copy_tickets
           (ticket, copy_id, user_id, subject_id, source_root, source_document, source_folder,
            destination_document, source_head, seed, seed_peer, expires_at)
           SELECT $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12
           WHERE $12::timestamptz > clock_timestamp()
           ON CONFLICT (destination_document) DO NOTHING"#,
        ticket,
        copy,
        binding.caller,
        subject,
        root,
        source,
        source_folder,
        destination,
        head.revision,
        &seed.bytes,
        seed.peer,
        expires,
    )
    .execute(&mut *tx)
    .await?
    .rows_affected();
    tx.commit().await?;
    Ok((rows == 1).then_some(ticket))
}

/// Expiry leaves no metadata or object to unwind. Each pass touches at most 64 tickets.
pub(crate) async fn run_expiry(pool: PgPool) {
    let mut tick = tokio::time::interval(Duration::from_secs(30));
    tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tick.tick().await;
        if expire(&pool).await.is_err() {
            tracing::warn!("could not expire private native copy tickets");
        }
    }
}

async fn expire(pool: &PgPool) -> sqlx::Result<()> {
    sqlx::query!(
        r#"WITH expired AS MATERIALIZED (
               SELECT ticket FROM workspace_sync.folder_copy_tickets
               WHERE expires_at <= now() ORDER BY expires_at, ticket LIMIT 64
           )
           DELETE FROM workspace_sync.folder_copy_tickets t USING expired e
           WHERE t.ticket = e.ticket"#,
    )
    .execute(pool)
    .await?;
    Ok(())
}
