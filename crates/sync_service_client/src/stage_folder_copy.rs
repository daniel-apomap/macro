//! Private room-service staging returns a ticket, never room data.

use anyhow::{Context, ensure};
use macro_sync_service_jwt::folder_copy::FolderCopyPermit;
use reqwest::header::HeaderMap;
use uuid::Uuid;

/// Transport for the narrowly scoped private room staging operation.
pub struct FolderCopyClient {
    url: String,
    client: reqwest::Client,
}

impl FolderCopyClient {
    /// Use a private-only client without altering hosted sync behavior.
    pub fn new(url: &str, key: &str) -> anyhow::Result<Self> {
        let mut value = reqwest::header::HeaderValue::from_str(key)?;
        value.set_sensitive(true);
        let mut headers = HeaderMap::new();
        headers.insert(crate::INTERNAL_ACCESS_HEADER, value);
        // This client carries the private listener's internal key. Never
        // resend the key, permit or eventual ticket to a redirect target.
        let mut builder = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .timeout(std::time::Duration::from_secs(6))
            .default_headers(headers);
        if crate::is_local_https(url) {
            builder = builder.add_root_certificate(reqwest::Certificate::from_pem(
                include_bytes!("../../../infra/local/certs/ca.pem"),
            )?);
        }
        Ok(Self {
            url: url.trim_end_matches('/').to_owned(),
            client: builder.build()?,
        })
    }

    /// Stage one scoped note for the existing folder-copy mutation.
    /// `None` means the private room could not safely be copied.
    pub async fn stage_folder_copy(
        &self,
        source: Uuid,
        permit: &FolderCopyPermit,
        trace_headers: HeaderMap,
    ) -> anyhow::Result<Option<Uuid>> {
        let mut reply = self
            .client
            .post(format!("{}/document/{source}/stage-folder-copy", self.url))
            .headers(trace_headers)
            .bearer_auth(permit.as_str())
            .send()
            .await
            .context("private room staging request failed")?;
        match reply.status() {
            reqwest::StatusCode::CONFLICT
            | reqwest::StatusCode::UNPROCESSABLE_ENTITY
            | reqwest::StatusCode::FORBIDDEN
            | reqwest::StatusCode::NOT_FOUND => return Ok(None),
            reqwest::StatusCode::OK => {}
            _ => anyhow::bail!("private room staging refused the request"),
        }
        // Avoid an unbounded read and never forward or log the response body.
        let mut body = Vec::new();
        while let Some(chunk) = reply
            .chunk()
            .await
            .context("private room ticket read failed")?
        {
            ensure!(
                body.len() + chunk.len() <= 38,
                "invalid private room ticket"
            );
            body.extend_from_slice(&chunk);
        }
        Ok(Some(serde_json::from_slice(&body).map_err(|_| {
            anyhow::anyhow!("invalid private room ticket")
        })?))
    }
}
