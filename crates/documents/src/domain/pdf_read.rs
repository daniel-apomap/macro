//! Authenticated reads of finalized PDFs in the canonical document bucket.

use std::ops::RangeInclusive;

use bytes::Bytes;
use entity_access::domain::models::{
    EntityAccessAuth, EntityAccessReceipt, EntityType, ViewAccessLevel,
};
use futures::{future::BoxFuture, stream::BoxStream};
use model::document::{DocumentBasic, FileType};
use s3_key::build_cloud_storage_bucket_document_key;
use uuid::Uuid;

use super::{
    content::{DocumentContent, DocumentContentLocation},
    ports::DocumentRepo,
};

#[cfg(test)]
mod test;

/// The only media type served by the private PDF reader.
pub const PDF_MEDIA_TYPE: &str = "application/pdf";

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
}

/// PDF reads backed by the owning document repository and bucket.
pub struct PrivatePdfService<R, O> {
    repo: R,
    objects: O,
}

impl<R: DocumentRepo, O: PdfObjectStore> PrivatePdfService<R, O> {
    /// Use the primary repository so reads recheck current document state.
    pub fn new(repo: R, objects: O) -> Self {
        Self { repo, objects }
    }

    #[tracing::instrument(skip_all, fields(document_id = %document.document_id, version))]
    async fn resolve(
        &self,
        access: &EntityAccessReceipt<ViewAccessLevel>,
        document: &DocumentBasic,
        version: Option<i64>,
    ) -> Result<(PdfLocation, String, PdfObject), PdfReadError> {
        let document_id = &document.document_id;
        if access.entity().entity_type != EntityType::Document
            || access.entity().entity_id != *document_id
            || !matches!(access.auth(), EntityAccessAuth::Authenticated(_))
        {
            return Err(PdfReadError::Unauthorized);
        }
        let id = Uuid::parse_str(document_id).map_err(|_| PdfReadError::NotFound)?;
        if document.try_file_type() != Some(FileType::Pdf)
            || document.deleted_at.is_some()
            || id.to_string() != *document_id
            || document.owner.principal_id().contains(['/', '\\'])
        {
            return Err(PdfReadError::NotFound);
        }

        let content = self
            .repo
            .get_persisted_document_content(document_id)
            .await
            .map_err(|error| {
                tracing::error!(?error, "could not read PDF content state");
                PdfReadError::Metadata
            })?;
        if content
            != Some(DocumentContent::ready(
                DocumentContentLocation::ObjectStorage,
            ))
        {
            return Err(PdfReadError::NotFound);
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
        if static_version <= 0 {
            return Err(PdfReadError::NotFound);
        }
        let key =
            build_cloud_storage_bucket_document_key(&document.owner, document_id, static_version);
        let object = self.objects.inspect_pdf(&key).await?;
        Ok((
            PdfLocation {
                document_id: id,
                version: revision,
            },
            key,
            object,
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
            self.resolve(access, document, version)
                .await
                .map(|(id, _, _)| id)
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
            let (_, key, object) = self.resolve(access, document, Some(version)).await?;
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
}
