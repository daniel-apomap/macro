use super::domain::{DOWNLOAD_TYPE, FileError, ObjectStore, Reservation};
use anyhow::{Context, ensure};
use aws_sdk_s3::{Client, primitives::ByteStream};
use tokio::io::AsyncReadExt;

pub struct RustFs {
    bucket: String,
    client: Client,
}

impl RustFs {
    pub async fn configured() -> anyhow::Result<Option<Self>> {
        let Some(bucket) = macro_env_var::maybe_read_env("WORKSPACE_FILES_BUCKET") else {
            return Ok(None);
        };
        let endpoint = url::Url::parse(
            &macro_aws_config::s3_endpoint().context("private RustFS endpoint required")?,
        )?;
        ensure!(
            endpoint.scheme() == "https" && !bucket.trim().is_empty(),
            "configure an HTTPS RustFS endpoint and bucket for workspace files"
        );
        for name in ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"] {
            ensure!(
                !macro_env_var::read_env(name)?.trim().is_empty(),
                "missing RustFS credentials"
            );
        }
        Ok(Some(Self {
            bucket,
            client: macro_aws_config::s3_client().await,
        }))
    }
}

impl ObjectStore for RustFs {
    #[tracing::instrument(skip_all, fields(file_id = %r.id), err)]
    async fn put(
        &self,
        key: &str,
        r: &Reservation<'_>,
        bytes: Vec<u8>,
    ) -> Result<String, FileError> {
        let sha256 = hex::encode(r.sha256);
        let result = self
            .client
            .put_object()
            .bucket(&self.bucket)
            .key(key)
            .if_none_match("*")
            .content_type(DOWNLOAD_TYPE)
            .metadata("sha256", &sha256)
            .body(ByteStream::from(bytes))
            .send()
            .await;

        let version = match result {
            Ok(out) => out.version_id,
            // The transport may have lost the successful PUT response. Only
            // the reserved upload may use this key, so verify it before recovery.
            Err(e) if e.raw_response().is_some_and(|r| r.status().as_u16() == 412) => {
                let head = self
                    .client
                    .head_object()
                    .bucket(&self.bucket)
                    .key(key)
                    .send()
                    .await
                    .map_err(|_| FileError::Unavailable)?;
                if head.content_length() != Some(i64::from(r.size))
                    || head.content_type() != Some(DOWNLOAD_TYPE)
                    || head.metadata().and_then(|metadata| metadata.get("sha256")) != Some(&sha256)
                {
                    return Err(FileError::InvalidObject);
                }
                head.version_id
            }
            Err(_) => return Err(FileError::Unavailable),
        };
        version.ok_or(FileError::InvalidObject)
    }

    #[tracing::instrument(skip_all, err)]
    async fn get(&self, key: &str, version: &str, size: usize) -> Result<Vec<u8>, FileError> {
        let out = self
            .client
            .get_object()
            .bucket(&self.bucket)
            .key(key)
            .version_id(version)
            .send()
            .await
            .map_err(|_| FileError::Unavailable)?;

        if out.version_id() != Some(version) || out.content_length() != i64::try_from(size).ok() {
            return Err(FileError::InvalidObject);
        }

        // Do not trust the storage response length to bound memory usage.
        // The service checks both the exact length and digest before delivery.
        let mut bytes = Vec::with_capacity(size + 1);
        out.body
            .into_async_read()
            .take((size + 1) as u64)
            .read_to_end(&mut bytes)
            .await
            .map_err(|_| FileError::Unavailable)?;
        Ok(bytes)
    }
}
