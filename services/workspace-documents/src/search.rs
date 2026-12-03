//! Project room text into `workspace_sync.search_documents`, which DSS's
//! search reads. A leased job coalesces Loro edits. Indexing never grants
//! access.

use crate::{service::Workspace, store};
use sqlx::{Postgres, Transaction};
use std::{sync::Arc, time::Duration};
use uuid::Uuid;

pub async fn enqueue(tx: &mut Transaction<'_, Postgres>, id: &str, seq: i64) -> sqlx::Result<()> {
    sqlx::query!("INSERT INTO workspace_sync.search_documents(document_id,wanted) VALUES ($1,$2) ON CONFLICT(document_id) DO UPDATE SET wanted=EXCLUDED.wanted",id,seq)
        .execute(&mut **tx).await?;
    Ok(())
}
pub(crate) async fn index_one(app: &Workspace) -> anyhow::Result<bool> {
    let lease = Uuid::new_v4();
    let job=sqlx::query!(r#"WITH next AS (SELECT document_id FROM workspace_sync.search_documents
        WHERE indexed<wanted AND available_at<=now() ORDER BY available_at,document_id LIMIT 1 FOR UPDATE SKIP LOCKED)
        UPDATE workspace_sync.search_documents s SET lease=$1,available_at=now()+interval '30 seconds'
        FROM next WHERE s.document_id=next.document_id RETURNING s.document_id"#,lease)
        .fetch_optional(&app.pool).await?;
    let Some(job) = job else { return Ok(false) };
    let (seq, content) = store::indexing_state(&app.pool, &job.document_id).await?;
    let text = match content {
        store::SearchContent::Markdown(state) => app.lexical.plaintext(state).await?,
        store::SearchContent::Native(text) => text,
    };
    // Writes during conversion leave wanted ahead of indexed. Don't publish a
    // stale projection or let an expired worker complete another worker's job.
    sqlx::query!("UPDATE workspace_sync.search_documents SET body=CASE WHEN wanted=$3 THEN $4 ELSE body END,indexed=CASE WHEN wanted=$3 THEN $3 ELSE indexed END,lease=NULL,available_at=now() WHERE document_id=$1 AND lease=$2",
        job.document_id,lease,seq,text).execute(&app.pool).await?;
    Ok(true)
}
pub async fn run_indexer(app: Arc<Workspace>) {
    loop {
        match index_one(&app).await {
            Ok(true) => continue,
            Err(e) => {
                tracing::warn!(error=%e,"private document indexing failed; lease will expire")
            }
            Ok(false) => {}
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}
