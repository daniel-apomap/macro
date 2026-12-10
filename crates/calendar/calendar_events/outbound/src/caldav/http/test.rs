use super::*;
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{header, method, path},
};

fn lab(server: &MockServer) -> (CalDavHttp, ServerOrigin) {
    let origins = AllowedOrigins::parse(&server.uri(), true).unwrap();
    let server_origin = origins.server_of(&server.uri()).unwrap();
    (CalDavHttp::new(origins).unwrap(), server_origin)
}

fn get<'a>(path: &'a str, addressed: Addressed) -> DavRequest<'a> {
    DavRequest {
        method: Method::GET,
        path,
        addressed,
        depth: None,
        body: None,
        precondition: Precondition::None,
        success: &[StatusCode::OK],
        limit: 64,
    }
}

#[test]
fn origins_accept_only_bare_https_unless_the_lab_allows_http() {
    assert!(AllowedOrigins::parse("https://dav.example.org", false).is_ok());
    assert!(AllowedOrigins::parse("http://127.0.0.1:5232", false).is_err());
    assert!(AllowedOrigins::parse("http://127.0.0.1:5232", true).is_ok());
    assert!(AllowedOrigins::parse("https://dav.example.org/caldav/", false).is_err());
    assert!(AllowedOrigins::parse("https://user:pw@dav.example.org", false).is_err());
    assert!(AllowedOrigins::parse("", false).unwrap().is_empty());
}

#[test]
fn server_of_refuses_other_origins_and_userinfo() {
    let origins = AllowedOrigins::parse("https://dav.example.org", false).unwrap();
    assert!(
        origins
            .server_of("https://dav.example.org/caldav/1/events/")
            .is_ok()
    );
    assert_eq!(
        origins.server_of("https://evil.example.org/caldav/"),
        Err(CalDavError::Address)
    );
    assert_eq!(
        origins.server_of("https://dav.example.org:8443/caldav/"),
        Err(CalDavError::Address)
    );
    assert_eq!(
        origins.server_of("https://u:p@dav.example.org/caldav/"),
        Err(CalDavError::Address)
    );
}

#[test]
fn paths_reject_traversal_and_encoded_delimiters() {
    let origins = AllowedOrigins::parse("https://dav.example.org", false).unwrap();
    let server = origins.server_of("https://dav.example.org").unwrap();
    assert_eq!(server.path_of("/cal/a.ics").unwrap(), "/cal/a.ics");
    assert_eq!(
        server.path_of("https://dav.example.org/cal/a.ics").unwrap(),
        "/cal/a.ics"
    );
    assert!(
        server
            .path_of("https://other.example.org/cal/a.ics")
            .is_err()
    );
    assert!(server.path_of("/cal/a%2Fb.ics").is_err());
    assert!(server.path_of("/cal/a%25.ics").is_err());
    assert!(server.path_of("/cal/a.ics?x=1").is_err());
}

#[test]
fn members_sit_directly_under_their_collection() {
    assert!(member_of("/cal/", "/cal/a.ics").is_ok());
    assert!(member_of("/cal/", "/cal/sub/a.ics").is_err());
    assert!(member_of("/cal/", "/cal/").is_err());
    assert!(member_of("/cal/", "/other/a.ics").is_err());
}

#[test]
fn only_strong_etags_are_kept() {
    assert!(EntityTag::strong("\"abc-1\"").is_some());
    assert!(EntityTag::strong("W/\"abc\"").is_none());
    assert!(EntityTag::strong("abc").is_none());
    assert!(EntityTag::strong("\"a\"b\"").is_none());
}

#[test]
fn statuses_map_by_what_was_addressed() {
    let headers = HeaderMap::new();
    let kind = |status, addressed, body: &[u8]| {
        classify(
            StatusCode::from_u16(status).unwrap(),
            &headers,
            addressed,
            body,
        )
    };
    assert_eq!(kind(401, Addressed::Member, b""), CalDavError::Unauthorized);
    assert_eq!(
        kind(403, Addressed::Collection, b""),
        CalDavError::Forbidden
    );
    assert_eq!(
        kind(
            403,
            Addressed::Collection,
            b"<d:error xmlns:d=\"DAV:\"><d:valid-sync-token/></d:error>"
        ),
        CalDavError::SyncTokenExpired
    );
    assert_eq!(
        kind(409, Addressed::Collection, b""),
        CalDavError::SyncTokenExpired
    );
    assert_eq!(
        kind(404, Addressed::Collection, b""),
        CalDavError::CollectionGone
    );
    assert_eq!(
        kind(410, Addressed::Collection, b""),
        CalDavError::CollectionGone
    );
    assert_eq!(kind(404, Addressed::Member, b""), CalDavError::Missing);
    assert_eq!(kind(412, Addressed::Member, b""), CalDavError::Conflict);
    assert_eq!(kind(502, Addressed::Member, b""), CalDavError::Transient);
    assert_eq!(
        kind(301, Addressed::Member, b""),
        CalDavError::Redirect(None)
    );
    assert_eq!(kind(400, Addressed::Member, b""), CalDavError::Refused);
}

#[test]
fn retry_after_is_clamped_to_fifteen_minutes() {
    let mut headers = HeaderMap::new();
    headers.insert(RETRY_AFTER, HeaderValue::from_static("120"));
    assert_eq!(
        classify(
            StatusCode::TOO_MANY_REQUESTS,
            &headers,
            Addressed::Member,
            b""
        ),
        CalDavError::Throttled(Some(Duration::from_secs(120)))
    );
    headers.insert(RETRY_AFTER, HeaderValue::from_static("86400"));
    assert_eq!(
        classify(
            StatusCode::SERVICE_UNAVAILABLE,
            &headers,
            Addressed::Member,
            b""
        ),
        CalDavError::Throttled(Some(Duration::from_secs(900)))
    );
}

#[tokio::test]
async fn sends_the_sensitive_authorization_and_reads_headers() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .and(header("authorization", "Basic dTpw"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"v1\"")
                .set_body_string("BEGIN:VCALENDAR"),
        )
        .mount(&server)
        .await;
    let (http, origin) = lab(&server);
    let auth = CalDavAuth::from_header("Basic dTpw").unwrap();
    assert_eq!(format!("{auth:?}"), "CalDavAuth(<redacted>)");

    let reply = http
        .send(&origin, &auth, get("/cal/a.ics", Addressed::Member))
        .await
        .unwrap();

    assert_eq!(reply.etag.as_deref(), Some("\"v1\""));
    assert_eq!(reply.body, b"BEGIN:VCALENDAR");
}

#[tokio::test]
async fn oversized_bodies_are_errors_not_truncations() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(200).set_body_string("x".repeat(65)))
        .mount(&server)
        .await;
    let (http, origin) = lab(&server);
    let auth = CalDavAuth::from_header("Basic dTpw").unwrap();

    let result = http
        .send(&origin, &auth, get("/cal/a.ics", Addressed::Member))
        .await;

    assert_eq!(result.unwrap_err(), CalDavError::Unsupported);
}

#[tokio::test]
async fn redirects_are_never_followed() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .respond_with(ResponseTemplate::new(301).insert_header("location", "/elsewhere/"))
        .mount(&server)
        .await;
    let (http, origin) = lab(&server);
    let auth = CalDavAuth::from_header("Basic dTpw").unwrap();

    let result = http
        .send(&origin, &auth, get("/cal/", Addressed::Collection))
        .await;

    assert_eq!(
        result.unwrap_err(),
        CalDavError::Redirect(Some("/elsewhere/".into()))
    );
}
