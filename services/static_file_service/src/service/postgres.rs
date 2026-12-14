//! File metadata in MacroDB (`workspace_static_files.files`), for
//! installations without DynamoDB. Same operations and results as
//! [`super::dynamodb::client::DynamodbClient`].

use super::cleanup::UploadReservations;
use super::dynamodb::model::{DeleteError, MetadataObject};
use super::private_reads::{FileAudience, Purpose, ReadRecord, ReadRepository};
use anyhow::{Context, Result};
use chrono::{DateTime, Utc};
use entity_access_core::models::EntityType;
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

#[cfg(test)]
mod test;

#[derive(Debug, Clone)]
pub struct PgMetadataClient {
    pool: PgPool,
}

/// A reservation an upload may still fill.
#[derive(Debug)]
pub struct PendingUpload {
    pub owner_id: String,
    pub content_type: String,
    pub content_length: Option<i64>,
    pub s3_key: String,
    /// Set once bytes are stored; a retry must send the same bytes.
    pub sha256: Option<Vec<u8>>,
    pub created_at: DateTime<Utc>,
    pub purpose: Option<String>,
    pub profile_subject: Option<Uuid>,
}

struct Row {
    file_id: Uuid,
    owner_id: String,
    content_type: String,
    file_name: String,
    extension_data: Option<serde_json::Value>,
    s3_key: String,
    is_uploaded: bool,
    last_accessed: DateTime<Utc>,
}

impl From<Row> for MetadataObject {
    fn from(row: Row) -> Self {
        Self {
            file_id: row.file_id.to_string(),
            owner_id: row.owner_id,
            content_type: row.content_type,
            is_uploaded: row.is_uploaded,
            last_accessed: row.last_accessed,
            extension_data: row.extension_data,
            file_name: row.file_name,
            s3_key: row.s3_key,
        }
    }
}

/// File ids are UUIDs here. Anything else names no file, as an unknown
/// DynamoDB key does.
fn parse_ids<'a>(ids: impl IntoIterator<Item = &'a str>) -> Vec<Uuid> {
    ids.into_iter()
        .filter_map(|id| Uuid::parse_str(id).ok())
        .collect()
}

impl PgMetadataClient {
    pub fn new(pool: PgPool) -> Self {
        Self { pool }
    }

    #[tracing::instrument(skip_all, fields(file_id = %metadata.file_id), err)]
    pub async fn put_metadata(
        &self,
        metadata: MetadataObject,
        content_length: Option<u64>,
        purpose: Purpose,
    ) -> Result<()> {
        let file_id = Uuid::parse_str(&metadata.file_id).context("file id is not a uuid")?;
        let content_length = content_length
            .map(i64::try_from)
            .transpose()
            .context("content length is out of range")?;

        sqlx::query!(
            r#"
            INSERT INTO workspace_static_files.files
                (file_id, owner_id, content_type, file_name, extension_data, s3_key,
                 content_length, last_accessed, purpose, profile_subject)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
            "#,
            file_id,
            metadata.owner_id,
            metadata.content_type,
            metadata.file_name,
            metadata.extension_data,
            metadata.s3_key,
            content_length,
            metadata.last_accessed,
            purpose.as_str(),
            purpose.profile_subject(),
        )
        .execute(&self.pool)
        .await
        .context("failed to insert file metadata")?;
        Ok(())
    }

    #[tracing::instrument(skip(self), err)]
    pub async fn get_metadata(&self, id: &str) -> Result<Option<MetadataObject>> {
        let Ok(file_id) = Uuid::parse_str(id) else {
            return Ok(None);
        };

        let row = sqlx::query_as!(
            Row,
            r#"
            SELECT file_id, owner_id, content_type, file_name, extension_data, s3_key,
                   is_uploaded, last_accessed
            FROM workspace_static_files.files
            WHERE file_id = $1
            "#,
            file_id,
        )
        .fetch_optional(&self.pool)
        .await
        .context("failed to read file metadata")?;
        Ok(row.map(MetadataObject::from))
    }

    /// Deleting a missing row succeeds, as a DynamoDB delete does.
    #[tracing::instrument(skip(self))]
    pub async fn delete_metadata(&self, id: &str) -> Result<(), DeleteError> {
        let Ok(file_id) = Uuid::parse_str(id) else {
            return Ok(());
        };

        sqlx::query!(
            "DELETE FROM workspace_static_files.files WHERE file_id = $1",
            file_id,
        )
        .execute(&self.pool)
        .await
        .map_err(|e| DeleteError::Other(e.to_string()))?;
        Ok(())
    }

    #[tracing::instrument(skip(self), fields(count = file_ids.len()), err)]
    pub async fn bulk_get_metadata(
        &self,
        file_ids: &[String],
    ) -> Result<HashMap<String, MetadataObject>> {
        let ids = parse_ids(file_ids.iter().map(String::as_str));
        if ids.is_empty() {
            return Ok(HashMap::new());
        }

        let rows = sqlx::query_as!(
            Row,
            r#"
            SELECT file_id, owner_id, content_type, file_name, extension_data, s3_key,
                   is_uploaded, last_accessed
            FROM workspace_static_files.files
            WHERE file_id = ANY($1)
            "#,
            &ids,
        )
        .fetch_all(&self.pool)
        .await
        .context("failed to read file metadata")?;

        Ok(rows
            .into_iter()
            .map(|row| {
                let metadata = MetadataObject::from(row);
                (metadata.file_id.clone(), metadata)
            })
            .collect())
    }

    /// One result per id, in order. The ids are deleted in one statement, so
    /// they all succeed or all fail.
    #[tracing::instrument(skip(self), fields(count = file_ids.len()))]
    pub async fn bulk_delete_metadata(&self, file_ids: &[&str]) -> Vec<Result<(), DeleteError>> {
        let ids = parse_ids(file_ids.iter().copied());
        let deleted = sqlx::query!(
            "DELETE FROM workspace_static_files.files WHERE file_id = ANY($1)",
            &ids,
        )
        .execute(&self.pool)
        .await;

        file_ids
            .iter()
            .map(|_| match &deleted {
                Ok(_) => Ok(()),
                Err(e) => Err(DeleteError::Other(e.to_string())),
            })
            .collect()
    }

    /// Uploaded files remain retryable. A cleanup claim closes a reservation.
    #[tracing::instrument(skip(self), err)]
    pub async fn pending_upload(&self, id: Uuid) -> Result<Option<PendingUpload>> {
        sqlx::query_as!(
            PendingUpload,
            r#"
            SELECT owner_id, content_type, content_length, s3_key, sha256, created_at,
                   purpose, profile_subject
            FROM workspace_static_files.files
            WHERE file_id = $1 AND cleanup_claimed_at IS NULL
            "#,
            id,
        )
        .fetch_optional(&self.pool)
        .await
        .context("failed to read file reservation")
    }

    /// Records that the object holds bytes with this digest. Repeating it with
    /// the same digest succeeds again. False when the reservation is gone,
    /// claimed for cleanup or already holds different bytes.
    #[tracing::instrument(skip(self, sha256), err)]
    pub async fn mark_uploaded(&self, id: Uuid, sha256: &[u8]) -> Result<bool> {
        let updated = sqlx::query!(
            r#"
            UPDATE workspace_static_files.files
            SET is_uploaded = true, sha256 = $2
            WHERE file_id = $1 AND cleanup_claimed_at IS NULL
              AND (sha256 IS NULL OR sha256 = $2)
            "#,
            id,
            sha256,
        )
        .execute(&self.pool)
        .await
        .context("failed to mark file uploaded")?;
        Ok(updated.rows_affected() == 1)
    }
}

impl UploadReservations for PgMetadataClient {
    async fn claim_abandoned(&self) -> Result<Vec<Uuid>> {
        sqlx::query_file_scalar!("src/service/postgres/claim_abandoned.sql")
            .fetch_all(&self.pool)
            .await
            .context("failed to claim abandoned uploads")
    }

    #[tracing::instrument(skip_all, err)]
    async fn finish_cleanup(&self, deleted: &[Uuid]) -> Result<()> {
        sqlx::query!(
            r#"
            DELETE FROM workspace_static_files.files
            WHERE file_id = ANY($1) AND cleanup_claimed_at IS NOT NULL
              AND NOT is_uploaded AND sha256 IS NULL
              AND source_kind IS NULL AND source_id IS NULL
            "#,
            deleted,
        )
        .execute(&self.pool)
        .await
        .context("failed to remove abandoned reservations")?;
        Ok(())
    }
}

pub struct PgReadRepository {
    pool: PgPool,
    public_url: String,
}

impl PgReadRepository {
    pub fn new(pool: PgPool, public_url: &str) -> Self {
        Self {
            pool,
            public_url: public_url.trim_end_matches('/').to_owned(),
        }
    }

    /// Do not start a private service without the write-side source binding.
    pub async fn require_binding_triggers(&self) -> Result<()> {
        let enabled = sqlx::query_scalar!(
            r#"
            SELECT count(*) AS "enabled!"
            FROM pg_catalog.pg_trigger
            WHERE tgenabled IN ('O', 'A') AND (tgrelid, tgname) IN (
                ('public.comms_attachments'::regclass, 'workspace_static_message_file'),
                ('public."ChatAttachment"'::regclass, 'workspace_static_legacy_chat_file'),
                ('public.comms_channels'::regclass, 'workspace_static_channel_picture')
            )
            "#,
        )
        .fetch_one(&self.pool)
        .await?;
        anyhow::ensure!(enabled == 3, "static file binding triggers are not enabled");
        Ok(())
    }
}

impl ReadRepository for PgReadRepository {
    #[tracing::instrument(skip(self), err)]
    async fn read_record(&self, id: Uuid) -> Result<Option<ReadRecord>> {
        let row = sqlx::query_file!("src/service/postgres/read_record.sql", id, self.public_url,)
            .fetch_optional(&self.pool)
            .await
            .context("failed to read the static file and its source")?;
        Ok(row.map(|row| {
            let audience = match (
                row.purpose.as_deref(),
                row.source_kind.as_deref(),
                row.parent_kind.as_deref(),
                row.parent_id,
            ) {
                (Some("profile_picture"), None, None, None)
                    if row.current_picture == Some(true) =>
                {
                    FileAudience::CurrentProfilePicture
                }
                (Some("profile_picture"), None, None, None) => row.profile_subject.map_or(
                    FileAudience::Nobody,
                    FileAudience::UnpublishedProfilePicture,
                ),
                (Some("private"), None, None, None) if row.unattached => FileAudience::Uploader,
                (Some("private"), Some(_), Some("channel"), Some(id)) => {
                    FileAudience::Parent(EntityType::Channel, id)
                }
                (Some("private"), Some(_), Some("document"), Some(id)) => {
                    FileAudience::Parent(EntityType::Document, id)
                }
                (Some("private"), Some(_), Some("chat"), Some(id)) => {
                    FileAudience::Parent(EntityType::Chat, id)
                }
                _ => FileAudience::Nobody,
            };
            ReadRecord {
                audience,
                metadata: Row {
                    file_id: row.file_id,
                    owner_id: row.owner_id,
                    content_type: row.content_type,
                    file_name: row.file_name,
                    extension_data: row.extension_data,
                    s3_key: row.s3_key,
                    is_uploaded: row.is_uploaded,
                    last_accessed: row.last_accessed,
                }
                .into(),
            }
        }))
    }
}
