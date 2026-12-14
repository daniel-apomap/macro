//! Lease work from the primary database; reconstruct keys from publication facts.

use model_owner::Owner;
use s3_key::{build_cloud_storage_bucket_document_key, build_docx_to_pdf_converted_document_key};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use documents_core::{
    private_file::WrittenVersion,
    private_search_text::{
        PrivateSearchPdf, PrivateSearchTextJob, PrivateSearchTextQueue, SearchTextOutcome,
    },
};

/// Canonical bucket identity shared by the publisher and search worker.
#[derive(Clone)]
pub struct PrivateFileStore {
    /// Validated HTTPS object store origin.
    pub origin: String,
    /// Private document bucket.
    pub bucket: String,
}

/// Lease and complete jobs only for the configured private store.
pub struct PgPrivateSearchText {
    pool: PgPool,
    store: PrivateFileStore,
}

impl PgPrivateSearchText {
    /// Match the store identity used by the upload publisher.
    pub fn new(pool: PgPool, store: PrivateFileStore) -> Self {
        Self { pool, store }
    }

    async fn transaction(&self) -> anyhow::Result<Transaction<'static, Postgres>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '2s'")
            .execute(tx.as_mut())
            .await?;
        Ok(tx)
    }
}

impl PrivateSearchTextQueue for PgPrivateSearchText {
    async fn claim(&self) -> anyhow::Result<Option<PrivateSearchTextJob>> {
        let mut tx = self.transaction().await?;
        let row = sqlx::query_file!(
            "src/pg_private_search_text/claim.sql",
            self.store.origin,
            self.store.bucket,
        )
        .fetch_optional(tx.as_mut())
        .await?;
        tx.commit().await?;
        let Some(row) = row else {
            return Ok(None);
        };
        let source = (|| {
            if Uuid::parse_str(&row.document_id).ok()?.to_string() != row.document_id
                || row.document_version? <= 0
            {
                return None;
            }
            let user_id = row.user_id.as_deref()?;
            let owner = Owner::from_principal_str(user_id).ok()?;
            if !matches!(&owner, Owner::User(_)) || user_id.contains(['/', '\\']) {
                return None;
            }
            let (key, sha) = match row.file_type.as_deref()? {
                "pdf" => (
                    build_cloud_storage_bucket_document_key(
                        &owner,
                        &row.document_id,
                        row.document_version?,
                    ),
                    Some(row.sha?),
                ),
                "docx" | "pptx" => (
                    build_docx_to_pdf_converted_document_key(&owner, &row.document_id),
                    None,
                ),
                _ => return None,
            };
            Some(PrivateSearchPdf {
                object: WrittenVersion {
                    key,
                    version_id: row.object_version?,
                },
                sha,
            })
        })();
        Ok(Some(PrivateSearchTextJob {
            document_id: row.document_id,
            lease_id: row.lease_id,
            source,
        }))
    }

    async fn finish(
        &self,
        job: &PrivateSearchTextJob,
        outcome: SearchTextOutcome<'_>,
    ) -> anyhow::Result<()> {
        let (retry, body) = match outcome {
            SearchTextOutcome::Indexed(body) => (false, Some(body)),
            SearchTextOutcome::NoText => (false, None),
            SearchTextOutcome::Retry => (true, None),
        };
        let mut tx = self.transaction().await?;
        let outcome = sqlx::query_file_scalar!(
            "src/pg_private_search_text/finish.sql",
            job.document_id,
            job.lease_id,
            retry,
            body,
        )
        .fetch_optional(tx.as_mut())
        .await?;
        tx.commit().await?;
        let outcome = outcome.as_deref().unwrap_or("lease_lost");
        if outcome == "retry" {
            tracing::warn!(outcome, "private Drive search extraction will retry");
        } else {
            tracing::debug!(outcome, "private Drive search extraction finished");
        }
        Ok(())
    }
}
