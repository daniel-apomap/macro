//! PostgreSQL adapter for project bulk-upload request state.

use anyhow::{Context, ensure};
use chrono::{DateTime, Utc};
use models_bulk_upload::{
    BulkUploadRequest, BulkUploadRequestDocuments, ProjectDocumentStatus, UploadFolderProgress,
};
use s3_key::BulkUploadStagingKey;
use sqlx::{PgPool, types::Json};
use uuid::Uuid;

use crate::domain::ports::BulkUploadRequestPort;

/// Stores bulk-upload requests and reads their extractor status from MacroDB.
#[derive(Clone, Debug)]
pub struct PgBulkUploadAdapter {
    pool: PgPool,
}

impl PgBulkUploadAdapter {
    /// Use the primary pool so status reads observe committed writes without replica lag.
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }
}

struct RequestRow {
    request_id: Uuid,
    user_id: String,
    name: Option<String>,
    parent_id: Option<String>,
    status: String,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
    completed_at: Option<DateTime<Utc>>,
    error_message: Option<String>,
    root_project_id: Option<String>,
    progress: Option<Json<UploadFolderProgress>>,
}

impl From<RequestRow> for BulkUploadRequest {
    fn from(row: RequestRow) -> Self {
        let request_id = row.request_id.to_string();
        let key = BulkUploadStagingKey::new(request_id.as_str()).to_key();

        Self {
            request_id,
            key,
            user_id: row.user_id,
            name: row.name,
            parent_id: row.parent_id,
            status: row.status.parse().unwrap_or_default(),
            created_at: row.created_at.to_rfc3339(),
            updated_at: row.updated_at.to_rfc3339(),
            completed_at: row.completed_at.map(|time| time.to_rfc3339()),
            error_message: row.error_message,
            root_project_id: row.root_project_id,
            progress: row.progress.map(|progress| progress.0),
        }
    }
}

// Paths and staging keys use the exact spelling emitted by create, as with
// the DynamoDB string key. A different spelling must not resolve to that row.
fn canonical_request_id(value: &str) -> Option<Uuid> {
    Uuid::parse_str(value)
        .ok()
        .filter(|id| id.hyphenated().encode_lower(&mut Uuid::encode_buffer()) == value)
}

impl BulkUploadRequestPort for PgBulkUploadAdapter {
    #[tracing::instrument(name = "folder_upload.request.create", skip_all, fields(request_id = %request_id), err)]
    async fn create_bulk_upload_request(
        &self,
        request_id: Uuid,
        user_id: &str,
        name: Option<&str>,
        parent_id: Option<&str>,
    ) -> anyhow::Result<BulkUploadRequest> {
        let inserted = sqlx::query_as!(
            RequestRow,
            r#"
            INSERT INTO bulk_upload_requests (request_id, user_id, name, parent_id)
            VALUES ($1, $2, $3, $4)
            ON CONFLICT (request_id) DO NOTHING
            RETURNING request_id, user_id, name, parent_id, status, created_at, updated_at,
                      completed_at, error_message, root_project_id,
                      progress AS "progress: Json<UploadFolderProgress>"
            "#,
            request_id,
            user_id,
            name,
            parent_id,
        )
        .fetch_optional(&self.pool)
        .await?;

        if let Some(row) = inserted {
            return Ok(row.into());
        }

        // A new statement can see a concurrent insert that won the conflict.
        // A retry must not reset extractor state or reuse another request.
        let existing = self
            .find_bulk_upload_request(&request_id.to_string())
            .await?
            .context("conflicting bulk upload request no longer exists")?;
        ensure!(
            existing.user_id == user_id
                && existing.name.as_deref() == name
                && existing.parent_id.as_deref() == parent_id,
            "bulk upload request id already exists with different metadata"
        );
        Ok(existing)
    }

    #[tracing::instrument(name = "folder_upload.request.find", skip_all, fields(request_id), err)]
    async fn find_bulk_upload_request(
        &self,
        upload_request_id: &str,
    ) -> anyhow::Result<Option<BulkUploadRequest>> {
        let Some(request_id) = canonical_request_id(upload_request_id) else {
            return Ok(None);
        };
        tracing::Span::current().record("request_id", tracing::field::display(request_id));

        let row = sqlx::query_as!(
            RequestRow,
            r#"
            SELECT request_id, user_id, name, parent_id, status, created_at, updated_at,
                   completed_at, error_message, root_project_id,
                   progress AS "progress: Json<UploadFolderProgress>"
            FROM bulk_upload_requests
            WHERE request_id = $1
            "#,
            request_id,
        )
        .fetch_optional(&self.pool)
        .await?;

        Ok(row.map(Into::into))
    }

    #[tracing::instrument(
        name = "folder_upload.request.documents",
        skip_all,
        fields(request_id),
        err
    )]
    async fn get_bulk_upload_document_statuses(
        &self,
        upload_request_id: &str,
    ) -> anyhow::Result<BulkUploadRequestDocuments> {
        let request_id =
            canonical_request_id(upload_request_id).context("invalid bulk upload request id")?;
        tracing::Span::current().record("request_id", tracing::field::display(request_id));

        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(&mut *tx)
            .await?;

        // A request without a registered root is not ready. A registered root
        // with no documents is valid. Read both in a single snapshot.
        let rows = sqlx::query!(
            r#"
            SELECT r.root_project_id AS "root_project_id!",
                   d.document_id AS "document_id?",
                   d.status AS "status?"
            FROM bulk_upload_requests r
            LEFT JOIN bulk_upload_request_documents d ON d.request_id = r.request_id
            WHERE r.request_id = $1 AND r.root_project_id IS NOT NULL
            ORDER BY d.document_id
            "#,
            request_id,
        )
        .fetch_all(&mut *tx)
        .await?;
        tx.commit().await?;

        let root_project_id = rows
            .first()
            .context("bulk upload request has no root project")?
            .root_project_id
            .clone();
        let documents = rows
            .into_iter()
            .filter_map(|row| {
                Some(ProjectDocumentStatus {
                    document_id: row.document_id?,
                    status: row
                        .status
                        .and_then(|status| status.parse().ok())
                        .unwrap_or_default(),
                })
            })
            .collect();

        Ok(BulkUploadRequestDocuments {
            root_project_id,
            documents,
        })
    }
}

#[cfg(test)]
mod test;
