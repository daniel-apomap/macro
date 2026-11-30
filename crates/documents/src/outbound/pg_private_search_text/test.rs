use anyhow::Context;
use entity_registry::{BotFacts, EntityRegistryResult, OwnerGrantPolicy};
use entity_registry_db_utils::OwnedEntityRegistrar;
use macro_db_migrator::MACRO_DB_MIGRATIONS;

use super::*;
use crate::{
    domain::private_file::{
        PrivateFileType, PrivateUploadPublication, PrivateUploadRepo, UploadIntent,
    },
    outbound::pg_document_repo::PgDocumentRepo,
};

const ID: Uuid = uuid::uuid!("019a055e-2ba3-7ff1-ab1f-93f8381798b2");
const OWNER: &str = "macro|owner@example.test";

struct NoBots;

impl BotFacts for NoBots {
    async fn sponsor(&self, _: bot_id::BotId) -> EntityRegistryResult<Option<Owner>> {
        Ok(None)
    }
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn publication_queues_pinned_preview_and_lost_lease_cannot_write(
    pool: PgPool,
) -> anyhow::Result<()> {
    let id = ID.to_string();
    sqlx::query!(
        r#"INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "contentState", "contentLocation")
           VALUES ($1, 'Fixture', $2, 'docx', false, 'pending', 'converted_pdf')"#,
        id,
        OWNER,
    ).execute(&pool).await?;
    let bom = sqlx::query_scalar!(
        r#"INSERT INTO "DocumentBom" ("documentId") VALUES ($1) RETURNING id"#,
        id
    )
    .fetch_one(&pool)
    .await?;
    let store = PrivateFileStore {
        origin: "https://objects.example.test".into(),
        bucket: "fixture".into(),
    };
    let repo = PgDocumentRepo::new(
        pool.clone(),
        OwnedEntityRegistrar::new(OwnerGrantPolicy::new(NoBots)),
    )
    .with_private_search_text(store.clone());
    let document = macro_db_client::document::get_basic_document(&pool, &id).await?;
    let intent = UploadIntent {
        document_id: ID,
        version: bom,
        sha: "a".repeat(64),
        kind: PrivateFileType::Docx,
    };
    let original = WrittenVersion {
        key: build_cloud_storage_bucket_document_key(&document.owner, &id, bom),
        version_id: "original-v1".into(),
    };
    let preview = WrittenVersion {
        key: build_docx_to_pdf_converted_document_key(&document.owner, &id),
        version_id: "preview-v1".into(),
    };
    let queue = PgPrivateSearchText::new(pool.clone(), store.clone());
    let mut publication = repo
        .lock_publication(&document, &intent)
        .await?
        .context("publication")?;
    publication.mark_ready(&original, Some(&preview)).await?;
    assert!(
        queue.claim().await?.is_none(),
        "uncommitted job must be invisible"
    );
    publication.commit().await?;

    let other = PgPrivateSearchText::new(
        pool.clone(),
        PrivateFileStore {
            bucket: "other".into(),
            ..store
        },
    );
    assert!(other.claim().await?.is_none());
    let first = queue.claim().await?.context("first lease")?;
    let source = first.source.as_ref().context("ready preview")?;
    assert_eq!(source.object.key, preview.key);
    assert_eq!(source.object.version_id, preview.version_id);
    assert!(source.sha.is_none());
    assert!(queue.claim().await?.is_none());
    queue.finish(&first, SearchTextOutcome::Retry).await?;
    assert!(queue.claim().await?.is_none());

    let make_due = || {
        sqlx::query!(
            "UPDATE private_drive_search_text SET next_attempt_at = now() - interval '1 second'"
        )
    };
    make_due().execute(&pool).await?;
    let crashed = queue.claim().await?.context("retry lease")?;
    make_due().execute(&pool).await?;
    let current = queue.claim().await?.context("lease after crash")?;
    assert_ne!(crashed.lease_id, current.lease_id);
    queue
        .finish(&crashed, SearchTextOutcome::Indexed("discard me"))
        .await?;
    let pending = sqlx::query_scalar!("SELECT body FROM private_drive_search_text")
        .fetch_one(&pool)
        .await?;
    assert!(pending.is_none());
    queue
        .finish(&current, SearchTextOutcome::Indexed("current body"))
        .await?;
    let indexed = sqlx::query_scalar!("SELECT body FROM private_drive_search_text")
        .fetch_one(&pool)
        .await?;
    assert_eq!(indexed.as_deref(), Some("current body"));
    assert!(queue.claim().await?.is_none());

    sqlx::query!(r#"DELETE FROM "Document" WHERE id = $1"#, id)
        .execute(&pool)
        .await?;
    assert!(
        sqlx::query!("SELECT document_id FROM private_drive_search_text")
            .fetch_all(&pool)
            .await?
            .is_empty()
    );
    assert!(
        sqlx::query!("SELECT document_id FROM private_drive_file_versions")
            .fetch_optional(&pool)
            .await?
            .is_some()
    );
    Ok(())
}
