use std::sync::{Arc, Mutex};

use entity_registry::{BotFacts, EntityRegistryResult, OwnerGrantPolicy};
use entity_registry_db_utils::OwnedEntityRegistrar;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use macro_event_broker::NoopMacroEventBroker;

use super::*;
use crate::domain::{
    private_file::{
        PrivateFileType, PrivateUploadPublication, PrivateUploadRepo, RemovePrivateObjectVersion,
        UploadIntent,
    },
    private_file_deletion::PrivateFileCleanup,
};
use crate::outbound::pg_document_repo::PgDocumentRepo;

const ID: Uuid = uuid::uuid!("019a055e-2ba3-7ff1-ab1f-93f8381798b2");

struct NoBots;

impl BotFacts for NoBots {
    async fn sponsor(&self, _: bot_id::BotId) -> EntityRegistryResult<Option<Owner>> {
        Ok(None)
    }
}

#[derive(Default)]
struct ObjectState {
    calls: Vec<(String, String)>,
    fail_once: bool,
}

struct Objects(Arc<Mutex<ObjectState>>);

impl RemovePrivateObjectVersion for Objects {
    async fn remove_version(&self, version: &WrittenVersion) -> anyhow::Result<()> {
        let mut state = self.0.lock().unwrap();
        state
            .calls
            .push((version.key.clone(), version.version_id.clone()));
        if version.version_id == "preview-version" && state.fail_once {
            state.fail_once = false;
            anyhow::bail!("fixture loses the second delete");
        }
        Ok(())
    }
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn only_a_trashed_owner_file_is_queued_and_failed_cleanup_replays(
    pool: PgPool,
) -> anyhow::Result<()> {
    let owner = MacroUserIdStr::try_from_email("owner@example.test")?;
    let other = MacroUserIdStr::try_from_email("other@example.test")?;
    let store = PrivateFileStore {
        origin: "https://objects.example.test".into(),
        bucket: "fixture".into(),
    };
    let repo = PgPrivateFileDeletion::new(pool.clone(), store.clone());
    sqlx::raw_sql(
        "ALTER TABLE comms_messages ENABLE TRIGGER private_drive_discussion_document_ref;
         ALTER TABLE comms_attachments ENABLE TRIGGER private_drive_attachment_document_ref;",
    )
    .execute(&pool)
    .await?;

    sqlx::query!(
        r#"INSERT INTO "Document" (id, name, owner, "fileType", uploaded, "contentState", "contentLocation")
           VALUES ($1, 'Fixture', $2, 'docx', false, 'pending', 'converted_pdf')"#,
        ID.to_string(),
        owner.as_ref(),
    )
    .execute(&pool)
    .await?;
    let revision = sqlx::query_scalar!(
        r#"INSERT INTO "DocumentBom" ("documentId") VALUES ($1) RETURNING id"#,
        ID.to_string(),
    )
    .fetch_one(&pool)
    .await?;

    assert!(matches!(
        repo.delete_and_enqueue(ID, &other).await,
        Err(DocumentError::Unauthorized)
    ));
    assert!(matches!(
        repo.delete_and_enqueue(ID, &owner).await,
        Err(DocumentError::Conflict(_))
    ));

    sqlx::query!(
        r#"UPDATE "Document" SET "deletedAt" = now() WHERE id = $1"#,
        ID.to_string()
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        repo.delete_and_enqueue(ID, &owner).await,
        Err(DocumentError::PermanentDeletionUnavailable(_))
    ));
    sqlx::query!(
        r#"UPDATE "Document" SET "deletedAt" = NULL WHERE id = $1"#,
        ID.to_string()
    )
    .execute(&pool)
    .await?;

    let upload_repo = PgDocumentRepo::new(
        pool.clone(),
        OwnedEntityRegistrar::new(OwnerGrantPolicy::new(NoBots)),
    )
    .with_private_file_store(Some(store.clone()));
    let document = macro_db_client::document::get_basic_document(&pool, &ID.to_string()).await?;
    let intent = UploadIntent {
        document_id: ID,
        version: revision,
        sha: "a".repeat(64),
        kind: PrivateFileType::Docx,
    };
    let original = WrittenVersion {
        key: build_cloud_storage_bucket_document_key(
            &document.owner,
            &document.document_id,
            revision,
        ),
        version_id: "original-version".into(),
    };
    let preview = WrittenVersion {
        key: build_docx_to_pdf_converted_document_key(&document.owner, &document.document_id),
        version_id: "preview-version".into(),
    };
    let mut publication = upload_repo
        .lock_publication(&document, &intent)
        .await?
        .context("pending fixture must be lockable")?;
    publication.mark_ready(&original, Some(&preview)).await?;
    assert!(repo.claim().await?.is_none());
    publication.commit().await?;
    assert!(repo.claim().await?.is_none());

    let comment = Uuid::now_v7();
    sqlx::query!(
        "INSERT INTO comms_messages
             (id, parent_entity_type, parent_entity_id, sender_id, content, deleted_at)
         VALUES ($1, 'document', $2, $3, 'Fixture discussion', now())",
        comment,
        ID.to_string(),
        other.as_ref(),
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"UPDATE "Document" SET "deletedAt" = now() WHERE id = $1"#,
        ID.to_string()
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        repo.delete_and_enqueue(ID, &owner).await,
        Err(DocumentError::PermanentDeletionUnavailable(_))
    ));
    assert!(repo.claim().await?.is_none());
    assert_eq!(
        sqlx::query!("DELETE FROM comms_messages WHERE id = $1", comment)
            .execute(&pool)
            .await?
            .rows_affected(),
        1
    );
    let extra_revision = sqlx::query_scalar!(
        r#"INSERT INTO "DocumentBom" ("documentId") VALUES ($1) RETURNING id"#,
        ID.to_string(),
    )
    .fetch_one(&pool)
    .await?;
    assert!(matches!(
        repo.delete_and_enqueue(ID, &owner).await,
        Err(DocumentError::PermanentDeletionUnavailable(_))
    ));
    assert!(repo.claim().await?.is_none());
    sqlx::query!(r#"DELETE FROM "DocumentBom" WHERE id = $1"#, extra_revision)
        .execute(&pool)
        .await?;

    let wrong_store = PgPrivateFileDeletion::new(
        pool.clone(),
        PrivateFileStore {
            bucket: "other-bucket".into(),
            ..store
        },
    );
    assert!(matches!(
        wrong_store.delete_and_enqueue(ID, &owner).await,
        Err(DocumentError::PermanentDeletionUnavailable(_))
    ));
    assert_eq!(repo.delete_and_enqueue(ID, &owner).await?, None);
    assert!(matches!(
        repo.delete_and_enqueue(ID, &owner).await,
        Err(DocumentError::NotFound(_))
    ));
    assert!(wrong_store.claim().await?.is_none());

    let state = Arc::new(Mutex::new(ObjectState {
        calls: Vec::new(),
        fail_once: true,
    }));
    let cleanup =
        PrivateFileCleanup::new(repo.clone(), Objects(state.clone()), NoopMacroEventBroker);
    assert!(cleanup.run_one().await.is_err());
    assert!(
        repo.claim().await?.is_none(),
        "failed job still has a lease"
    );
    sqlx::query!(
        r#"UPDATE private_drive_file_versions SET available_at = now() WHERE document_id = $1"#,
        ID.to_string(),
    )
    .execute(&pool)
    .await?;
    assert!(cleanup.run_one().await?);
    assert!(!cleanup.run_one().await?);
    assert_eq!(
        state.lock().unwrap().calls,
        [
            (original.key.clone(), original.version_id.clone()),
            (preview.key.clone(), preview.version_id.clone()),
            (original.key, original.version_id),
            (preview.key, preview.version_id),
        ]
    );
    Ok(())
}
