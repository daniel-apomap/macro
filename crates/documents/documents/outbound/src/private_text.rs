//! Transport to the credential-free Drive preview worker.

use std::time::Duration;

use bytes::Bytes;
use reqwest::{Client, StatusCode, Url, header};

use documents_core::{
    models::DocumentError, pdf_read::PDF_MEDIA_TYPE, text::private::PdfTextExtractor,
};

const OUTPUT_LIMIT: usize = 512 * 1024;

/// Call the existing preview supervisor with PDF bytes only.
pub struct HttpPrivateTextExtractor {
    client: Client,
    endpoint: Url,
}

impl HttpPrivateTextExtractor {
    /// The caller supplies the same validated origin used for private DOCX conversion.
    pub fn new(origin: &Url) -> anyhow::Result<Self> {
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(23))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .build()?;
        Ok(Self {
            client,
            endpoint: origin.join("/text")?,
        })
    }
}

fn unavailable() -> DocumentError {
    DocumentError::Internal(anyhow::anyhow!("private text processor unavailable"))
}

impl PdfTextExtractor for HttpPrivateTextExtractor {
    #[tracing::instrument(name = "private_drive.extract_text", skip_all, fields(bytes = bytes.len() as i64), err(level = "debug"))]
    async fn extract(&self, bytes: Bytes) -> Result<Option<String>, DocumentError> {
        let mut headers = header::HeaderMap::new();
        #[cfg(feature = "ai_tools")]
        macro_tower_layers::inject_trace_headers(&mut headers);
        headers.insert(
            header::CONTENT_TYPE,
            header::HeaderValue::from_static(PDF_MEDIA_TYPE),
        );
        let mut response = self
            .client
            .post(self.endpoint.clone())
            .headers(headers)
            .body(bytes)
            .send()
            .await
            .map_err(|_| unavailable())?;
        if response.status() == StatusCode::UNPROCESSABLE_ENTITY {
            return Ok(None);
        }
        if response.status() != StatusCode::OK
            || response
                .headers()
                .get(header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                != Some("text/plain; charset=utf-8")
            || response.headers().contains_key(header::CONTENT_ENCODING)
        {
            return Err(unavailable());
        }

        let length = response
            .content_length()
            .and_then(|size| usize::try_from(size).ok())
            .filter(|size| *size <= OUTPUT_LIMIT)
            .ok_or_else(unavailable)?;
        let mut output = Vec::new();
        while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
            if chunk.len() > length - output.len() {
                return Err(unavailable());
            }
            output.extend_from_slice(&chunk);
        }
        if output.len() != length {
            return Err(unavailable());
        }
        let text = String::from_utf8(output).map_err(|_| unavailable())?;
        Ok((!text.trim().is_empty()).then_some(text))
    }
}
