use sfs_types::FileMetadata;

use super::StaticFileServiceClient;
use anyhow::Result;

impl StaticFileServiceClient {
    #[tracing::instrument(skip(self), err)]
    /// Read file content directly from distribution
    pub async fn read_file(&self, file_id: &str) -> Result<bytes::Bytes> {
        let full_url = format!("{}/file/{}", self.url, file_id);

        let response = self.client.get(&full_url).send().await?;

        let status_code = response.status();

        if status_code == reqwest::StatusCode::NOT_FOUND {
            anyhow::bail!("File not found: {}", file_id);
        }

        if !status_code.is_success() {
            let body: String = response.text().await?;
            tracing::error!(
                body=%body,
                status=%status_code,
                "unexpected response from static file service"
            );
            anyhow::bail!("HTTP {}: {}", status_code, body);
        }

        let file_bytes = response.bytes().await?;
        Ok(file_bytes)
    }

    /// Read file content, refusing one larger than `max_bytes` before
    /// buffering more than that.
    #[tracing::instrument(skip(self), err)]
    pub async fn read_file_bounded(&self, file_id: &str, max_bytes: usize) -> Result<bytes::Bytes> {
        let request = self.client.get(format!("{}/file/{}", self.url, file_id));
        Self::bounded_bytes(request, file_id, max_bytes).await
    }

    /// Fetch private bytes under the acting user's current file permissions.
    #[tracing::instrument(skip_all, fields(%file_id), err)]
    pub async fn read_file_bounded_as(
        &self,
        file_id: &str,
        actor_id: &str,
        max_bytes: usize,
    ) -> Result<bytes::Bytes> {
        let mut headers = reqwest::header::HeaderMap::new();
        macro_tower_layers::inject_trace_headers(&mut headers);
        let request = self
            .client
            .get(format!("{}/file/{}", self.url, file_id))
            .headers(headers)
            .header(crate::INTERNAL_MACRO_USER_ID_HEADER, actor_id);
        Self::bounded_bytes(request, file_id, max_bytes).await
    }

    async fn bounded_bytes(
        request: reqwest::RequestBuilder,
        file_id: &str,
        max_bytes: usize,
    ) -> Result<bytes::Bytes> {
        let mut response = request.send().await.map_err(reqwest::Error::without_url)?;
        let status_code = response.status();
        if status_code == reqwest::StatusCode::NOT_FOUND {
            anyhow::bail!("File not found: {}", file_id);
        }
        if !status_code.is_success() {
            anyhow::bail!("HTTP {}", status_code);
        }
        if response
            .content_length()
            .is_some_and(|length| length > max_bytes as u64)
        {
            anyhow::bail!("file is larger than {max_bytes} bytes");
        }
        let mut body = bytes::BytesMut::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(reqwest::Error::without_url)?
        {
            if body.len() + chunk.len() > max_bytes {
                anyhow::bail!("file is larger than {max_bytes} bytes");
            }
            body.extend_from_slice(&chunk);
        }
        Ok(body.freeze())
    }

    #[tracing::instrument(skip(self), err)]
    /// Get file metadata from static file service
    pub async fn get_file_metadata(&self, file_id: &str) -> Result<Option<FileMetadata>> {
        self.file_metadata(file_id, None).await
    }

    /// Read file metadata as an acting user. The private service checks that
    /// user's current access, not the service key's identity.
    #[tracing::instrument(skip(self, actor_id), err)]
    pub async fn get_file_metadata_as(
        &self,
        file_id: &str,
        actor_id: &str,
    ) -> Result<Option<FileMetadata>> {
        self.file_metadata(file_id, Some(actor_id)).await
    }

    async fn file_metadata(
        &self,
        file_id: &str,
        actor_id: Option<&str>,
    ) -> Result<Option<FileMetadata>> {
        let full_url = format!("{}/internal/file/metadata/{}", self.url, file_id);
        let mut request = self.client.get(&full_url);
        if let Some(actor_id) = actor_id {
            request = request.header(crate::INTERNAL_MACRO_USER_ID_HEADER, actor_id);
        }
        let response = request.send().await?;

        let status_code = response.status();

        if status_code == reqwest::StatusCode::NOT_FOUND {
            return Ok(None);
        }

        if !status_code.is_success() {
            let body: String = response.text().await?;
            tracing::error!(
                body=%body,
                status=%status_code,
                "unexpected response from static file service"
            );
            anyhow::bail!("HTTP {}: {}", status_code, body);
        }

        let metadata: FileMetadata = response.json().await?;
        Ok(Some(metadata))
    }

    #[tracing::instrument(skip(self), err)]
    /// Get presigned URL for file from static file service
    pub async fn get_presigned_url(&self, file_id: &str) -> Result<String> {
        let full_url = format!("{}/internal/file/{}/presigned-url", self.url, file_id);

        let response = self.client.get(&full_url).send().await?;

        let status_code = response.status();

        if status_code == reqwest::StatusCode::NOT_FOUND {
            anyhow::bail!("File not found: {}", file_id);
        }

        if !status_code.is_success() {
            let body: String = response.text().await?;
            tracing::error!(
                body=%body,
                status=%status_code,
                "unexpected response from static file service"
            );
            anyhow::bail!("HTTP {}: {}", status_code, body);
        }

        let presigned_url = response.text().await?;
        Ok(presigned_url)
    }
}
