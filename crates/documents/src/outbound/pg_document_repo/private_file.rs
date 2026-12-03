use entity_registry::BotFacts;
use model::document::DocumentBasic;
use sqlx::{Postgres, Transaction};

use super::PgDocumentRepo;
use crate::domain::{
    content::{DocumentContent, DocumentContentState},
    ports::DocumentRepo,
    private_file::{PrivateUploadPublication, PrivateUploadRepo, UploadIntent},
};

struct Publication {
    tx: Transaction<'static, Postgres>,
    id: String,
    state: DocumentContentState,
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
        }))
    }
}

impl PrivateUploadPublication for Publication {
    fn state(&self) -> DocumentContentState {
        self.state
    }

    async fn mark_ready(&mut self) -> anyhow::Result<()> {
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
