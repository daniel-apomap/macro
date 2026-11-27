use super::*;
use axum::body::to_bytes;
use tokio::sync::Semaphore;

#[test]
fn accepts_only_bounded_base64url_utf8_filenames() {
    let mut headers = HeaderMap::new();
    assert!(upload_filename(&headers).is_err());
    headers.insert(FILENAME_HEADER, HeaderValue::from_static("report.html"));
    assert!(upload_filename(&headers).is_err());
    headers.insert(FILENAME_HEADER, HeaderValue::from_static("_w"));
    assert!(upload_filename(&headers).is_err());
    headers.insert(
        FILENAME_HEADER,
        HeaderValue::from_str(&URL_SAFE_NO_PAD.encode([b'a'; MAX_NAME_BYTES + 1]))
            .expect("valid header"),
    );
    assert!(upload_filename(&headers).is_err());
    headers.insert(FILENAME_HEADER, HeaderValue::from_static("Y2Fmw6kuaHRtbA"));
    assert_eq!(
        upload_filename(&headers).expect("UTF-8 filename"),
        "café.html"
    );
}

#[tokio::test]
async fn download_is_an_attachment_and_holds_its_slot_until_bytes_are_dropped() -> anyhow::Result<()>
{
    let permits = Arc::new(Semaphore::new(1));
    let permit = permits.clone().try_acquire_owned()?;
    let response = download_response("café \"a\"+*.html", b"<html/>".to_vec(), permit)
        .expect("valid response");
    assert_eq!(
        response.headers()[header::CONTENT_TYPE],
        "application/octet-stream"
    );
    assert_eq!(
        response.headers()[header::X_CONTENT_TYPE_OPTIONS],
        "nosniff"
    );
    assert_eq!(
        response.headers()[header::CONTENT_DISPOSITION],
        "attachment; filename=\"download\"; filename*=UTF-8''caf%C3%A9%20%22a%22%2B%2A.html"
    );
    assert_eq!(
        response.headers()[header::CONTENT_SECURITY_POLICY],
        "sandbox; default-src 'none'"
    );
    assert_eq!(
        response.headers()["cross-origin-resource-policy"],
        "same-origin"
    );
    let body = to_bytes(response.into_body(), 128).await?;
    assert_eq!(body.as_ref(), b"<html/>");
    assert_eq!(permits.available_permits(), 0);
    drop(body);
    assert_eq!(permits.available_permits(), 1);
    Ok(())
}
