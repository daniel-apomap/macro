//! Publish verified, session-bound Drive uploads to the canonical document bucket.

use std::sync::Arc;

use bytes::Bytes;
use entity_access_core::{
    models::{
        EditAccessLevel, EntityAccessAuth, EntityAccessReceipt, EntityType, OwnerAccessLevel,
    },
    ports::EntityAccessService,
};
use futures::future::BoxFuture;
use macro_user_id::user_id::MacroUserIdStr;
use shared_types::document::{DocumentBasic, FileType};
use s3_key::{build_cloud_storage_bucket_document_key, build_docx_to_pdf_converted_document_key};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{
    content::{DocumentContent, DocumentContentLocation, DocumentContentState},
    models::{DocumentError, NewDocument},
    pdf_read::{PDF_MEDIA_TYPE, is_pdf_header, private_original_media_type},
};

#[cfg(test)]
mod test;

/// Both limits apply independently of browser and gateway limits.
pub const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024;
/// Maximum size of a converted preview.
pub const MAX_PREVIEW_BYTES: usize = 32 * 1024 * 1024;

/// Formats supported by private Drive uploads.
#[derive(Clone, Copy, Debug, Eq, PartialEq, serde::Serialize, serde::Deserialize)]
pub enum PrivateFileType {
    /// An original PDF. The server does not run a PDF parser.
    Pdf,
    /// Word Open XML. A separate sandbox produces the PDF preview.
    Docx,
    /// PowerPoint Open XML. A separate sandbox produces the PDF preview.
    Pptx,
    /// Original image displayed by the upstream Image block.
    Image(super::raster_image::RasterImage),
}

impl PrivateFileType {
    /// Resolve from the canonical document type, not a supplied MIME string.
    pub fn from_file_type(file_type: Option<FileType>) -> Option<Self> {
        match file_type {
            Some(FileType::Pdf) => Some(Self::Pdf),
            Some(FileType::Docx) => Some(Self::Docx),
            Some(FileType::Pptx) => Some(Self::Pptx),
            image => image
                .and_then(super::raster_image::RasterImage::from_file_type)
                .map(Self::Image),
        }
    }

    /// The media type the upstream upload client sends.
    pub fn media_type(self) -> &'static str {
        private_original_media_type(self.file_type())
    }

    /// The canonical format persisted in the document record.
    pub fn file_type(self) -> FileType {
        match self {
            Self::Pdf => FileType::Pdf,
            Self::Docx => FileType::Docx,
            Self::Pptx => FileType::Pptx,
            Self::Image(image) => image.file_type(),
        }
    }

    /// What Drive receives from `location_v3` once the upload is ready.
    pub fn location(self) -> DocumentContentLocation {
        match self {
            Self::Pdf | Self::Image(_) => DocumentContentLocation::ObjectStorage,
            Self::Docx | Self::Pptx => DocumentContentLocation::ConvertedPdf,
        }
    }

    /// Whether to convert before storing the original and a rendition.
    pub fn needs_preview(self) -> bool {
        self.location() == DocumentContentLocation::ConvertedPdf
    }
}

/// A document creation request checked against the configured upload capability.
pub struct PrivateFileReservation {
    document: NewDocument,
    kind: PrivateFileType,
}

impl PrivateFileReservation {
    /// The format to bind to the upload ticket.
    pub fn kind(&self) -> PrivateFileType {
        self.kind
    }

    pub(super) fn into_document(self) -> NewDocument {
        self.document
    }
}

/// The checked contents of a short-lived upload ticket. It cannot authorize a write.
#[derive(serde::Serialize, serde::Deserialize)]
pub struct UploadIntent {
    /// Server-assigned document ID.
    pub document_id: Uuid,
    /// The initial DocumentInstance (PDF) or DocumentBom (DOCX).
    pub version: i64,
    /// Original bytes' SHA-256, including for DOCX whose BOM has no SHA column.
    pub sha: String,
    /// Format selected by document creation.
    pub kind: PrivateFileType,
}

/// A private upload could not be published.
#[derive(Debug, thiserror::Error)]
pub enum PrivateUploadError {
    /// The current actor may not publish bytes for this document or folder.
    #[error("upload not allowed")]
    Forbidden,
    /// The document was deleted, moved, or no longer matches the reservation.
    #[error("upload reservation is no longer current")]
    Stale,
    /// The submitted file did not match the reservation or declared format.
    #[error("invalid file bytes or checksum")]
    Invalid,
    /// The uploaded body exceeds the size limit.
    #[error("file exceeds the private upload size limit")]
    TooLarge,
    /// The converter rejected an unsupported or invalid Office file.
    #[error("could not convert this Office file")]
    Rejected,
    /// The installation has no converter for new Office uploads.
    #[error("Office uploads are disabled on this workspace. Upload a PDF instead.")]
    ConversionDisabled,
    /// Storage, conversion, or metadata is temporarily unavailable.
    #[error("private upload unavailable")]
    Unavailable,
}

/// A lock on the current document, held only during object writes and publication.
pub trait PrivateUploadPublication: Send {
    /// The persisted lifecycle state under the lock.
    fn state(&self) -> DocumentContentState;
    /// Write readiness and any search receipt for these exact versions. Do not commit yet.
    fn mark_ready(
        &mut self,
        original: &WrittenVersion,
        preview: Option<&WrittenVersion>,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;
    /// Trash a pending upload using the canonical document lifecycle.
    fn trash(&mut self) -> impl Future<Output = anyhow::Result<()>> + Send;
    /// Commit the write. On an indeterminate outcome, do not delete objects.
    fn commit(self) -> impl Future<Output = anyhow::Result<()>> + Send;
}

/// Serialize changes to a reservation with moves, trash and other uploads.
pub trait PrivateUploadRepo: Send + Sync + 'static {
    /// Read persisted upload readiness without acquiring a publication lock.
    fn content(
        &self,
        document_id: &str,
    ) -> impl Future<Output = anyhow::Result<Option<DocumentContent>>> + Send;

    /// Lock exactly this live reservation, or `None` if it no longer matches.
    fn lock_publication(
        &self,
        document: &DocumentBasic,
        intent: &UploadIntent,
    ) -> impl Future<Output = anyhow::Result<Option<impl PrivateUploadPublication>>> + Send;
}

/// A successful write to a versioned object store, safe to compensate by version.
pub struct WrittenVersion {
    /// Canonical object key.
    pub key: String,
    /// Exact version returned by the store, never absent or `null`.
    pub version_id: String,
}

/// Store bytes only after validation and conversion.
pub trait PrivateUploadObjects: RemovePrivateObjectVersion {
    /// Write validated bytes to the private canonical bucket.
    fn write(
        &self,
        key: String,
        media_type: &'static str,
        bytes: Bytes,
    ) -> impl Future<Output = anyhow::Result<WrittenVersion>> + Send;
}

/// Remove a recorded private object version without being able to write files.
pub trait RemovePrivateObjectVersion: Send + Sync + 'static {
    /// Delete this version only. If it is already gone, succeed.
    fn remove_version(
        &self,
        version: &WrittenVersion,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;
}

/// Trusted transport to a separate, credential-free sandbox.
pub trait PrivateOfficeConverter: Send + Sync + 'static {
    /// Render the reserved Office format as PDF.
    fn to_pdf(
        &self,
        kind: PrivateFileType,
        bytes: Bytes,
    ) -> impl Future<Output = Result<Bytes, PrivateUploadError>> + Send;
}

/// Browser reservation, upload, and cancellation.
pub trait PrivateFileUploads: Send + Sync + 'static {
    /// Check the request before creating a pending document.
    fn prepare_reservation(
        &self,
        document: NewDocument,
    ) -> Result<PrivateFileReservation, DocumentError>;

    /// Validate identity, intent and bytes before publishing.
    fn upload(
        &self,
        access: EntityAccessReceipt<OwnerAccessLevel>,
        document: DocumentBasic,
        intent: UploadIntent,
        checksum: [u8; 32],
        bytes: Bytes,
    ) -> BoxFuture<'_, Result<(), PrivateUploadError>>;

    /// Cancel only a still-pending upload. A successful PUT cannot be undone here.
    fn cancel(
        &self,
        access: EntityAccessReceipt<OwnerAccessLevel>,
        document: DocumentBasic,
        intent: UploadIntent,
    ) -> BoxFuture<'_, Result<(), PrivateUploadError>>;
}

/// Completes an upstream document upload without cloud notifications or a job WebSocket.
pub struct PrivateFileUploadService<R, O, C, A> {
    repo: R,
    objects: O,
    converter: Option<C>,
    access: Arc<A>,
}

impl<
    R: PrivateUploadRepo,
    O: PrivateUploadObjects,
    C: PrivateOfficeConverter,
    A: EntityAccessService,
> PrivateFileUploadService<R, O, C, A>
{
    /// Use primary repositories. Without a converter, admit only PDF and raster uploads.
    pub fn new(repo: R, objects: O, converter: Option<C>, access: Arc<A>) -> Self {
        Self {
            repo,
            objects,
            converter,
            access,
        }
    }

    async fn check_folder(
        &self,
        document: &DocumentBasic,
        owner: &MacroUserIdStr<'static>,
    ) -> Result<(), PrivateUploadError> {
        if let Some(project_id) = &document.project_id {
            self.access
                .generate_entity_access_receipt::<EditAccessLevel>(
                    owner,
                    None,
                    project_id,
                    EntityType::Project,
                )
                .await
                .map_err(|_| PrivateUploadError::Forbidden)?;
        }
        Ok(())
    }

    #[tracing::instrument(name = "private_file.publish", skip_all, fields(document_id = %intent.document_id), err(level = "debug"))]
    async fn publish(
        &self,
        document: &DocumentBasic,
        intent: &UploadIntent,
        owner: &MacroUserIdStr<'static>,
        bytes: Bytes,
        preview: Option<Bytes>,
    ) -> Result<(), PrivateUploadError> {
        let mut locked = self
            .repo
            .lock_publication(document, intent)
            .await
            .map_err(|_| PrivateUploadError::Unavailable)?
            .ok_or(PrivateUploadError::Stale)?;
        match locked.state() {
            DocumentContentState::Ready => return Ok(()),
            DocumentContentState::Pending => {}
            DocumentContentState::Unknown | DocumentContentState::Failed => {
                return Err(PrivateUploadError::Stale);
            }
        }

        let id = &document.document_id;
        let original_key =
            build_cloud_storage_bucket_document_key(&document.owner, id, intent.version);
        let original = self
            .objects
            .write(original_key, intent.kind.media_type(), bytes)
            .await
            .map_err(|_| PrivateUploadError::Unavailable)?;
        let preview = if let Some(bytes) = preview {
            let key = build_docx_to_pdf_converted_document_key(&document.owner, id);
            match self.objects.write(key, PDF_MEDIA_TYPE, bytes).await {
                Ok(written) => Some(written),
                Err(_) => {
                    self.compensate(&original).await;
                    return Err(PrivateUploadError::Unavailable);
                }
            }
        } else {
            None
        };

        let ready = async {
            // Check again after the slow work, while the locked reservation
            // still names the same live folder.
            self.check_folder(document, owner).await?;
            locked
                .mark_ready(&original, preview.as_ref())
                .await
                .map_err(|_| PrivateUploadError::Unavailable)
        }
        .await;
        if let Err(error) = ready {
            if let Some(preview) = preview {
                self.compensate(&preview).await;
            }
            self.compensate(&original).await;
            return Err(error);
        }

        // A failed COMMIT can mean its acknowledgement was lost. Keep the
        // bytes in that case. A retry under the lock sees the committed state.
        locked
            .commit()
            .await
            .map_err(|_| PrivateUploadError::Unavailable)
    }

    async fn compensate(&self, version: &WrittenVersion) {
        if self.objects.remove_version(version).await.is_err() {
            tracing::warn!("could not retire an uncommitted private upload version");
        }
    }
}

impl<
    R: PrivateUploadRepo,
    O: PrivateUploadObjects,
    C: PrivateOfficeConverter,
    A: EntityAccessService,
> PrivateFileUploads for PrivateFileUploadService<R, O, C, A>
{
    fn prepare_reservation(
        &self,
        document: NewDocument,
    ) -> Result<PrivateFileReservation, DocumentError> {
        let kind = PrivateFileType::from_file_type(document.file_type).ok_or_else(|| {
            DocumentError::BadRequest("unsupported private Drive file type".into())
        })?;
        if kind.needs_preview() && self.converter.is_none() {
            return Err(DocumentError::BadRequest(
                PrivateUploadError::ConversionDisabled.to_string(),
            ));
        }
        if document.id.is_some()
            || document.created_at.is_some()
            || document.updated_at.is_some()
            || document.team_id.is_some()
            || document.share_with_team
            || document.sub_type.is_some()
            || document.sha.len() != 64
            || !document.sha.bytes().all(|c| c.is_ascii_hexdigit())
        {
            return Err(DocumentError::BadRequest(
                "invalid private file reservation".into(),
            ));
        }
        Ok(PrivateFileReservation { document, kind })
    }

    fn upload(
        &self,
        access: EntityAccessReceipt<OwnerAccessLevel>,
        document: DocumentBasic,
        intent: UploadIntent,
        checksum: [u8; 32],
        bytes: Bytes,
    ) -> BoxFuture<'_, Result<(), PrivateUploadError>> {
        Box::pin(async move {
            let owner = check_intent(&access, &document, &intent)?;
            verify_upload_bytes(&intent, checksum, &bytes)?;
            self.check_folder(&document, owner).await?;
            let content = self
                .repo
                .content(&document.document_id)
                .await
                .map_err(|_| PrivateUploadError::Unavailable)?;
            let preview = match content {
                Some(content) if content == DocumentContent::pending_at(intent.kind.location()) => {
                    if intent.kind.needs_preview() {
                        let converter = self
                            .converter
                            .as_ref()
                            .ok_or(PrivateUploadError::ConversionDisabled)?;
                        let preview = converter.to_pdf(intent.kind, bytes.clone()).await?;
                        if preview.len() > MAX_PREVIEW_BYTES || !looks_like_pdf(&preview) {
                            return Err(PrivateUploadError::Rejected);
                        }
                        Some(preview)
                    } else {
                        None
                    }
                }
                Some(content) if content == DocumentContent::ready(intent.kind.location()) => {
                    let locked = self
                        .repo
                        .lock_publication(&document, &intent)
                        .await
                        .map_err(|_| PrivateUploadError::Unavailable)?;
                    return match locked {
                        Some(locked) if locked.state() == DocumentContentState::Ready => Ok(()),
                        _ => Err(PrivateUploadError::Stale),
                    };
                }
                _ => return Err(PrivateUploadError::Stale),
            };
            self.publish(&document, &intent, owner, bytes, preview)
                .await
        })
    }

    fn cancel(
        &self,
        access: EntityAccessReceipt<OwnerAccessLevel>,
        document: DocumentBasic,
        intent: UploadIntent,
    ) -> BoxFuture<'_, Result<(), PrivateUploadError>> {
        Box::pin(async move {
            check_intent(&access, &document, &intent)?;
            let Some(mut locked) = self
                .repo
                .lock_publication(&document, &intent)
                .await
                .map_err(|_| PrivateUploadError::Unavailable)?
            else {
                return Ok(());
            };
            if locked.state() == DocumentContentState::Pending {
                locked
                    .trash()
                    .await
                    .map_err(|_| PrivateUploadError::Unavailable)?;
                locked
                    .commit()
                    .await
                    .map_err(|_| PrivateUploadError::Unavailable)?;
            }
            Ok(())
        })
    }
}

fn check_intent<'a>(
    access: &'a EntityAccessReceipt<OwnerAccessLevel>,
    document: &DocumentBasic,
    intent: &UploadIntent,
) -> Result<&'a MacroUserIdStr<'static>, PrivateUploadError> {
    let EntityAccessAuth::Authenticated(owner) = access.auth() else {
        return Err(PrivateUploadError::Forbidden);
    };
    if access.entity().entity_type != EntityType::Document
        || access.entity().entity_id != document.document_id
        || !document.owner.is_user(owner)
        || document.owner.principal_id().contains(['/', '\\'])
    {
        return Err(PrivateUploadError::Forbidden);
    }
    if intent.document_id.to_string() != document.document_id
        || document.deleted_at.is_some()
        || intent.version <= 0
        || document.try_file_type() != Some(intent.kind.file_type())
    {
        return Err(PrivateUploadError::Stale);
    }
    Ok(owner)
}

fn verify_upload_bytes(
    intent: &UploadIntent,
    checksum: [u8; 32],
    bytes: &[u8],
) -> Result<(), PrivateUploadError> {
    if bytes.len() > MAX_UPLOAD_BYTES {
        return Err(PrivateUploadError::TooLarge);
    }
    let digest = Sha256::digest(bytes);
    if digest[..] != checksum || !intent.sha.eq_ignore_ascii_case(&format!("{digest:x}")) {
        return Err(PrivateUploadError::Invalid);
    }
    match intent.kind {
        PrivateFileType::Pdf if looks_like_pdf(bytes) => Ok(()),
        // Do not decompress or parse Office documents in DSS.
        PrivateFileType::Docx | PrivateFileType::Pptx if bytes.starts_with(b"PK\x03\x04") => Ok(()),
        PrivateFileType::Image(image) if image.matches_header(bytes) => Ok(()),
        _ => Err(PrivateUploadError::Invalid),
    }
}

fn looks_like_pdf(bytes: &[u8]) -> bool {
    // Only a format check. PDF.js in the browser still treats bytes as untrusted.
    is_pdf_header(bytes) && bytes.trim_ascii_end().ends_with(b"%%EOF")
}
