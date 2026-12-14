use entity_registry_core::BotFacts;
use shared_types::document::DocumentBasic;
use sqlx::{Postgres, Transaction};

use super::PgDocumentRepo;
use crate::pg_private_search_text::PrivateFileStore;
use documents_core::{
    content::{DocumentContent, DocumentContentState},
    ports::DocumentRepo,
    private_file::{
        PrivateFileType, PrivateUploadPublication, PrivateUploadRepo, UploadIntent, WrittenVersion,
    },
};

struct SearchReceipt {
    store: PrivateFileStore,
    user_id: String,
    kind: PrivateFileType,
    revision: i64,
    sha: String,
}

struct Publication {
    tx: Transaction<'static, Postgres>,
    id: String,
    state: DocumentContentState,
    search: Option<SearchReceipt>,
}

impl<B> PgDocumentRepo<B> {
    /// Pin new private uploads for indexing in the same transaction as publication.
    pub fn with_private_search_text(mut self, store: PrivateFileStore) -> Self {
        self.private_search_store = Some(store);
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

        let Some(state) = state
            .as_deref()
            .and_then(DocumentContentState::from_db_value)
        else {
            return Ok(None);
        };
        Ok(Some(Publication {
            tx,
            id: document.document_id.clone(),
            state,
            search: self
                .private_search_store
                .as_ref()
                .filter(|_| intent.kind == PrivateFileType::Pdf || intent.kind.needs_preview())
                .map(|store| SearchReceipt {
                    store: store.clone(),
                    user_id: owner,
                    kind: intent.kind,
                    revision: intent.version,
                    sha: intent.sha.clone(),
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
        if let Some(receipt) = &self.search {
            let insert = sqlx::query!(
                r#"INSERT INTO private_drive_file_versions
                    (document_id, user_id, file_type, document_version, sha, store_origin,
                     bucket, original_version, preview_version)
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
                   ON CONFLICT (document_id) DO NOTHING"#,
                self.id,
                receipt.user_id,
                receipt.kind.file_type().as_str(),
                receipt.revision,
                receipt.sha,
                receipt.store.origin,
                receipt.store.bucket,
                original.version_id,
                preview.map(|version| version.version_id.as_str()),
            )
            .execute(self.tx.as_mut())
            .await?;
            anyhow::ensure!(
                insert.rows_affected() == 1,
                "private upload has an existing version receipt"
            );
            let pending = sqlx::query_file!("src/pg_private_search_text/enqueue.sql", self.id)
                .execute(self.tx.as_mut())
                .await?;
            anyhow::ensure!(
                pending.rows_affected() == 1,
                "missing private search source"
            );
        }
        sqlx::query!(
            r#"
            UPDATE "Document"
            SET uploaded = TRUE, "contentState" = 'ready', "updatedAt" = NOW()
            WHERE id = $1
            "#,
            self.id,
        )
        .execute(self.tx.as_mut())
        .await?;
        Ok(())
    }

    async fn trash(&mut self) -> anyhow::Result<()> {
        super::trash::trash_document(&mut self.tx, &self.id).await?;
        Ok(())
    }

    async fn commit(self) -> anyhow::Result<()> {
        Ok(self.tx.commit().await?)
    }
}
