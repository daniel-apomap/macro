//! Lease work from the primary database; reconstruct keys from publication facts.

use model_owner::Owner;
use s3_key::{build_cloud_storage_bucket_document_key, build_docx_to_pdf_converted_document_key};
use sqlx::PgPool;
use uuid::Uuid;

use crate::domain::{
    private_file::WrittenVersion,
    private_search_text::{
        PrivateSearchPdf, PrivateSearchTextJob, PrivateSearchTextQueue, SearchTextOutcome,
    },
};

use super::pg_document_repo::PrivateFileStore;

#[cfg(test)]
mod test;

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
}

impl PrivateSearchTextQueue for PgPrivateSearchText {
    async fn claim(&self) -> anyhow::Result<Option<PrivateSearchTextJob>> {
        let Some(row) = sqlx::query_file!(
            "src/outbound/pg_private_search_text/claim.sql",
            self.store.origin,
            self.store.bucket,
        )
        .fetch_optional(&self.pool)
        .await?
        else {
            return Ok(None);
        };
        let source = (|| {
            Uuid::parse_str(&row.document_id).ok()?;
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
        let outcome = sqlx::query_file_scalar!(
            "src/outbound/pg_private_search_text/finish.sql",
            job.document_id,
            job.lease_id,
            retry,
            body,
        )
        .fetch_optional(&self.pool)
        .await?;
        let outcome = outcome.as_deref().unwrap_or("lease_lost");
        if outcome == "retry" {
            tracing::warn!(outcome, "private Drive search extraction will retry");
        } else {
            tracing::debug!(outcome, "private Drive search extraction finished");
        }
        Ok(())
    }
}
