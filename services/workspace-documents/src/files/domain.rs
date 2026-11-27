use entity_access::domain::models::{
    EditAccessLevel, EntityAccessReceipt, EntityType, RequiredPermission, ViewAccessLevel,
};
use serde::Serialize;
use sha2::{Digest, Sha256};
use uuid::Uuid;

#[cfg(test)]
mod test;

pub const MAX_FILE_BYTES: usize = 25 * 1024 * 1024;
pub const MAX_NAME_BYTES: usize = 240;
pub const DOWNLOAD_TYPE: &str = "application/octet-stream";
const PAGE_SIZE: usize = 40;

#[derive(Debug, thiserror::Error)]
pub enum FileError {
    #[error("an enrolled member's folder receipt is required")]
    Forbidden,
    #[error("invalid filename")]
    Name,
    #[error("invalid upload ID")]
    Id,
    #[error("file exceeds the upload limit")]
    Size,
    #[error("upload ID already belongs to a different upload")]
    Conflict,
    #[error("file not found")]
    NotFound,
    #[error("folder file storage is unavailable")]
    Unavailable,
    #[error("missing or incorrect pinned object version")]
    InvalidObject,
}

#[derive(Serialize)]
pub struct FileSummary {
    pub id: Uuid,
    pub name: String,
    pub size: i32,
}

#[derive(Serialize)]
pub struct FilePage {
    pub files: Vec<FileSummary>,
    pub next_cursor: Option<Uuid>,
    pub can_upload: bool,
    pub max_upload_bytes: usize,
}

pub struct Reservation<'a> {
    pub folder: &'a str,
    pub id: Uuid,
    pub user: &'a str,
    pub name: &'a str,
    pub size: i32,
    pub sha256: [u8; 32],
}

pub struct StoredFile {
    pub name: String,
    pub size: i32,
    pub sha256: Vec<u8>,
    pub version: String,
}

pub trait FileRepository: Sync {
    fn list(
        &self,
        folder: &str,
        before: Option<Uuid>,
        limit: i64,
    ) -> impl Future<Output = Result<Vec<FileSummary>, FileError>> + Send;

    fn reserve(
        &self,
        reservation: &Reservation<'_>,
    ) -> impl Future<Output = Result<Option<String>, FileError>> + Send;

    fn publish(
        &self,
        reservation: &Reservation<'_>,
        version: &str,
    ) -> impl Future<Output = Result<(), FileError>> + Send;

    fn get(
        &self,
        folder: &str,
        id: Uuid,
    ) -> impl Future<Output = Result<StoredFile, FileError>> + Send;
}

pub trait ObjectStore: Sync {
    fn put(
        &self,
        key: &str,
        reservation: &Reservation<'_>,
        bytes: Vec<u8>,
    ) -> impl Future<Output = Result<String, FileError>> + Send;

    fn get(
        &self,
        key: &str,
        version: &str,
        size: usize,
    ) -> impl Future<Output = Result<Vec<u8>, FileError>> + Send;
}

pub struct FileService<R, S> {
    repo: R,
    objects: S,
}

impl<R: FileRepository, S: ObjectStore> FileService<R, S> {
    pub fn new(repo: R, objects: S) -> Self {
        Self { repo, objects }
    }

    #[tracing::instrument(skip_all, fields(folder_id = %access.entity().entity_id), err)]
    pub async fn list(
        &self,
        access: EntityAccessReceipt<ViewAccessLevel>,
        before: Option<Uuid>,
    ) -> Result<FilePage, FileError> {
        let folder = folder_id(&access)?;
        let mut files = self.repo.list(folder, before, PAGE_SIZE as i64 + 1).await?;
        let next_cursor = if files.len() > PAGE_SIZE {
            files.truncate(PAGE_SIZE);
            files.last().map(|row| row.id)
        } else {
            None
        };

        Ok(FilePage {
            files,
            next_cursor,
            can_upload: access.entity_permission().satisfies::<EditAccessLevel>(),
            max_upload_bytes: MAX_FILE_BYTES,
        })
    }

    #[tracing::instrument(skip_all, fields(folder_id = %access.entity().entity_id, file_id = %id), err)]
    pub async fn upload(
        &self,
        access: EntityAccessReceipt<EditAccessLevel>,
        id: Uuid,
        name: String,
        bytes: Vec<u8>,
    ) -> Result<(), FileError> {
        let folder = folder_id(&access)?;
        validate_filename(&name)?;
        if id.get_version() != Some(uuid::Version::SortRand)
            || id.get_variant() != uuid::Variant::RFC4122
        {
            return Err(FileError::Id);
        }
        if bytes.len() > MAX_FILE_BYTES {
            return Err(FileError::Size);
        }
        let user = access
            .get_authenticated_user()
            .map_err(|_| FileError::Forbidden)?;
        let reservation = Reservation {
            folder,
            id,
            user: user.as_ref(),
            name: &name,
            size: i32::try_from(bytes.len()).map_err(|_| FileError::Size)?,
            sha256: Sha256::digest(&bytes).into(),
        };

        // A retry uses the same folder, member, name and bytes. An unfinished
        // reservation is invisible and permits recovery after a lost PUT reply.
        if self.repo.reserve(&reservation).await?.is_some() {
            return Ok(());
        }
        let key = object_key(folder, id);
        let version = self.objects.put(&key, &reservation, bytes).await?;
        if version.is_empty() || version == "null" {
            return Err(FileError::InvalidObject);
        }
        self.repo.publish(&reservation, &version).await
    }

    #[tracing::instrument(skip_all, fields(folder_id = %access.entity().entity_id, file_id = %id), err)]
    pub async fn download(
        &self,
        access: EntityAccessReceipt<ViewAccessLevel>,
        id: Uuid,
    ) -> Result<(String, Vec<u8>), FileError> {
        let folder = folder_id(&access)?;
        let file = self.repo.get(folder, id).await?;
        let size = usize::try_from(file.size).map_err(|_| FileError::InvalidObject)?;
        if size > MAX_FILE_BYTES {
            return Err(FileError::InvalidObject);
        }
        let bytes = self
            .objects
            .get(&object_key(folder, id), &file.version, size)
            .await?;
        let sha256: [u8; 32] = Sha256::digest(&bytes).into();
        if bytes.len() != size || sha256.as_slice() != file.sha256 {
            return Err(FileError::InvalidObject);
        }
        Ok((file.name, bytes))
    }
}

fn folder_id<T: RequiredPermission>(access: &EntityAccessReceipt<T>) -> Result<&str, FileError> {
    if access.entity().entity_type != EntityType::Project
        || access.get_authenticated_user().is_err()
    {
        return Err(FileError::Forbidden);
    }
    Ok(&access.entity().entity_id)
}

fn object_key(folder: &str, id: Uuid) -> String {
    format!("private-files/{folder}/{id}")
}

fn validate_filename(name: &str) -> Result<(), FileError> {
    if name.len() > MAX_NAME_BYTES
        || name.trim().is_empty()
        || matches!(name.trim(), "." | "..")
        || name.chars().any(|c| {
            c.is_control()
                || matches!(
                    c,
                    '/' | '\\' | '\u{061c}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}'
                        | '\u{2066}'..='\u{2069}'
                )
        })
    {
        return Err(FileError::Name);
    }
    Ok(())
}
