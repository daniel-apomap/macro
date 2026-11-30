use entity_registry::BotFacts;
use model::document::DocumentBasic;
use sqlx::{Postgres, Transaction};

use super::PgDocumentRepo;
use crate::domain::{
    content::{DocumentContent, DocumentContentLocation, DocumentContentState},
    ports::DocumentRepo,
    private_file::{
        PrivateFileType, PrivateUploadPublication, PrivateUploadRepo, UploadIntent, WrittenVersion,
    },
};

/// Identity of the canonical private bucket. A job cannot follow a config
/// change to another bucket or endpoint that happens to reuse its name.
#[derive(Clone)]
pub struct PrivateFileStore {
    /// Validated S3 HTTPS origin.
    pub origin: String,
    /// Canonical document bucket.
    pub bucket: String,
}

#[derive(Clone)]
pub(super) struct PublicationProfile {
    store: PrivateFileStore,
    search: bool,
}

impl PublicationProfile {
    pub(super) fn indexes(&self, kind: PrivateFileType) -> bool {
        self.search && matches!(kind, PrivateFileType::Pdf | PrivateFileType::Docx)
    }
}

pub(super) struct ReceiptTarget {
    pub store: PrivateFileStore,
    pub user_id: String,
    pub file_type: &'static str,
    pub revision: i64,
    pub sha: String,
    pub enqueue_search_text: bool,
}

struct Publication {
    tx: Transaction<'static, Postgres>,
    id: String,
    state: DocumentContentState,
    receipt: Option<ReceiptTarget>,
}

impl<B> PgDocumentRepo<B> {
    /// Record private object versions when committing a new, ready upload.
    /// Ordinary document creation and previously ready files are unchanged.
    pub fn with_private_file_store(mut self, store: Option<PrivateFileStore>) -> Self {
        self.private_file_publication = store.map(|store| PublicationProfile {
            store,
            search: false,
        });
        self
    }

    /// Pin new uploads and enqueue search text without enabling object cleanup.
    pub fn with_private_search_text(mut self, store: PrivateFileStore) -> Self {
        self.private_file_publication = Some(PublicationProfile {
            store,
            search: true,
        });
        self
    }
}

impl<B: BotFacts + 'static> PrivateUploadRepo for PgDocumentRepo<B> {
    async fn content(&self, document_id: &str) -> anyhow::Result<Option<DocumentContent>> {
        Ok(self.get_persisted_document_content(document_id).await?)
    }

    #[tracing::instrument(skip_all, fields(document_id = %document.document_id), err(level = "debug"))]
    async fn lock_publication(
        &self,
        document: &DocumentBasic,
        intent: &UploadIntent,
    ) -> anyhow::Result<Option<impl PrivateUploadPublication>> {
        let mut tx = self.pool.begin().await?;
        let owner = document.owner.principal_id();
        let content = DocumentContent::pending_at(intent.kind.location());
        let location = content.location_db_value();
        let state = sqlx::query_scalar!(
            r#"
            SELECT d."contentState"
            FROM "Document" d
            WHERE d.id = $1
              AND d.owner = $2
              AND d."fileType" = $3
              AND d."projectId" IS NOT DISTINCT FROM $4
              AND d."deletedAt" IS NULL
              AND d."contentLocation" = $5
              AND (d."projectId" IS NULL OR EXISTS (
                SELECT 1 FROM "Project" p
                WHERE p.id = d."projectId" AND p."deletedAt" IS NULL AND NOT p."uploadPending"
                FOR SHARE OF p NOWAIT
              ))
              AND CASE WHEN d."fileType" = 'docx' THEN EXISTS (
                SELECT 1 FROM "DocumentBom" b
                WHERE b.id = $6 AND b."documentId" = d.id
              ) ELSE EXISTS (
                SELECT 1 FROM "DocumentInstance" i
                WHERE i.id = $6 AND i."documentId" = d.id AND i.sha = $7
              ) END
            FOR NO KEY UPDATE OF d NOWAIT
            "#,
            document.document_id,
            owner.as_str(),
            intent.kind.file_type().as_str(),
            document.project_id.as_deref(),
            location,
            intent.version,
            intent.sha,
        )
        .fetch_optional(tx.as_mut())
        .await?;

        let Some(content) =
            state.and_then(|state| DocumentContent::from_db_columns(&state, location))
        else {
            return Ok(None);
        };
        Ok(Some(Publication {
            tx,
            id: document.document_id.clone(),
            state: content.state,
            receipt: self
                .private_file_publication
                .as_ref()
                .map(|profile| ReceiptTarget {
                    store: profile.store.clone(),
                    user_id: owner,
                    file_type: intent.kind.file_type().as_str(),
                    revision: intent.version,
                    sha: intent.sha.clone(),
                    enqueue_search_text: profile.indexes(intent.kind),
                }),
        }))
    }
}

impl PrivateUploadPublication for Publication {
    fn state(&self) -> DocumentContentState {
        self.state
    }

    async fn mark_ready(
        &mut self,
        original: &WrittenVersion,
        preview: Option<&WrittenVersion>,
    ) -> anyhow::Result<()> {
        record_private_publication(
            &mut self.tx,
            &self.id,
            self.receipt.as_ref(),
            original,
            preview,
            None,
        )
        .await
    }

    async fn trash(&mut self) -> anyhow::Result<()> {
        super::trash::trash_document(&mut self.tx, &self.id).await?;
        Ok(())
    }

    async fn commit(self) -> anyhow::Result<()> {
        Ok(self.tx.commit().await?)
    }
}

pub(super) async fn record_private_publication(
    tx: &mut Transaction<'_, Postgres>,
    id: &str,
    receipt: Option<&ReceiptTarget>,
    original: &WrittenVersion,
    preview: Option<&WrittenVersion>,
    new_location: Option<DocumentContentLocation>,
) -> anyhow::Result<()> {
    if let Some(receipt) = receipt {
        let insert = sqlx::query!(
            r#"INSERT INTO private_drive_file_versions
                    (document_id, user_id, file_type, document_version, sha, store_origin,
                     bucket, original_version, preview_version)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                   ON CONFLICT (document_id) DO NOTHING"#,
            id,
            receipt.user_id,
            receipt.file_type,
            receipt.revision,
            receipt.sha,
            receipt.store.origin,
            receipt.store.bucket,
            original.version_id,
            preview.map(|version| version.version_id.as_str()),
        )
        .execute(tx.as_mut())
        .await?;
        anyhow::ensure!(
            insert.rows_affected() == 1,
            "private upload has an existing version receipt"
        );
        if receipt.enqueue_search_text {
            let pending = sqlx::query_file!("src/outbound/pg_private_search_text/enqueue.sql", id)
                .execute(tx.as_mut())
                .await?;
            anyhow::ensure!(
                pending.rows_affected() == 1,
                "missing source for pending private Drive search text"
            );
        }
    }
    if let Some(location) = new_location {
        let content = DocumentContent::ready(location);
        sqlx::query!(
            r#"UPDATE "Document" SET uploaded = TRUE, "contentState" = 'ready',
               "contentLocation" = $2 WHERE id = $1"#,
            id,
            content.location_db_value(),
        )
        .execute(tx.as_mut())
        .await?;
    } else {
        sqlx::query!(
            r#"
            UPDATE "Document"
            SET uploaded = TRUE, "contentState" = 'ready', "updatedAt" = NOW()
            WHERE id = $1
            "#,
            id,
        )
        .execute(tx.as_mut())
        .await?;
    }
    Ok(())
}
