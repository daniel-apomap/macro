use super::*;

#[test]
fn parses_the_range_shapes_used_by_binary_clients() {
    let mut headers = HeaderMap::new();
    assert_eq!(parse_range(&headers), Ok(None));
    for (value, expected) in [
        ("bytes=0-7", PdfRange::From(0, Some(7))),
        ("bytes=7-", PdfRange::From(7, None)),
        ("bytes=-7", PdfRange::Suffix(7)),
    ] {
        headers.insert(header::RANGE, HeaderValue::from_static(value));
        assert_eq!(parse_range(&headers), Ok(Some(expected)));
    }
}

#[test]
fn rejects_multiple_and_non_byte_ranges() {
    let mut headers = HeaderMap::new();
    for value in [
        "bytes=0-7,8-9",
        "bytes=+0-7",
        "bytes=-",
        "bytes=18446744073709551616-",
        "items=0-7",
    ] {
        headers.insert(header::RANGE, HeaderValue::from_static(value));
        assert_eq!(parse_range(&headers), Err(StatusCode::BAD_REQUEST));
    }
    headers.insert(header::RANGE, HeaderValue::from_static("bytes=0-7"));
    headers.append(header::RANGE, HeaderValue::from_static("bytes=8-9"));
    assert_eq!(parse_range(&headers), Err(StatusCode::BAD_REQUEST));
}

#[test]
fn reports_total_size_only_for_an_unsatisfiable_range() {
    let response = DocumentRejection(PdfReadError::Unsatisfiable(80)).into_response();
    assert_eq!(response.status(), StatusCode::RANGE_NOT_SATISFIABLE);
    assert_eq!(response.headers()[header::CONTENT_RANGE], "bytes */80");
    let response = DocumentRejection(PdfReadError::NotFound).into_response();
    assert_eq!(response.status(), StatusCode::NOT_FOUND);
    assert!(!response.headers().contains_key(header::CONTENT_RANGE));
}
