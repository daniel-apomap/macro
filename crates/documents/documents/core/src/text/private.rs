//! On-demand text from the private Drive PDF or Office rendition.

use std::{sync::Arc, time::Duration};

use bytes::{Bytes, BytesMut};
use entity_access::domain::{
    models::{EntityAccessReceipt, EntityType, ViewAccessLevel},
    ports::EntityAccessService,
};
use futures::{StreamExt, future::BoxFuture};
use macro_user_id::user_id::MacroUserIdStr;
use model::document::DocumentBasic;

use super::{DocumentTextContent, LiveMarkdownReader, TextSource, read_from_sources, source};
use crate::domain::{
    models::DocumentError,
    pdf_read::{PdfReadError, PrivatePdfReads},
    ports::DocumentService,
};

const MAX_PDF_BYTES: usize = 32 * 1024 * 1024;
const REQUEST_DEADLINE: Duration = Duration::from_secs(35);

/// Byte-only processing capability. It cannot choose a file or read any stored object.
pub trait PdfTextExtractor: Send + Sync + 'static {
    /// Extract bounded UTF-8 text. `None` means no text is available for this input.
    fn extract(
        &self,
        bytes: Bytes,
    ) -> impl Future<Output = Result<Option<String>, DocumentError>> + Send;
}

/// Session- and document-scoped text read used by the existing text endpoint.
pub trait PrivateTextReads: Send + Sync {
    /// Resolve the current checked PDF, extract it without persisting text, and recheck access.
    fn read<'a>(
        &'a self,
        receipt: EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        viewer: &'a MacroUserIdStr<'static>,
    ) -> BoxFuture<'a, Result<Option<String>, DocumentError>>;
}

/// Read live Markdown or private binary text. Never use the hosted extracted-text store.
pub async fn read_private_text<M: LiveMarkdownReader>(
    files: Option<&dyn PrivateTextReads>,
    markdown: &M,
    receipt: EntityAccessReceipt<ViewAccessLevel>,
    document: &DocumentBasic,
    viewer: &MacroUserIdStr<'static>,
) -> Result<DocumentTextContent, DocumentError> {
    if receipt.get_authenticated_user().ok() != Some(viewer) {
        return Err(DocumentError::Unauthorized);
    }
    let source = source(&receipt, document, true)?;
    read_from_sources(markdown, receipt, document, source, |receipt| async move {
        match files {
            Some(files) => files.read(receipt, document, viewer).await,
            None => Ok(None),
        }
    })
    .await
}

/// Compose ready, version-checked file reads with a credential-free parser.
pub struct PrivateTextService<D, A, W> {
    pdf: Arc<dyn PrivatePdfReads>,
    documents: Arc<D>,
    access: Arc<A>,
    worker: W,
    // Reject overload before buffering any objects or sending to the parser.
    slot: tokio::sync::Semaphore,
}

impl<D, A, W> PrivateTextService<D, A, W> {
    /// Use the primary-backed document and access services.
    pub fn new(
        pdf: Arc<dyn PrivatePdfReads>,
        documents: Arc<D>,
        access: Arc<A>,
        worker: W,
    ) -> Self {
        Self {
            pdf,
            documents,
            access,
            worker,
            slot: tokio::sync::Semaphore::new(1),
        }
    }
}

fn unavailable() -> DocumentError {
    DocumentError::Internal(anyhow::anyhow!("private document text unavailable"))
}

fn pdf_error(error: PdfReadError, id: &str) -> DocumentError {
    match error {
        PdfReadError::Unauthorized => DocumentError::Unauthorized,
        PdfReadError::NotFound => DocumentError::NotFound(id.to_owned()),
        _ => unavailable(),
    }
}

impl<D: DocumentService, A: EntityAccessService, W: PdfTextExtractor> PrivateTextService<D, A, W> {
    #[tracing::instrument(name = "private_drive.read_text", skip_all, fields(document_id = %document.document_id), err(level = "debug"))]
    async fn read_current(
        &self,
        receipt: EntityAccessReceipt<ViewAccessLevel>,
        document: &DocumentBasic,
        viewer: &MacroUserIdStr<'static>,
    ) -> Result<Option<String>, DocumentError> {
        if receipt.get_authenticated_user().ok() != Some(viewer) {
            return Err(DocumentError::Unauthorized);
        }
        if source(&receipt, document, true)? != TextSource::Extracted
            || document.deleted_at.is_some()
        {
            return Err(DocumentError::NotFound(document.document_id.clone()));
        }
        let _slot = self.slot.try_acquire().map_err(|_| unavailable())?;
        let id = &document.document_id;
        let location = self
            .pdf
            .locate(&receipt, document, None)
            .await
            .map_err(|error| pdf_error(error, id))?;
        let download = self
            .pdf
            .download(&receipt, document, location.version, None, None, false)
            .await
            .map_err(|error| pdf_error(error, id))?;

        let size = usize::try_from(download.object.length)
            .ok()
            .filter(|size| (1..=MAX_PDF_BYTES).contains(size));
        let Some(size) = size else {
            return Ok(None);
        };
        let mut chunks = download.chunks.ok_or_else(unavailable)?;
        let mut bytes = BytesMut::new();
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk.map_err(|_| unavailable())?;
            if chunk.len() > size - bytes.len() {
                return Err(unavailable());
            }
            bytes.extend_from_slice(&chunk);
        }
        if bytes.len() != size {
            return Err(unavailable());
        }
        let text = self.worker.extract(bytes.freeze()).await?;

        // Extraction can outlive a grant or the file it read. Look up both
        // again on primary, then confirm the same ready revision and bytes.
        let current = self.documents.internal_get_basic_document(id).await?;
        let receipt = self
            .access
            .generate_entity_access_receipt::<ViewAccessLevel>(
                viewer,
                None,
                id,
                EntityType::Document,
            )
            .await
            .map_err(|_| DocumentError::Unauthorized)?;
        let after = self
            .pdf
            .download(&receipt, &current, location.version, None, None, true)
            .await
            .map_err(|error| pdf_error(error, id))?;
        if after.object.etag != download.object.etag {
            return Err(DocumentError::Conflict(
                "file changed during text extraction".to_owned(),
            ));
        }
        Ok(text)
    }
}

impl<D: DocumentService, A: EntityAccessService, W: PdfTextExtractor> PrivateTextReads
    for PrivateTextService<D, A, W>
{
    fn read<'a>(
        &'a self,
        receipt: EntityAccessReceipt<ViewAccessLevel>,
        document: &'a DocumentBasic,
        viewer: &'a MacroUserIdStr<'static>,
    ) -> BoxFuture<'a, Result<Option<String>, DocumentError>> {
        Box::pin(async move {
            tokio::time::timeout(
                REQUEST_DEADLINE,
                self.read_current(receipt, document, viewer),
            )
            .await
            .map_err(|_| unavailable())?
        })
    }
}
