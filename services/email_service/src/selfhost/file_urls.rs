//! `EMAIL_ATTACHMENT_URLS=service`: signed same-origin URLs for attachment
//! downloads and draft uploads, replacing CloudFront signed URLs and
//! presigned object-storage uploads. The bucket stays private and the
//! browser needs no object-storage CORS.
//!
//! A URL is a bearer capability for one object until it expires, like the
//! URLs it replaces; the gateway additionally requires a signed-in session.

use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
};
use base64::Engine;
use hmac::{Hmac, Mac};
use sha2::{Digest, Sha256};

use crate::api::context::ApiContext;

/// Draft attachments are limited like provider sends.
pub(crate) const MAX_UPLOAD_BYTES: usize = 25 * 1024 * 1024 + 4096;
/// How long a draft upload URL stays valid.
const UPLOAD_TTL_SECONDS: u64 = 15 * 60;
const KEY_CONTEXT: &[u8] = b"macro/email/selfhost-file-urls/v1";

type HmacSha256 = Hmac<Sha256>;

/// Signs and serves attachment objects in the private attachment bucket.
pub struct SignedUrls {
    origin: String,
    key: [u8; 32],
    ttl_seconds: u64,
    bucket: String,
    s3: aws_sdk_s3::Client,
}

impl SignedUrls {
    /// `origin` is the workspace's https origin; the signing key is derived
    /// from the internal API key, so every replica signs alike.
    pub fn new(
        origin: &str,
        internal_api_key: &str,
        ttl_seconds: u64,
        bucket: String,
        s3: aws_sdk_s3::Client,
    ) -> anyhow::Result<Self> {
        let origin = origin.trim_end_matches('/');
        let parsed = url::Url::parse(origin)?;
        anyhow::ensure!(
            parsed.scheme() == "https" && parsed.path() == "/" && parsed.query().is_none(),
            "EMAIL_PUBLIC_ORIGIN must be an https origin"
        );
        let mut mac = HmacSha256::new_from_slice(internal_api_key.as_bytes())?;
        mac.update(KEY_CONTEXT);
        Ok(Self {
            origin: origin.to_owned(),
            key: mac.finalize().into_bytes().into(),
            ttl_seconds,
            bucket,
            s3,
        })
    }

    fn mac(&self, parts: &[&str]) -> HmacSha256 {
        let mut mac = HmacSha256::new_from_slice(&self.key).expect("HMAC takes any key length");
        for part in parts {
            mac.update(part.as_bytes());
            mac.update(&[0]);
        }
        mac
    }

    fn sign(&self, parts: &[&str]) -> String {
        hex(&self.mac(parts).finalize().into_bytes())
    }

    fn verify(&self, parts: &[&str], signature: &str) -> bool {
        decode_hex(signature).is_some_and(|bytes| self.mac(parts).verify_slice(&bytes).is_ok())
    }

    /// A download URL for `key`, valid for the configured TTL.
    pub fn download_url(&self, key: &str) -> anyhow::Result<String> {
        let expires = (now()? + self.ttl_seconds).to_string();
        let signature = self.sign(&["download", key, &expires]);
        Ok(format!(
            "{}/email/selfhost/files/{}?e={expires}&s={signature}",
            self.origin,
            path_key(key)
        ))
    }

    /// An upload URL for exactly these bytes (hex SHA-256 and size) and
    /// content type.
    pub fn upload_url(
        &self,
        key: &str,
        sha256: &str,
        size: i64,
        content_type: &str,
    ) -> anyhow::Result<String> {
        let expires = (now()? + UPLOAD_TTL_SECONDS).to_string();
        let size = size.to_string();
        let signature = self.sign(&["upload", key, sha256, &size, content_type, &expires]);
        Ok(format!(
            "{}/email/selfhost/uploads/{}?e={expires}&h={sha256}&n={size}&t={}&s={signature}",
            self.origin,
            path_key(key),
            urlencoding::encode(content_type),
        ))
    }
}

fn now() -> anyhow::Result<u64> {
    Ok(SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn decode_hex(value: &str) -> Option<Vec<u8>> {
    if !value.len().is_multiple_of(2) {
        return None;
    }
    (0..value.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(value.get(i..i + 2)?, 16).ok())
        .collect()
}

/// Object keys contain `/` and arbitrary file names; the gateway refuses
/// escaped delimiters in paths, so the key travels as one base64url segment.
fn path_key(key: &str) -> String {
    base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(key)
}

fn key_from_path(encoded: &str) -> Option<String> {
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD
        .decode(encoded)
        .ok()?;
    String::from_utf8(bytes).ok()
}

fn expired(expires: &str) -> bool {
    match (expires.parse::<u64>(), now()) {
        (Ok(expires), Ok(now)) => expires < now,
        _ => true,
    }
}

fn status(code: StatusCode) -> Response {
    let mut response = code.into_response();
    response.headers_mut().insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    response
}

#[derive(serde::Deserialize)]
pub(crate) struct DownloadQuery {
    e: String,
    s: String,
}

/// The file name the attachment cache key ends with:
/// `temp/{link}/{attachment id}-{file name}`.
fn file_name(key: &str) -> &str {
    let last = key.rsplit('/').next().unwrap_or(key);
    match last.get(36..37) {
        Some("-") => &last[37..],
        _ => last,
    }
}

/// Raster images, video and audio render inline; everything else downloads,
/// because the files share the app's origin.
fn inline(mime: &str) -> bool {
    matches!(
        mime,
        "image/png" | "image/jpeg" | "image/gif" | "image/webp" | "image/avif" | "image/bmp"
    ) || mime.starts_with("video/")
        || mime.starts_with("audio/")
}

/// `GET /email/selfhost/files/{key}?e=&s=`
#[tracing::instrument(name = "email.selfhost.file_download", skip_all, err(Debug))]
pub(crate) async fn download(
    State(ctx): State<ApiContext>,
    Path(encoded): Path<String>,
    Query(query): Query<DownloadQuery>,
) -> Result<Response, Response> {
    let Some(urls) = ctx.selfhost.file_urls.as_deref() else {
        return Err(status(StatusCode::NOT_FOUND));
    };
    let key = key_from_path(&encoded).ok_or_else(|| status(StatusCode::NOT_FOUND))?;
    if expired(&query.e) || !urls.verify(&["download", &key, &query.e], &query.s) {
        return Err(status(StatusCode::FORBIDDEN));
    }
    let object = urls
        .s3
        .get_object()
        .bucket(&urls.bucket)
        .key(&key)
        .send()
        .await
        .map_err(|error| {
            let missing = error
                .as_service_error()
                .is_some_and(|error| error.is_no_such_key());
            if missing {
                status(StatusCode::NOT_FOUND)
            } else {
                tracing::warn!("attachment object read failed");
                status(StatusCode::BAD_GATEWAY)
            }
        })?;
    let bytes = object
        .body
        .collect()
        .await
        .map_err(|_| status(StatusCode::BAD_GATEWAY))?
        .into_bytes();
    let name = file_name(&key);
    let mime = mime_guess::from_path(name)
        .first_or_octet_stream()
        .essence_str()
        .to_owned();
    let disposition = if inline(&mime) {
        "inline"
    } else {
        "attachment"
    };
    let mut response = bytes.into_response();
    let headers = response.headers_mut();
    let content_type = if inline(&mime) {
        HeaderValue::from_str(&mime).unwrap_or(HeaderValue::from_static("application/octet-stream"))
    } else {
        HeaderValue::from_static("application/octet-stream")
    };
    headers.insert(header::CONTENT_TYPE, content_type);
    if let Ok(value) = HeaderValue::from_str(&format!(
        "{disposition}; filename*=UTF-8''{}",
        urlencoding::encode(name)
    )) {
        headers.insert(header::CONTENT_DISPOSITION, value);
    }
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("sandbox; default-src 'none'"),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("private, no-store"),
    );
    Ok(response)
}

#[derive(serde::Deserialize)]
pub(crate) struct UploadQuery {
    e: String,
    h: String,
    n: String,
    t: String,
    s: String,
}

/// `PUT /email/selfhost/uploads/{key}?…`: the browser's draft attachment
/// upload. Stores exactly the reserved bytes, with the SHA-256 checksum the
/// draft attachment service verifies afterwards.
#[tracing::instrument(name = "email.selfhost.file_upload", skip_all, err(Debug))]
pub(crate) async fn upload(
    State(ctx): State<ApiContext>,
    Path(encoded): Path<String>,
    Query(query): Query<UploadQuery>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<StatusCode, Response> {
    let Some(urls) = ctx.selfhost.file_urls.as_deref() else {
        return Err(status(StatusCode::NOT_FOUND));
    };
    let key = key_from_path(&encoded).ok_or_else(|| status(StatusCode::NOT_FOUND))?;
    if expired(&query.e)
        || !urls.verify(
            &["upload", &key, &query.h, &query.n, &query.t, &query.e],
            &query.s,
        )
    {
        return Err(status(StatusCode::FORBIDDEN));
    }
    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let digest = Sha256::digest(&body);
    if content_type != query.t
        || body.len().to_string() != query.n
        || hex(&digest) != query.h.to_ascii_lowercase()
    {
        return Err(status(StatusCode::BAD_REQUEST));
    }
    // The bytes were checked above. Record their digest as object metadata,
    // which every S3-compatible store keeps, rather than relying on the
    // store's support for additional checksums.
    urls.s3
        .put_object()
        .bucket(&urls.bucket)
        .key(&key)
        .content_type(content_type)
        .metadata(SHA256_METADATA, hex(&digest))
        .body(body.into())
        .send()
        .await
        .map_err(|_| {
            tracing::warn!("draft attachment object write failed");
            status(StatusCode::BAD_GATEWAY)
        })?;
    Ok(StatusCode::OK)
}

/// User metadata the upload route stores the verified SHA-256 under.
const SHA256_METADATA: &str = "sha256";

impl SignedUrls {
    /// Whether the upload route stored exactly these bytes at `key`: its
    /// size and the digest it verified before writing. Only this service
    /// writes the draft keys of the private bucket.
    pub async fn uploaded(&self, key: &str, size: i64, sha256: &str) -> anyhow::Result<bool> {
        let head = self
            .s3
            .head_object()
            .bucket(&self.bucket)
            .key(key)
            .send()
            .await?;
        let digest = head
            .metadata()
            .and_then(|metadata| metadata.get(SHA256_METADATA));
        Ok(head.content_length() == Some(size)
            && digest.is_some_and(|digest| digest.eq_ignore_ascii_case(sha256)))
    }
}

#[cfg(test)]
mod test {
    use super::*;

    fn urls() -> SignedUrls {
        let config = aws_sdk_s3::Config::builder()
            .behavior_version(aws_sdk_s3::config::BehaviorVersion::latest())
            .build();
        SignedUrls::new(
            "https://workspace.example",
            "internal-key",
            3600,
            "bucket".into(),
            aws_sdk_s3::Client::from_conf(config),
        )
        .unwrap()
    }

    #[test]
    fn a_signature_covers_every_part() {
        let urls = urls();
        let signature = urls.sign(&["download", "temp/a/b", "9"]);
        assert!(urls.verify(&["download", "temp/a/b", "9"], &signature));
        assert!(!urls.verify(&["download", "temp/a/c", "9"], &signature));
        assert!(!urls.verify(&["upload", "temp/a/b", "9"], &signature));
        assert!(!urls.verify(&["download", "temp/a/b", "9"], "zz"));
    }

    #[test]
    fn the_file_name_follows_the_attachment_id() {
        assert_eq!(
            file_name("temp/l/0190c5b2-1f00-7000-8000-000000000000-report.pdf"),
            "report.pdf"
        );
        assert_eq!(file_name("draft/key"), "key");
    }

    #[test]
    fn only_https_origins_sign() {
        let config = aws_sdk_s3::Config::builder()
            .behavior_version(aws_sdk_s3::config::BehaviorVersion::latest())
            .build();
        assert!(
            SignedUrls::new(
                "http://workspace.example",
                "k",
                60,
                "b".into(),
                aws_sdk_s3::Client::from_conf(config),
            )
            .is_err()
        );
        let url = urls().download_url("temp/a/b c").unwrap();
        let (path, _) = url
            .strip_prefix("https://workspace.example/email/selfhost/files/")
            .unwrap()
            .split_once("?e=")
            .unwrap();
        assert!(
            path.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        );
        assert_eq!(key_from_path(path).as_deref(), Some("temp/a/b c"));
    }
}
