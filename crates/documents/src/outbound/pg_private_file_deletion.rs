//! Retire an eligible document and lease cleanup of only its recorded versions.

use anyhow::Context;
use macro_user_id::user_id::MacroUserIdStr;
use model_owner::Owner;
use s3_key::{build_cloud_storage_bucket_document_key, build_docx_to_pdf_converted_document_key};
use sqlx::PgPool;
use uuid::Uuid;

use crate::domain::{
    models::DocumentError,
    private_file::WrittenVersion,
    private_file_deletion::{
        PrivateFileCleanupJob, PrivateFileCleanupQueue, PrivateFileDeletionRepo,
    },
};

use super::pg_document_repo::PrivateFileStore;

#[cfg(test)]
mod test;

/// Primary MacroDB adapter for one configured private object store.
#[derive(Clone)]
pub struct PgPrivateFileDeletion {
    pool: PgPool,
    store: PrivateFileStore,
}

impl PgPrivateFileDeletion {
    /// Use the same store identity for publication and cleanup.
    pub fn new(pool: PgPool, store: PrivateFileStore) -> Self {
        Self { pool, store }
    }
}

impl PrivateFileDeletionRepo for PgPrivateFileDeletion {
    #[tracing::instrument(name = "private_file.delete_and_enqueue", skip_all, fields(%document_id), err)]
    async fn delete_and_enqueue(
        &self,
        document_id: Uuid,
        owner: &MacroUserIdStr<'_>,
    ) -> Result<Option<String>, DocumentError> {
        let id = document_id.to_string();
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(tx.as_mut())
            .await?;

        // Order deletion with readiness, restore, and any foreign-key writers.
        let doc = sqlx::query!(
            r#"SELECT owner, "projectId" AS project_id, "deletedAt" AS deleted_at
               FROM "Document" WHERE id = $1 FOR UPDATE"#,
            id,
        )
        .fetch_optional(tx.as_mut())
        .await?
        .ok_or_else(|| DocumentError::NotFound(id.clone()))?;
        if doc.owner != owner.as_ref() {
            return Err(DocumentError::Unauthorized);
        }
        if doc.deleted_at.is_none() {
            return Err(DocumentError::Conflict(
                "move the file to the Trash before permanently deleting it".into(),
            ));
        }

        let queued = sqlx::query_file!(
            "src/outbound/pg_private_file_deletion/enqueue.sql",
            id,
            owner.as_ref(),
            self.store.origin,
            self.store.bucket,
        )
        .execute(tx.as_mut())
        .await?;
        if queued.rows_affected() != 1 {
            return Err(entity_mutation::PermanentDeletionUnavailable.into());
        }

        sqlx::query_file!(
            "src/outbound/pg_private_file_deletion/delete_mentions.sql",
            id
        )
        .execute(tx.as_mut())
        .await?;
        sqlx::query_file!(
            "src/outbound/pg_private_file_deletion/delete_properties.sql",
            id
        )
        .execute(tx.as_mut())
        .await?;
        macro_db_client::document::delete_document_bulk_tsx(&mut tx, &[document_id]).await?;
        tx.commit().await?;
        Ok(doc.project_id)
    }
}

impl PrivateFileCleanupQueue for PgPrivateFileDeletion {
    async fn claim(&self) -> anyhow::Result<Option<PrivateFileCleanupJob>> {
        let Some(row) = sqlx::query_file!(
            "src/outbound/pg_private_file_deletion/claim.sql",
            self.store.origin,
            self.store.bucket,
        )
        .fetch_optional(&self.pool)
        .await?
        else {
            return Ok(None);
        };
        let document_id =
            Uuid::parse_str(&row.document_id).context("invalid queued document ID")?;
        anyhow::ensure!(
            !row.document_present,
            "queued document {document_id} is present again"
        );
        let owner = Owner::from_principal_str(&row.user_id)
            .map_err(|_| anyhow::anyhow!("invalid owner for queued document {document_id}"))?;
        anyhow::ensure!(
            matches!(&owner, Owner::User(_)) && !row.user_id.contains(['/', '\\']),
            "invalid owner for queued document {document_id}"
        );

        let mut versions = vec![WrittenVersion {
            key: build_cloud_storage_bucket_document_key(
                &owner,
                &row.document_id,
                row.document_version,
            ),
            version_id: row.original_version,
        }];
        if let Some(version_id) = row.preview_version {
            versions.push(WrittenVersion {
                key: build_docx_to_pdf_converted_document_key(&owner, &row.document_id),
                version_id,
            });
        }
        Ok(Some(PrivateFileCleanupJob {
            document_id,
            attempt: row.attempt,
            versions,
        }))
    }

    async fn acknowledge(&self, job: &PrivateFileCleanupJob) -> anyhow::Result<()> {
        sqlx::query!(
            r#"DELETE FROM private_drive_file_versions
               WHERE document_id = $1 AND attempt = $2 AND available_at IS NOT NULL"#,
            job.document_id.to_string(),
            job.attempt,
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}
