//! Project text from the published PDF or Office rendition outside the upload and search paths.

use bytes::Bytes;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{
    pdf_read::is_pdf_header,
    private_file::{MAX_PREVIEW_BYTES, MAX_UPLOAD_BYTES, WrittenVersion},
    text::private::PdfTextExtractor,
};

const MAX_SEARCH_TEXT_BYTES: usize = 64 * 1024;

/// The exact PDF selected by the canonical publication receipt.
pub struct PrivateSearchPdf {
    /// The original PDF or the converted Office preview, pinned to an S3 version.
    pub object: WrittenVersion,
    /// Original PDF SHA-256. For Office, the original SHA does not hash the preview.
    pub sha: Option<String>,
}

/// One attempt at a durable projection.
pub struct PrivateSearchTextJob {
    /// Canonical document identity.
    pub document_id: String,
    /// Unique to this lease, even if a row is replaced.
    pub lease_id: Uuid,
    /// Absent if the file no longer matches the published revision.
    pub source: Option<PrivateSearchPdf>,
}

/// The trusted object reader can only read a specified version, never its latest bytes.
pub trait ReadPrivateSearchPdf: Send + Sync {
    /// Read a bounded PDF or return `None` for a missing version or unsupported response.
    fn read_exact(
        &self,
        object: &WrittenVersion,
        limit: usize,
    ) -> impl Future<Output = anyhow::Result<Option<Bytes>>> + Send;
}

/// Persistence for optional search work created during publication.
pub trait PrivateSearchTextQueue: Send + Sync {
    /// Atomically lease one due job.
    fn claim(&self) -> impl Future<Output = anyhow::Result<Option<PrivateSearchTextJob>>> + Send;

    /// Complete or reschedule the current lease, after rechecking the source.
    fn finish(
        &self,
        job: &PrivateSearchTextJob,
        outcome: SearchTextOutcome<'_>,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;
}

/// A valid upload does not depend on the outcome of extraction.
pub enum SearchTextOutcome<'a> {
    /// Bounded UTF-8 to persist for content matching.
    Indexed(&'a str),
    /// No usable text. Do not keep retrying the same bytes.
    NoText,
    /// Temporary object or sandbox error. Keep the job pending with backoff.
    Retry,
}

/// Process private search projection jobs independently of on-demand text.
pub struct PrivateSearchTextWorker<Q, O, E> {
    queue: Q,
    objects: O,
    extractor: E,
}

impl<Q: PrivateSearchTextQueue, O: ReadPrivateSearchPdf, E: PdfTextExtractor>
    PrivateSearchTextWorker<Q, O, E>
{
    /// Compose the primary queue, versioned object reader and byte-only parser.
    pub fn new(queue: Q, objects: O, extractor: E) -> Self {
        Self {
            queue,
            objects,
            extractor,
        }
    }

    /// No DB transaction is held while reading or parsing the object.
    pub async fn run_one(&self) -> anyhow::Result<()> {
        let Some(job) = self.queue.claim().await? else {
            return Ok(());
        };
        self.project(job).await
    }

    #[tracing::instrument(name = "private_drive.search_text.project", skip_all, fields(document_id = %job.document_id))]
    async fn project(&self, job: PrivateSearchTextJob) -> anyhow::Result<()> {
        let text = match job.source.as_ref() {
            Some(source) => self.extract(source).await,
            None => Ok(None),
        };
        let outcome = match &text {
            Ok(Some(body)) => SearchTextOutcome::Indexed(body),
            Ok(None) => SearchTextOutcome::NoText,
            Err(_) => SearchTextOutcome::Retry,
        };
        self.queue.finish(&job, outcome).await
    }

    async fn extract(&self, source: &PrivateSearchPdf) -> anyhow::Result<Option<String>> {
        let limit = if source.sha.is_some() {
            MAX_UPLOAD_BYTES
        } else {
            MAX_PREVIEW_BYTES
        };
        let Some(bytes) = self.objects.read_exact(&source.object, limit).await? else {
            return Ok(None);
        };
        if !is_pdf_header(&bytes)
            || source.sha.as_ref().is_some_and(|expected| {
                !expected.eq_ignore_ascii_case(&format!("{:x}", Sha256::digest(&bytes)))
            })
        {
            return Ok(None);
        }
        Ok(self.extractor.extract(bytes).await?.and_then(search_body))
    }
}

fn search_body(mut body: String) -> Option<String> {
    body.truncate(body.floor_char_boundary(MAX_SEARCH_TEXT_BYTES));
    // PostgreSQL text cannot hold NUL. Preserve word boundaries around it.
    if body.contains('\0') {
        body = body.replace('\0', " ");
    }
    let body = body.trim();
    (!body.is_empty()).then(|| body.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bound_text_without_splitting_utf8_or_joining_words_across_nul() {
        assert_eq!(
            search_body("word\0term".into()).as_deref(),
            Some("word term")
        );
        assert_eq!(search_body("\0\t".into()), None);
        let straddles_limit = format!("{}é", "x".repeat(MAX_SEARCH_TEXT_BYTES - 1));
        let text = search_body(straddles_limit).unwrap();
        assert_eq!(text.len(), MAX_SEARCH_TEXT_BYTES - 1);
    }

    struct Objects;
    impl ReadPrivateSearchPdf for Objects {
        async fn read_exact(
            &self,
            version: &WrittenVersion,
            limit: usize,
        ) -> anyhow::Result<Option<Bytes>> {
            assert_eq!(version.version_id, "fixture-version");
            assert_eq!(limit, MAX_UPLOAD_BYTES);
            Ok(Some(Bytes::from_static(b"%PDF-1.7\n%%EOF")))
        }
    }
    struct Parser;
    impl PdfTextExtractor for Parser {
        async fn extract(
            &self,
            _: Bytes,
        ) -> Result<Option<String>, super::super::models::DocumentError> {
            panic!("an original with the wrong hash must not reach the parser")
        }
    }
    struct Queue;
    impl PrivateSearchTextQueue for Queue {
        async fn claim(&self) -> anyhow::Result<Option<PrivateSearchTextJob>> {
            Ok(Some(PrivateSearchTextJob {
                document_id: "fixture".into(),
                lease_id: Uuid::nil(),
                source: Some(PrivateSearchPdf {
                    object: WrittenVersion {
                        key: "fixture".into(),
                        version_id: "fixture-version".into(),
                    },
                    sha: Some("0".repeat(64)),
                }),
            }))
        }
        async fn finish(
            &self,
            _: &PrivateSearchTextJob,
            outcome: SearchTextOutcome<'_>,
        ) -> anyhow::Result<()> {
            assert!(matches!(outcome, SearchTextOutcome::NoText));
            Ok(())
        }
    }
    #[tokio::test]
    async fn pinned_original_must_have_the_upload_checksum() {
        PrivateSearchTextWorker::new(Queue, Objects, Parser)
            .run_one()
            .await
            .unwrap();
    }
}
