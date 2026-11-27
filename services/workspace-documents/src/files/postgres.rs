use super::domain::{FileError, FileRepository, FileSummary, Reservation, StoredFile};
use sqlx::PgPool;
use uuid::Uuid;

pub struct PgFiles(pub PgPool);

impl FileRepository for PgFiles {
    #[tracing::instrument(skip_all, fields(folder_id = %folder), err)]
    async fn list(
        &self,
        folder: &str,
        before: Option<Uuid>,
        limit: i64,
    ) -> Result<Vec<FileSummary>, FileError> {
        sqlx::query_as!(
            FileSummary,
            "SELECT id, name, size FROM workspace_sync.folder_files
             WHERE folder_id = $1 AND object_version IS NOT NULL
               AND id < COALESCE($2, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
             ORDER BY id DESC LIMIT $3",
            folder,
            before,
            limit
        )
        .fetch_all(&self.0)
        .await
        .map_err(|_| FileError::Unavailable)
    }

    #[tracing::instrument(skip_all, fields(file_id = %r.id), err)]
    async fn reserve(&self, r: &Reservation<'_>) -> Result<Option<String>, FileError> {
        sqlx::query!(
            "INSERT INTO workspace_sync.folder_files (folder_id, id, user_id, name, size, sha256)
             VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (folder_id, id) DO NOTHING",
            r.folder,
            r.id,
            r.user,
            r.name,
            r.size,
            &r.sha256[..]
        )
        .execute(&self.0)
        .await
        .map_err(|_| FileError::Unavailable)?;

        // Use a fresh statement snapshot after a concurrent INSERT wins.
        sqlx::query_scalar!(
            "SELECT object_version FROM workspace_sync.folder_files
             WHERE folder_id = $1 AND id = $2 AND user_id = $3 AND name = $4 AND size = $5 AND sha256 = $6",
            r.folder, r.id, r.user, r.name, r.size, &r.sha256[..]
        )
        .fetch_optional(&self.0)
        .await
        .map_err(|_| FileError::Unavailable)?
        .ok_or(FileError::Conflict)
    }

    #[tracing::instrument(skip_all, fields(file_id = %r.id), err)]
    async fn publish(&self, r: &Reservation<'_>, version: &str) -> Result<(), FileError> {
        let result = sqlx::query!(
            "UPDATE workspace_sync.folder_files SET object_version = $3
             WHERE folder_id = $1 AND id = $2 AND (object_version IS NULL OR object_version = $3)",
            r.folder,
            r.id,
            version
        )
        .execute(&self.0)
        .await
        .map_err(|_| FileError::Unavailable)?;

        if result.rows_affected() != 1 {
            return Err(FileError::Conflict);
        }
        Ok(())
    }

    #[tracing::instrument(skip_all, fields(folder_id = %folder, file_id = %id), err)]
    async fn get(&self, folder: &str, id: Uuid) -> Result<StoredFile, FileError> {
        sqlx::query_as!(
            StoredFile,
            r#"SELECT name, size, sha256, object_version AS "version!"
               FROM workspace_sync.folder_files
               WHERE folder_id = $1 AND id = $2 AND object_version IS NOT NULL"#,
            folder,
            id
        )
        .fetch_optional(&self.0)
        .await
        .map_err(|_| FileError::Unavailable)?
        .ok_or(FileError::NotFound)
    }
}
