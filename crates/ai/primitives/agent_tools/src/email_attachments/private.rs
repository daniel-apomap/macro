//! Private Drive has no public download URLs. Use the same receipt and
//! revision checks as the browser and keep credentials local to this sender.

use std::sync::Arc;

use aws_sdk_s3::config::{Credentials, RequestChecksumCalculation};
use documents_core::{
    pdf_read::{PdfChunks, PrivatePdfReads, PrivatePdfService, private_original_media_type},
    ports::DocumentRepo,
};
use documents_outbound::s3_document_files::S3DocumentFiles;
use email_core::models::{EmailErr, MAX_DRAFT_ATTACHMENTS_BYTES, SourcedAttachment};
use email_outbound::S3DraftAttachmentStorage;
use entity_access_core::models::{EntityAccessReceipt, ViewAccessLevel};
use futures::StreamExt;
use shared_types::document::{DocumentBasic, FileType};

use super::{attachment_file_name, unavailable};

/// A dedicated read-only Drive and write-only draft identity.
pub struct PrivateStorage {
    pub(super) reader: Arc<dyn PrivatePdfReads>,
    pub(super) writer: S3DraftAttachmentStorage,
}

/// Compose both halves together. A partial configuration must not fall
/// through to the hosted signer or the process-wide AWS credentials.
pub async fn private_storage(
    pool: sqlx::PgPool,
    repo: impl DocumentRepo,
) -> anyhow::Result<Option<PrivateStorage>> {
    let Some(endpoint) = macro_env_var::maybe_read_env("WORKSPACE_AGENT_ATTACHMENT_ENDPOINT")
    else {
        return Ok(None);
    };
    let origin = url::Url::parse(&endpoint)?;
    anyhow::ensure!(
        origin.scheme() == "https"
            && origin.host_str().is_some()
            && origin.username().is_empty()
            && origin.password().is_none()
            && origin.path() == "/"
            && origin.query().is_none()
            && origin.fragment().is_none()
            && origin.port().is_none(),
        "private attachments require an HTTPS object storage origin"
    );
    let required = |key| -> anyhow::Result<String> {
        let value = macro_env_var::read_env(key)?;
        anyhow::ensure!(!value.trim().is_empty(), "{key} must not be blank");
        Ok(value)
    };
    let drive = required("WORKSPACE_AGENT_DRIVE_BUCKET")?;
    let drafts = required("WORKSPACE_AGENT_DRAFT_BUCKET")?;
    anyhow::ensure!(drive != drafts, "Drive and draft buckets must be separate");
    let credentials = Credentials::new(
        required("WORKSPACE_AGENT_ATTACHMENT_ACCESS_KEY")?,
        required("WORKSPACE_AGENT_ATTACHMENT_SECRET_KEY")?,
        None,
        None,
        "private-mail-attachments",
    );
    let config = aws_sdk_s3::config::Builder::from(&macro_aws_config::get_macro_aws_config().await)
        .endpoint_url(endpoint)
        .force_path_style(true)
        .credentials_provider(credentials)
        .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
        .build();
    let client = aws_sdk_s3::Client::from_conf(config);
    let files = S3DocumentFiles::new(pool, client.clone(), drive);
    Ok(Some(PrivateStorage {
        reader: Arc::new(PrivatePdfService::new(repo, files).with_private_uploads(true)),
        writer: S3DraftAttachmentStorage::new(client, drafts),
    }))
}

pub(super) async fn fetch(
    reader: &dyn PrivatePdfReads,
    receipt: &EntityAccessReceipt<ViewAccessLevel>,
    document: &DocumentBasic,
) -> Result<SourcedAttachment, EmailErr> {
    let name = &document.document_name;
    let failed = || unavailable(name, "no readable private upload at this revision");
    let location = reader
        .locate(receipt, document, None)
        .await
        .map_err(|_| failed())?;
    let (kind, size, chunks) = if location.original_image.is_some() {
        reader
            .original(receipt, document, location.version)
            .await
            .map_err(|_| failed())?
    } else {
        // As with hosted Word attachments, send the checked PDF rendition,
        // not an Office original that may include hidden content.
        let pdf = reader
            .download(receipt, document, location.version, None, None, false)
            .await
            .map_err(|_| failed())?;
        (
            FileType::Pdf,
            pdf.object.length,
            pdf.chunks.ok_or_else(failed)?,
        )
    };
    Ok(SourcedAttachment {
        file_name: attachment_file_name(name, Some(kind.as_str())),
        content_type: private_original_media_type(kind).to_owned(),
        bytes: collect(name, size, chunks).await?,
        is_inline: false,
    })
}

pub(super) async fn collect(
    name: &str,
    size: u64,
    mut chunks: PdfChunks,
) -> Result<Vec<u8>, EmailErr> {
    let size = usize::try_from(size).unwrap_or(usize::MAX);
    if size > MAX_DRAFT_ATTACHMENTS_BYTES {
        return Err(EmailErr::AttachmentsTooLarge {
            total_bytes: size,
            limit_bytes: MAX_DRAFT_ATTACHMENTS_BYTES,
        });
    }
    let failed = || unavailable(name, "incomplete or inconsistent private file");
    let mut bytes = Vec::new();
    while let Some(chunk) = chunks.next().await {
        let chunk = chunk.map_err(|_| failed())?;
        if chunk.len() > size - bytes.len() {
            return Err(failed());
        }
        bytes.extend_from_slice(&chunk);
    }
    if bytes.is_empty() || bytes.len() != size {
        return Err(failed());
    }
    Ok(bytes)
}
