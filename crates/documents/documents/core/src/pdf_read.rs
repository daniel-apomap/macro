//! Authenticated reads of finalized PDFs in the canonical document bucket.

use std::ops::RangeInclusive;

use bytes::Bytes;
use entity_access_core::models::{
    EntityAccessAuth, EntityAccessReceipt, EntityType, ViewAccessLevel,
};
use futures::{future::BoxFuture, stream::BoxStream};
use shared_types::document::{DocumentBasic, FileType};
use s3_key::{build_cloud_storage_bucket_document_key, build_docx_to_pdf_converted_document_key};
use uuid::Uuid;

use super::{
    content::{DocumentContent, DocumentContentLocation},
    ports::DocumentRepo,
    raster_image::RasterImage,
};

#[cfg(test)]
mod test;

/// The only media type served by the private PDF reader.
pub const PDF_MEDIA_TYPE: &str = "application/pdf";

/// Media type for Office presentations on the private upload and read paths.
/// The legacy presigned transport still uses the shared file type's XML MIME.
pub fn private_original_media_type(file_type: FileType) -> &'static str {
    match file_type {
        FileType::Pptx => {
            "application/vnd.openxmlformats-officedocument.presentationml.presentation"
        }
        _ => file_type.mime_type(),
    }
}

/// Size of the prefix checked without running a PDF parser.
pub const PDF_HEADER_LENGTH: usize = 9;

/// Whether `bytes` start with the PDF magic header.
pub fn is_pdf_header(bytes: &[u8]) -> bool {
    matches!(
        bytes.get(..PDF_HEADER_LENGTH),
        Some([
            b'%',
            b'P',
            b'D',
            b'F',
            b'-',
            b'1',
            b'.',
            b'0'..=b'7',
            b'\r' | b'\n'
        ]) | Some([
            b'%',
            b'P',
            b'D',
            b'F',
            b'-',
            b'2',
            b'.',
            b'0',
            b'\r' | b'\n'
        ])
    )
}

/// A single byte range. Multiple ranges are not supported.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PdfRange {
    /// Start offset, with an optional inclusive end.
    From(u64, Option<u64>),
    /// The last N bytes.
    Suffix(u64),
}

impl PdfRange {
    fn resolve(self, length: u64) -> Result<RangeInclusive<u64>, PdfReadError> {
        let last = length
            .checked_sub(1)
            .ok_or(PdfReadError::Unsatisfiable(length))?;
        match self {
            Self::From(start, end) => {
                let end = end.unwrap_or(last).min(last);
                if start > end {
                    return Err(PdfReadError::Unsatisfiable(length));
                }
                Ok(start..=end)
            }
            Self::Suffix(0) => Err(PdfReadError::Unsatisfiable(length)),
            Self::Suffix(count) => Ok(length.saturating_sub(count)..=last),
        }
    }
}

/// A PDF was not an eligible read, or one of its dependencies failed.
#[derive(Debug, thiserror::Error)]
pub enum PdfReadError {
    /// The reader requires an authenticated View receipt for this document.
    #[error("unauthorized")]
    Unauthorized,
    /// No live, ready PDF for the requested document and version.
    #[error("no ready PDF for this document version")]
    NotFound,
    /// A syntactically valid range could not be satisfied.
    #[error("range not satisfiable")]
    Unsatisfiable(u64),
    /// An object changed between validation and streaming.
    #[error("PDF changed during the read")]
    Changed,
    /// The canonical storage service did not return the required representation.
    #[error("PDF object storage unavailable")]
    Storage,
    /// Document metadata could not be read.
    #[error("could not read PDF metadata")]
    Metadata,
}

/// Document and current metadata revision selected by the PDF read policy.
pub struct PdfLocation {
    /// The document's canonical ID.
    pub document_id: Uuid,
    /// The current metadata revision, which need not have its own S3 object.
    pub version: i64,
    /// Whether the PDF is the original or a rendition of an Office file.
    pub content_location: DocumentContentLocation,
    /// When present, the Image block needs the original file rather than a PDF.
    pub original_image: Option<RasterImage>,
}

/// Properties of an object whose PDF header and media type have been checked.
pub struct PdfObject {
    /// Complete object length, even when the probe was a range.
    pub length: u64,
    /// Strong storage entity tag for conditional reads.
    pub etag: String,
}

/// Stream of document bytes. Dropping it cancels the storage read.
pub type PdfChunks = BoxStream<'static, Result<Bytes, anyhow::Error>>;

/// A verified PDF and its selected range, if any.
pub struct PdfDownload {
    /// Full object properties.
    pub object: PdfObject,
    /// The exact returned byte positions. `None` means the entire object.
    pub range: Option<RangeInclusive<u64>>,
    /// Bytes, omitted for a HEAD request.
    pub chunks: Option<PdfChunks>,
}

/// Direct reads from the configured document bucket, never a browser-supplied URL.
pub trait PdfObjectStore: Send + Sync + 'static {
    /// Check that the object exists and is a PDF. This must not buffer the whole file.
    fn inspect_pdf(
        &self,
        key: &str,
    ) -> impl Future<Output = Result<PdfObject, PdfReadError>> + Send;

    /// Open the validated representation, failing if it changed or the range differs.
    fn stream_pdf(
        &self,
        key: &str,
        object: &PdfObject,
        range: Option<&RangeInclusive<u64>>,
    ) -> impl Future<Output = Result<PdfChunks, PdfReadError>> + Send;

    /// Open original private upload bytes with the expected stored media type.
    fn stream_original(
        &self,
        _key: &str,
        _file_type: FileType,
    ) -> impl Future<Output = Result<(u64, PdfChunks), PdfReadError>> + Send {
        async { Err(PdfReadError::NotFound) }
    }
}

/// Optional private PDF capability mounted by the host.
pub trait PrivatePdfReads: Send + Sync {
    /// Resolve a location without issuing an object-storage credential.
    fn locate<'a>(
        &'a self,
        access: &'a EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        version: Option<i64>,
    ) -> BoxFuture<'a, Result<PdfLocation, PdfReadError>>;

    /// Recheck the location before opening bytes for a browser request.
    fn download<'a>(
        &'a self,
        access: &'a EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        version: i64,
        range: Option<PdfRange>,
        if_range: Option<&'a str>,
        head_only: bool,
    ) -> BoxFuture<'a, Result<PdfDownload, PdfReadError>>;

    /// Read an image or the original Office upload as an attachment, never a converted PDF.
    fn original<'a>(
        &'a self,
        access: &'a EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        version: i64,
    ) -> BoxFuture<'a, Result<(FileType, u64, PdfChunks), PdfReadError>>;
}

/// PDF reads backed by the owning document repository and bucket.
pub struct PrivatePdfService<R, O> {
    repo: R,
    objects: O,
    private_uploads: bool,
}

impl<R: DocumentRepo, O: PdfObjectStore> PrivatePdfService<R, O> {
    /// Use the primary repository so reads recheck current document state.
    pub fn new(repo: R, objects: O) -> Self {
        Self {
            repo,
            objects,
            private_uploads: false,
        }
    }

    /// Enable image and Office file reads for the private upload profile.
    pub fn with_private_uploads(mut self, enabled: bool) -> Self {
        self.private_uploads = enabled;
        self
    }

    #[tracing::instrument(skip_all, fields(document_id = %document.document_id, version), err(level = "debug"))]
    async fn resolve_keys(
        &self,
        access: &EntityAccessReceipt<ViewAccessLevel>,
        document: &DocumentBasic,
        version: Option<i64>,
    ) -> Result<(PdfLocation, String, Option<String>), PdfReadError> {
        let document_id = &document.document_id;
        if access.entity().entity_type != EntityType::Document
            || access.entity().entity_id != *document_id
            || !matches!(access.auth(), EntityAccessAuth::Authenticated(_))
        {
            return Err(PdfReadError::Unauthorized);
        }
        let id = Uuid::parse_str(document_id).map_err(|_| PdfReadError::NotFound)?;
        if document.deleted_at.is_some()
            || id.to_string() != *document_id
            || document.owner.principal_id().contains(['/', '\\'])
        {
            return Err(PdfReadError::NotFound);
        }
        let file_type = document.try_file_type();
        let original_image = file_type.and_then(RasterImage::from_file_type);
        let content_location = match file_type {
            Some(FileType::Pdf) => DocumentContentLocation::ObjectStorage,
            Some(FileType::Docx | FileType::Pptx) if self.private_uploads => {
                DocumentContentLocation::ConvertedPdf
            }
            _ if self.private_uploads && original_image.is_some() => {
                DocumentContentLocation::ObjectStorage
            }
            _ => return Err(PdfReadError::NotFound),
        };

        let content = self
            .repo
            .get_persisted_document_content(document_id)
            .await
            .map_err(|error| {
                tracing::error!(?error, "could not read PDF content state");
                PdfReadError::Metadata
            })?;
        if content != Some(DocumentContent::ready(content_location)) {
            return Err(PdfReadError::NotFound);
        }

        if file_type == Some(FileType::Docx) {
            // Private Word uploads have one immutable BOM revision; the writer
            // does not expose DOCX edits or serve per-BOM converted previews.
            let bom = self
                .repo
                .unedited_docx_version(document_id)
                .await
                .map_err(|_| PdfReadError::Metadata)?
                .ok_or(PdfReadError::NotFound)?;
            if bom <= 0 || version.is_some_and(|version| version != bom) {
                return Err(PdfReadError::NotFound);
            }
            return Ok((
                PdfLocation {
                    document_id: id,
                    version: bom,
                    content_location,
                    original_image: None,
                },
                build_docx_to_pdf_converted_document_key(&document.owner, document_id),
                Some(build_cloud_storage_bucket_document_key(
                    &document.owner,
                    document_id,
                    bom,
                )),
            ));
        }

        // Drive passes the latest metadata revision, which may contain only
        // modification data. Check it for staleness, not to select bytes.
        let (revision, _) = self
            .repo
            .get_latest_document_version_id(document_id)
            .await
            .map_err(|error| {
                tracing::error!(?error, "could not read PDF metadata revision");
                PdfReadError::Metadata
            })?;
        if revision <= 0 || version.is_some_and(|version| version != revision) {
            return Err(PdfReadError::NotFound);
        }

        // Use the same first stored version as hosted static-file delivery.
        let (static_version, _) = self
            .repo
            .get_document_version_id(document_id)
            .await
            .map_err(|error| {
                tracing::error!(?error, "could not read canonical PDF object version");
                PdfReadError::Metadata
            })?;
        if static_version <= 0
            || (content_location == DocumentContentLocation::ConvertedPdf
                && static_version != revision)
        {
            return Err(PdfReadError::NotFound);
        }
        let key =
            build_cloud_storage_bucket_document_key(&document.owner, document_id, static_version);
        let (key, original) = if content_location == DocumentContentLocation::ConvertedPdf {
            (
                build_docx_to_pdf_converted_document_key(&document.owner, document_id),
                Some(key),
            )
        } else {
            (key, None)
        };
        Ok((
            PdfLocation {
                document_id: id,
                version: revision,
                content_location,
                original_image,
            },
            key,
            original,
        ))
    }
}

impl<R: DocumentRepo, O: PdfObjectStore> PrivatePdfReads for PrivatePdfService<R, O> {
    fn locate<'a>(
        &'a self,
        access: &'a EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        version: Option<i64>,
    ) -> BoxFuture<'a, Result<PdfLocation, PdfReadError>> {
        Box::pin(async move {
            let (location, key, _) = self.resolve_keys(access, document, version).await?;
            if location.original_image.is_none() {
                self.objects.inspect_pdf(&key).await?;
            }
            Ok(location)
        })
    }

    fn download<'a>(
        &'a self,
        access: &'a EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        version: i64,
        range: Option<PdfRange>,
        if_range: Option<&'a str>,
        head_only: bool,
    ) -> BoxFuture<'a, Result<PdfDownload, PdfReadError>> {
        Box::pin(async move {
            let (location, key, _) = self.resolve_keys(access, document, Some(version)).await?;
            if location.original_image.is_some() {
                return Err(PdfReadError::NotFound);
            }
            let object = self.objects.inspect_pdf(&key).await?;
            // An If-Range mismatch requires the full current representation.
            let range = if !head_only && if_range.is_none_or(|tag| tag == object.etag) {
                range
                    .map(|range| range.resolve(object.length))
                    .transpose()?
            } else {
                None
            };
            let chunks = if head_only {
                None
            } else {
                Some(
                    self.objects
                        .stream_pdf(&key, &object, range.as_ref())
                        .await?,
                )
            };
            Ok(PdfDownload {
                object,
                range,
                chunks,
            })
        })
    }

    fn original<'a>(
        &'a self,
        access: &'a EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        version: i64,
    ) -> BoxFuture<'a, Result<(FileType, u64, PdfChunks), PdfReadError>> {
        Box::pin(async move {
            let (location, key, original) =
                self.resolve_keys(access, document, Some(version)).await?;
            let (kind, key) = match (location.original_image, original) {
                (Some(image), None) => (image.file_type(), key),
                (None, Some(source)) => (
                    document.try_file_type().ok_or(PdfReadError::NotFound)?,
                    source,
                ),
                _ => return Err(PdfReadError::NotFound),
            };
            let (length, bytes) = self.objects.stream_original(&key, kind).await?;
            Ok((kind, length, bytes))
        })
    }
}
