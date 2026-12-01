//! S3 and local conversion adapters for the private Drive uploader.

use std::time::Duration;

use anyhow::{Context, ensure};
use aws_sdk_s3::{
    Client,
    config::{RequestChecksumCalculation, retry::RetryConfig},
    error::ProvideErrorMetadata,
    primitives::ByteStream,
    types::BucketVersioningStatus,
};
use bytes::{Bytes, BytesMut};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::domain::{
    pdf_read::PDF_MEDIA_TYPE,
    private_file::{
        MAX_PREVIEW_BYTES, PrivateFileType, PrivateOfficeConverter, PrivateUploadError,
        PrivateUploadObjects, RemovePrivateObjectVersion, WrittenVersion,
        copy::{CopyObjectSource, PrivateCopyObjects},
    },
    private_search_text::ReadPrivateSearchPdf,
};

const S3_DEADLINE: Duration = Duration::from_secs(8);
const COPY_MARKER: &str = "private-drive-copy-id";

/// Scoped, versioned writes with exact-version compensation on a failed publication.
#[derive(Clone)]
pub struct S3PrivateUploadObjects {
    client: Client,
    bucket: String,
}

impl S3PrivateUploadObjects {
    /// Refuse to enable uploads unless the configured bucket returns version IDs.
    pub async fn connect(client: Client, bucket: String) -> anyhow::Result<Self> {
        let client = Client::from_conf(
            client
                .config()
                .to_builder()
                // Do not retry a PUT whose response was lost: that can create a
                // second version. Avoid AWS-only automatic checksum trailers.
                .retry_config(RetryConfig::disabled())
                .request_checksum_calculation(RequestChecksumCalculation::WhenRequired)
                .build(),
        );
        let versioning = tokio::time::timeout(
            S3_DEADLINE,
            client.get_bucket_versioning().bucket(&bucket).send(),
        )
        .await??;
        ensure!(
            versioning.status() == Some(&BucketVersioningStatus::Enabled),
            "private Drive uploads require versioning on DOCUMENT_STORAGE_BUCKET"
        );
        Ok(Self { client, bucket })
    }
}

impl PrivateUploadObjects for S3PrivateUploadObjects {
    #[tracing::instrument(name = "private_file.put_object", skip_all, fields(bytes = bytes.len() as i64), err)]
    async fn write(
        &self,
        key: String,
        media_type: &'static str,
        bytes: Bytes,
    ) -> anyhow::Result<WrittenVersion> {
        let response = tokio::time::timeout(
            S3_DEADLINE,
            self.client
                .put_object()
                .bucket(&self.bucket)
                .key(&key)
                .content_type(media_type)
                .body(ByteStream::from(bytes))
                .send(),
        )
        .await??;
        let version_id = response
            .version_id()
            .filter(|version| !version.is_empty() && *version != "null")
            .context("document bucket returned no object version")?
            .to_owned();
        Ok(WrittenVersion { key, version_id })
    }
}

impl RemovePrivateObjectVersion for S3PrivateUploadObjects {
    #[tracing::instrument(name = "private_file.remove_object_version", skip_all, err)]
    async fn remove_version(&self, version: &WrittenVersion) -> anyhow::Result<()> {
        ensure!(
            !version.version_id.is_empty() && version.version_id != "null",
            "refusing an unversioned object delete"
        );
        let result = tokio::time::timeout(
            S3_DEADLINE,
            self.client
                .delete_object()
                .bucket(&self.bucket)
                .key(&version.key)
                .version_id(&version.version_id)
                .send(),
        )
        .await
        .context("version deletion timed out")?;
        match result {
            Ok(_) => Ok(()),
            Err(error)
                if error.as_service_error().is_some_and(|error| {
                    matches!(error.code(), Some("NoSuchVersion" | "NoSuchKey"))
                }) =>
            {
                Ok(())
            }
            Err(_) => anyhow::bail!("private object version deletion failed"),
        }
    }
}

impl ReadPrivateSearchPdf for S3PrivateUploadObjects {
    #[tracing::instrument(
        name = "private_drive.get_search_source",
        skip_all,
        err(level = "debug")
    )]
    async fn read_exact(
        &self,
        object: &WrittenVersion,
        limit: usize,
    ) -> anyhow::Result<Option<Bytes>> {
        ensure!(
            !object.version_id.is_empty() && object.version_id != "null",
            "private search requires an exact object version"
        );
        tokio::time::timeout(S3_DEADLINE, async {
            let result = self
                .client
                .get_object()
                .bucket(&self.bucket)
                .key(&object.key)
                .version_id(&object.version_id)
                .send()
                .await;
            let mut object_response = match result {
                Ok(response) => response,
                Err(error)
                    if error.as_service_error().is_some_and(|error| {
                        matches!(error.code(), Some("NoSuchKey" | "NoSuchVersion"))
                    }) =>
                {
                    return Ok(None);
                }
                Err(_) => anyhow::bail!("private search object read failed"),
            };
            ensure!(
                object_response.version_id() == Some(object.version_id.as_str()),
                "private search object version did not match"
            );
            if object_response.content_type() != Some(PDF_MEDIA_TYPE)
                || object_response.content_encoding().is_some()
            {
                return Ok(None);
            }
            let Some(length) = object_response
                .content_length()
                .and_then(|size| usize::try_from(size).ok())
                .filter(|size| *size <= limit)
            else {
                return Ok(None);
            };
            let mut body = BytesMut::new();
            while let Some(chunk) = object_response.body.next().await {
                let chunk =
                    chunk.map_err(|_| anyhow::anyhow!("private search object stream failed"))?;
                ensure!(
                    chunk.len() <= length - body.len(),
                    "private search object exceeded its length"
                );
                body.extend_from_slice(&chunk);
            }
            ensure!(
                body.len() == length,
                "private search object length did not match"
            );
            Ok(Some(body.freeze()))
        })
        .await
        .context("private search object read timed out")?
    }
}

impl PrivateCopyObjects for S3PrivateUploadObjects {
    #[tracing::instrument(name = "private_drive_copy.get_exact_object", skip_all, err)]
    async fn read_for_copy(&self, source: CopyObjectSource<'_>) -> anyhow::Result<Bytes> {
        tokio::time::timeout(S3_DEADLINE, async {
            let mut output = self
                .client
                .get_object()
                .bucket(&self.bucket)
                .key(&source.object.key)
                .version_id(&source.object.version_id)
                .send()
                .await
                .map_err(|_| {
                    anyhow::anyhow!("could not read exact private Drive object version")
                })?;
            let length = output
                .content_length()
                .and_then(|len| usize::try_from(len).ok())
                .filter(|len| *len > 0 && *len <= source.max_bytes)
                .context("private Drive copy source exceeds its byte budget or has no length")?;
            ensure!(
                output.version_id() == Some(source.object.version_id.as_str())
                    && output.content_type() == Some(source.media_type),
                "private Drive copy source version or media type differs from its receipt"
            );
            let mut bytes = BytesMut::with_capacity(length);
            while let Some(chunk) = output.body.next().await {
                let chunk = chunk.context("read private Drive object body")?;
                ensure!(
                    chunk.len() <= length - bytes.len(),
                    "private Drive source length changed"
                );
                bytes.extend_from_slice(&chunk);
            }
            ensure!(bytes.len() == length, "short private Drive source response");
            if let Some(sha) = source.sha {
                ensure!(
                    hex::encode(Sha256::digest(&bytes)) == sha,
                    "private Drive source checksum mismatch"
                );
            } else {
                ensure!(
                    crate::domain::pdf_read::is_pdf_header(&bytes),
                    "private Drive rendition is not a PDF"
                );
            }
            Ok(bytes.freeze())
        })
        .await?
    }

    #[tracing::instrument(name = "private_drive_copy.put_fresh_object", skip_all, fields(%copy_id, bytes = bytes.len() as i64), err)]
    async fn write_for_copy(
        &self,
        copy_id: Uuid,
        key: String,
        media_type: &'static str,
        bytes: Bytes,
    ) -> anyhow::Result<WrittenVersion> {
        let output = tokio::time::timeout(
            S3_DEADLINE,
            self.client
                .put_object()
                .bucket(&self.bucket)
                .key(&key)
                .content_type(media_type)
                .if_none_match("*")
                .metadata(COPY_MARKER, copy_id.to_string())
                .body(ByteStream::from(bytes))
                .send(),
        )
        .await?
        .map_err(|_| anyhow::anyhow!("private Drive destination write not confirmed"))?;
        let version_id = output
            .version_id()
            .filter(|version| !version.is_empty() && *version != "null")
            .context("private Drive destination returned no object version")?
            .to_owned();
        Ok(WrittenVersion { key, version_id })
    }

    #[tracing::instrument(name = "private_drive_copy.recover_object_receipt", skip_all, fields(%copy_id), err)]
    async fn find_copy_version(
        &self,
        copy_id: Uuid,
        key: &str,
    ) -> anyhow::Result<Option<WrittenVersion>> {
        let result = tokio::time::timeout(
            S3_DEADLINE,
            self.client
                .head_object()
                .bucket(&self.bucket)
                .key(key)
                .send(),
        )
        .await?;
        let output = match result {
            Ok(output) => output,
            Err(error)
                if error.as_service_error().is_some_and(|error| {
                    matches!(error.code(), Some("NotFound" | "NoSuchKey"))
                }) =>
            {
                return Ok(None);
            }
            Err(_) => anyhow::bail!("could not inspect private Drive copy intent"),
        };
        if output
            .metadata()
            .and_then(|metadata| metadata.get(COPY_MARKER))
            != Some(&copy_id.to_string())
        {
            return Ok(None);
        }
        Ok(output
            .version_id()
            .filter(|version| !version.is_empty() && *version != "null")
            .map(|version_id| WrittenVersion {
                key: key.to_owned(),
                version_id: version_id.to_owned(),
            }))
    }
}

/// Sends bytes to the sandbox supervisor. No storage credentials or object URLs cross this port.
pub struct HttpPrivateOfficeConverter {
    client: reqwest::Client,
    convert: reqwest::Url,
}

impl HttpPrivateOfficeConverter {
    /// Build a bounded client for the configured in-cluster converter origin.
    pub fn new(origin: &reqwest::Url) -> anyhow::Result<Self> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(45))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()?;
        Ok(Self {
            client,
            convert: origin.join("/convert")?,
        })
    }
}

impl PrivateOfficeConverter for HttpPrivateOfficeConverter {
    #[tracing::instrument(name = "private_file.convert_office", skip_all, fields(format = kind.file_type().as_str(), bytes = bytes.len() as i64), err(level = "debug"))]
    async fn to_pdf(
        &self,
        kind: PrivateFileType,
        bytes: Bytes,
    ) -> Result<Bytes, PrivateUploadError> {
        let mut headers = reqwest::header::HeaderMap::new();
        #[cfg(feature = "ai_tools")]
        macro_tower_layers::inject_trace_headers(&mut headers);
        headers.insert(
            reqwest::header::CONTENT_TYPE,
            reqwest::header::HeaderValue::from_static(kind.media_type()),
        );
        let mut response = self
            .client
            .post(self.convert.clone())
            .headers(headers)
            .body(bytes)
            .send()
            .await
            .map_err(|_| PrivateUploadError::Unavailable)?;
        if response.status() == reqwest::StatusCode::UNPROCESSABLE_ENTITY {
            return Err(PrivateUploadError::Rejected);
        }
        if response.status() != reqwest::StatusCode::OK
            || response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|value| value.to_str().ok())
                != Some(PDF_MEDIA_TYPE)
            || response
                .headers()
                .contains_key(reqwest::header::CONTENT_ENCODING)
        {
            return Err(PrivateUploadError::Unavailable);
        }
        let length = response
            .content_length()
            .and_then(|value| usize::try_from(value).ok())
            .filter(|value| (1..=MAX_PREVIEW_BYTES).contains(value))
            .ok_or(PrivateUploadError::Rejected)?;

        let mut preview = BytesMut::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| PrivateUploadError::Unavailable)?
        {
            if chunk.len() > length - preview.len() {
                return Err(PrivateUploadError::Rejected);
            }
            preview.extend_from_slice(&chunk);
        }
        if preview.len() != length {
            return Err(PrivateUploadError::Rejected);
        }
        Ok(preview.freeze())
    }
}
