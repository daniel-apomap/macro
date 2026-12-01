//! Immutable object provenance and storage operations for private Drive copy.

use bytes::Bytes;
use model_owner::Owner;
use uuid::Uuid;

use super::{MAX_PREVIEW_BYTES, MAX_UPLOAD_BYTES, PrivateFileType, WrittenVersion};
use crate::domain::pdf_read::PDF_MEDIA_TYPE;

/// Metadata candidate only. The room service must validate the locked
/// revision and build a safe seed before any destination becomes visible.
#[derive(PartialEq, Eq)]
pub struct NativeCopySource {
    /// Document ID.
    pub id: Uuid,
    /// Its live folder at snapshot time.
    pub project_id: String,
    /// Copy display name.
    pub name: String,
}

/// All filed documents count, including entries with no supported copy path.
pub enum PrivateCopyEntry {
    /// Published and backed by exact object receipts.
    Binary(PrivateCopySource),
    /// May be a supported private Markdown note.
    Native(NativeCopySource),
}

/// A ready, store-bound source whose original revision is still current.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PrivateCopySource {
    /// Source document ID.
    pub id: Uuid,
    /// Source folder ID.
    pub project_id: String,
    /// Current display name.
    pub name: String,
    /// Document format.
    pub kind: PrivateFileType,
    /// DocumentInstance or DOCX BOM ID.
    pub revision: i64,
    /// SHA-256 recorded by the original publication.
    pub sha: String,
    /// Exact original object version.
    pub original_version: String,
    /// Exact Office rendition version.
    pub preview_version: Option<String>,
}

/// An independently mutable copy of the original, with its own exact receipts.
pub struct PrivateCopyDestination {
    /// Reserved, never user-supplied document ID.
    pub id: Uuid,
    /// Reserved version in the canonical document version sequence.
    pub revision: i64,
    /// New original, not the source version.
    pub original: WrittenVersion,
    /// New Office rendition, when applicable.
    pub preview: Option<WrittenVersion>,
}

/// Storage evidence required for one source object.
pub struct CopyObjectSource<'a> {
    /// Exact key and version, obtained from a persisted receipt.
    pub object: WrittenVersion,
    /// Media type expected at upload.
    pub media_type: &'static str,
    /// Hash of the original; the preview is identified by its version.
    pub sha: Option<&'a str>,
    /// Maximum bytes to read.
    pub max_bytes: usize,
}

/// Construct binary object keys exactly as the upload and read paths do.
pub fn copy_object_key(owner: &Owner, id: Uuid, revision: i64, preview: bool) -> String {
    if preview {
        s3_key::build_docx_to_pdf_converted_document_key(owner, &id.to_string())
    } else {
        s3_key::build_cloud_storage_bucket_document_key(owner, &id.to_string(), revision)
    }
}

impl PrivateCopySource {
    /// Build the checked original and optional preview reads.
    pub fn objects(&self, owner: &Owner) -> (CopyObjectSource<'_>, Option<CopyObjectSource<'_>>) {
        let original = CopyObjectSource {
            object: WrittenVersion {
                key: copy_object_key(owner, self.id, self.revision, false),
                version_id: self.original_version.clone(),
            },
            media_type: self.kind.media_type(),
            sha: Some(&self.sha),
            max_bytes: MAX_UPLOAD_BYTES,
        };
        let preview = self
            .preview_version
            .as_ref()
            .map(|version| CopyObjectSource {
                object: WrittenVersion {
                    key: copy_object_key(owner, self.id, self.revision, true),
                    version_id: version.clone(),
                },
                media_type: PDF_MEDIA_TYPE,
                sha: None,
                max_bytes: MAX_PREVIEW_BYTES,
            });
        (original, preview)
    }
}

/// Access to exact version reads and isolated, conditionally written copies.
pub trait PrivateCopyObjects: super::RemovePrivateObjectVersion {
    /// Read the exact source version within the byte budget.
    fn read_for_copy(
        &self,
        source: CopyObjectSource<'_>,
    ) -> impl Future<Output = anyhow::Result<Bytes>> + Send;

    /// Write once to a fresh destination, tagged with the durable intent ID.
    fn write_for_copy(
        &self,
        copy_id: Uuid,
        key: String,
        media_type: &'static str,
        bytes: Bytes,
    ) -> impl Future<Output = anyhow::Result<WrittenVersion>> + Send;

    /// Recover a lost write receipt. Return a version only for the matching
    /// intent marker. Absence is inconclusive because a write may be in flight.
    fn find_copy_version(
        &self,
        copy_id: Uuid,
        key: &str,
    ) -> impl Future<Output = anyhow::Result<Option<WrittenVersion>>> + Send;
}
