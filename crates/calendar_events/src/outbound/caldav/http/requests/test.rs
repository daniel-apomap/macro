use std::time::Duration;

use chrono::{TimeZone, Utc};
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{body_string_contains, header, header_exists, method, path},
};

use super::*;
use crate::outbound::caldav::http::AllowedOrigins;
use crate::test_spans::recorded_span;

const EVENT: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//test//EN\r\nBEGIN:VEVENT\r\nUID:uid-1\r\nDTSTART:20260105T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

fn lab(server: &MockServer) -> (CalDavHttp, ServerOrigin, CalDavAuth) {
    let origins = AllowedOrigins::parse(&server.uri(), true).unwrap();
    let origin = origins.server_of(&server.uri()).unwrap();
    let auth = CalDavAuth::from_header("Basic dTpw").unwrap();
    (CalDavHttp::new(origins).unwrap(), origin, auth)
}

fn multistatus(inner: &str) -> ResponseTemplate {
    ResponseTemplate::new(207)
        .insert_header("content-type", "application/xml; charset=utf-8")
        .set_body_string(format!(
            r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">{inner}</d:multistatus>"#
        ))
}

fn fetched(href: &str, etag: Option<&str>, body: &str) -> FetchedResource {
    FetchedResource {
        href: href.to_owned(),
        etag: etag.and_then(EntityTag::strong),
        body: body.as_bytes().to_vec(),
    }
}

#[tokio::test]
async fn initial_sync_lists_members_and_the_token() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(path("/cal/"))
        .and(header("depth", "0"))
        .and(body_string_contains("<d:sync-token></d:sync-token>"))
        .respond_with(multistatus(
            r#"<d:response><d:href>/cal/</d:href><d:propstat><d:prop><d:getetag/></d:prop>
               <d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>
               <d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>
               <d:getetag>"a-1"</d:getetag></d:prop>
               <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
               <d:sync-token>t1</d:sync-token>"#,
        ))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let page = http
        .sync_collection(&origin, &auth, "/cal/", None)
        .await
        .unwrap();

    assert_eq!(
        page,
        SyncPage {
            members: vec![Member {
                href: "/cal/a.ics".into(),
                etag: Some("\"a-1\"".into()),
            }],
            removed: vec![],
            token: Some("t1".into()),
        }
    );
}

#[tokio::test]
async fn incremental_sync_reports_removed_members_and_skips_foreign_hrefs() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(path("/cal/"))
        .and(body_string_contains("<d:sync-token>t1</d:sync-token>"))
        .respond_with(multistatus(
            r#"<d:response><d:href>/cal/b.ics</d:href>
               <d:status>HTTP/1.1 404 Not Found</d:status></d:response>
               <d:response><d:href>/other/x.ics</d:href><d:propstat><d:prop>
               <d:getetag>"x"</d:getetag></d:prop>
               <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
               <d:sync-token>t2</d:sync-token>"#,
        ))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let page = http
        .sync_collection(&origin, &auth, "/cal/", Some("t1"))
        .await
        .unwrap();

    assert!(page.members.is_empty());
    assert_eq!(page.removed, vec!["/cal/b.ics".to_owned()]);
    assert_eq!(page.token.as_deref(), Some("t2"));
}

#[tokio::test]
async fn truncated_sync_pages_are_followed_to_the_end() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(body_string_contains("<d:sync-token></d:sync-token>"))
        .respond_with(multistatus(
            r#"<d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>
               <d:getetag>"a-1"</d:getetag></d:prop>
               <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
               <d:response><d:href>/cal/</d:href>
               <d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response>
               <d:sync-token>p1</d:sync-token>"#,
        ))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("REPORT"))
        .and(body_string_contains("<d:sync-token>p1</d:sync-token>"))
        .respond_with(multistatus(
            r#"<d:response><d:href>/cal/b.ics</d:href><d:propstat><d:prop>
               <d:getetag>"b-1"</d:getetag></d:prop>
               <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
               <d:response><d:href>/cal/a.ics</d:href>
               <d:status>HTTP/1.1 404 Not Found</d:status></d:response>
               <d:sync-token>t2</d:sync-token>"#,
        ))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let page = http
        .sync_collection(&origin, &auth, "/cal/", None)
        .await
        .unwrap();

    assert_eq!(
        page.members,
        vec![Member {
            href: "/cal/b.ics".into(),
            etag: Some("\"b-1\"".into()),
        }]
    );
    assert_eq!(page.removed, vec!["/cal/a.ics".to_owned()]);
    assert_eq!(page.token.as_deref(), Some("t2"));
}

#[tokio::test]
async fn an_invalid_sync_token_expires_the_listing() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(path("/cal/"))
        .respond_with(
            ResponseTemplate::new(403)
                .set_body_string(r#"<d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>"#),
        )
        .mount(&server)
        .await;
    Mock::given(method("REPORT"))
        .and(path("/other/"))
        .respond_with(ResponseTemplate::new(409))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let forbidden = http
        .sync_collection(&origin, &auth, "/cal/", Some("stale"))
        .await;
    let conflict = http
        .sync_collection(&origin, &auth, "/other/", Some("stale"))
        .await;

    assert_eq!(forbidden, Err(CalDavError::SyncTokenExpired));
    assert_eq!(conflict, Err(CalDavError::SyncTokenExpired));
}

#[tokio::test]
async fn calendar_query_lists_members_in_the_window() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(path("/cal/"))
        .and(header("depth", "1"))
        .and(body_string_contains(
            r#"<c:time-range start="20260101T000000Z" end="20260201T000000Z"/>"#,
        ))
        .respond_with(multistatus(
            r#"<d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>
               <d:getetag>"a-1"</d:getetag></d:prop>
               <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
               <d:response><d:href>/cal/b.ics</d:href><d:propstat><d:prop>
               <d:getetag/></d:prop>
               <d:status>HTTP/1.1 404 Not Found</d:status></d:propstat></d:response>
               <d:response><d:href>/cal/gone.ics</d:href>
               <d:status>HTTP/1.1 404 Not Found</d:status></d:response>"#,
        ))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);
    let starts_at = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    let ends_at = Utc.with_ymd_and_hms(2026, 2, 1, 0, 0, 0).unwrap();
    let range = OccurrenceRange {
        starts_at,
        ends_at,
        start_date: starts_at.date_naive(),
        end_date: ends_at.date_naive(),
    };

    let members = http
        .query_window(&origin, &auth, "/cal/", &range)
        .await
        .unwrap();

    assert_eq!(
        members,
        vec![
            Member {
                href: "/cal/a.ics".into(),
                etag: Some("\"a-1\"".into()),
            },
            Member {
                href: "/cal/b.ics".into(),
                etag: None,
            },
        ]
    );
}

#[tokio::test]
async fn multiget_returns_found_and_missing_members_in_order() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(path("/cal/"))
        .and(body_string_contains("calendar-multiget"))
        .respond_with(multistatus(&format!(
            r#"<d:response><d:href>/cal/b.ics</d:href>
               <d:status>HTTP/1.1 404 Not Found</d:status></d:response>
               <d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>
               <d:getetag>"a-1"</d:getetag><c:calendar-data>{EVENT}</c:calendar-data></d:prop>
               <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"#
        )))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);
    let hrefs = vec!["/cal/a.ics".to_owned(), "/cal/b.ics".to_owned()];

    let results = http
        .multiget(&origin, &auth, "/cal/", &hrefs)
        .await
        .unwrap();

    assert_eq!(results.len(), 2);
    let Fetched::Found(found) = &results[0] else {
        panic!("a.ics was not found");
    };
    assert_eq!(found.href, "/cal/a.ics");
    assert_eq!(found.etag.as_ref().map(EntityTag::as_str), Some("\"a-1\""));
    assert!(String::from_utf8_lossy(&found.body).contains("UID:uid-1"));
    assert_eq!(results[1], Fetched::Missing("/cal/b.ics".into()));
}

#[tokio::test]
async fn an_oversized_multiget_answer_splits_its_batch() {
    let server = MockServer::start().await;
    // Mounted first, so it answers the combined batch before the
    // single-member mocks can.
    Mock::given(method("REPORT"))
        .and(body_string_contains("/cal/a.ics"))
        .and(body_string_contains("/cal/b.ics"))
        .respond_with(
            ResponseTemplate::new(207).set_body_string("x".repeat(MAX_MULTIGET_BYTES + 1)),
        )
        .up_to_n_times(1)
        .expect(1)
        .mount(&server)
        .await;
    for name in ["a", "b"] {
        Mock::given(method("REPORT"))
            .and(body_string_contains(format!("/cal/{name}.ics")))
            .respond_with(multistatus(&format!(
                r#"<d:response><d:href>/cal/{name}.ics</d:href><d:propstat><d:prop>
                   <d:getetag>"{name}-1"</d:getetag><c:calendar-data>{EVENT}</c:calendar-data>
                   </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>"#
            )))
            .expect(1)
            .mount(&server)
            .await;
    }
    let (http, origin, auth) = lab(&server);
    let hrefs = vec!["/cal/a.ics".to_owned(), "/cal/b.ics".to_owned()];

    let results = http
        .multiget(&origin, &auth, "/cal/", &hrefs)
        .await
        .unwrap();

    let found: Vec<(String, Option<String>)> = results
        .into_iter()
        .map(|result| match result {
            Fetched::Found(resource) => (
                resource.href,
                resource.etag.map(|tag| tag.as_str().to_owned()),
            ),
            Fetched::Missing(href) => (href, None),
        })
        .collect();
    assert_eq!(
        found,
        vec![
            ("/cal/a.ics".to_owned(), Some("\"a-1\"".to_owned())),
            ("/cal/b.ics".to_owned(), Some("\"b-1\"".to_owned())),
        ]
    );
}

#[tokio::test]
async fn a_member_left_out_of_a_multiget_is_read_on_its_own() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .respond_with(multistatus(""))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let results = http
        .multiget(&origin, &auth, "/cal/", &["/cal/a.ics".to_owned()])
        .await
        .unwrap();

    assert_eq!(results, vec![Fetched::Missing("/cal/a.ics".into())]);
}

#[tokio::test]
async fn get_keeps_only_strong_etags_and_maps_404_to_missing() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "W/\"weak\"")
                .set_body_string(EVENT),
        )
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cal/b.ics"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let found = http
        .get(&origin, &auth, "/cal/", "/cal/a.ics")
        .await
        .unwrap();
    let missing = http
        .get(&origin, &auth, "/cal/", "/cal/b.ics")
        .await
        .unwrap();
    let outside = http.get(&origin, &auth, "/cal/", "/other/a.ics").await;

    assert_eq!(found, Fetched::Found(fetched("/cal/a.ics", None, EVENT)));
    assert_eq!(missing, Fetched::Missing("/cal/b.ics".into()));
    assert_eq!(outside, Err(CalDavError::Address));
}

#[tokio::test]
async fn statuses_map_to_their_error_kinds() {
    let server = MockServer::start().await;
    let answers = [
        ("/cal/401.ics", ResponseTemplate::new(401)),
        ("/cal/403.ics", ResponseTemplate::new(403)),
        (
            "/cal/429.ics",
            ResponseTemplate::new(429).insert_header("retry-after", "30"),
        ),
        ("/cal/503.ics", ResponseTemplate::new(503)),
    ];
    for (resource, answer) in answers {
        Mock::given(method("GET"))
            .and(path(resource))
            .respond_with(answer)
            .mount(&server)
            .await;
    }
    let (http, origin, auth) = lab(&server);

    assert_eq!(
        http.get(&origin, &auth, "/cal/", "/cal/401.ics").await,
        Err(CalDavError::Unauthorized)
    );
    assert_eq!(
        http.get(&origin, &auth, "/cal/", "/cal/403.ics").await,
        Err(CalDavError::Forbidden)
    );
    assert_eq!(
        http.get(&origin, &auth, "/cal/", "/cal/429.ics").await,
        Err(CalDavError::Throttled(Some(Duration::from_secs(30))))
    );
    assert_eq!(
        http.get(&origin, &auth, "/cal/", "/cal/503.ics").await,
        Err(CalDavError::Throttled(None))
    );
}

#[tokio::test]
async fn put_new_creates_only_and_reports_an_existing_resource_as_a_conflict() {
    let server = MockServer::start().await;
    Mock::given(method("PUT"))
        .and(path("/cal/macro-1.ics"))
        .and(header("if-none-match", "*"))
        .respond_with(ResponseTemplate::new(412))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let existing = http
        .put_new(&origin, &auth, "/cal/", "macro-1.ics", EVENT.as_bytes())
        .await;
    let traversal = http
        .put_new(&origin, &auth, "/cal/", "../macro-1.ics", EVENT.as_bytes())
        .await;

    assert_eq!(existing, Err(CalDavError::Conflict));
    assert_eq!(traversal, Err(CalDavError::Address));
}

#[tokio::test]
async fn a_put_without_an_etag_reports_none_and_validates_its_location() {
    let server = MockServer::start().await;
    Mock::given(method("PUT"))
        .and(path("/cal/macro-1.ics"))
        .respond_with(ResponseTemplate::new(201).insert_header("location", "/cal/stored.ics"))
        .mount(&server)
        .await;
    Mock::given(method("PUT"))
        .and(path("/cal/macro-2.ics"))
        .respond_with(
            ResponseTemplate::new(201)
                .insert_header("location", "https://elsewhere.example.org/cal/x.ics")
                .insert_header("schedule-tag", "\"s1\""),
        )
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let rewritten = http
        .put_new(&origin, &auth, "/cal/", "macro-1.ics", EVENT.as_bytes())
        .await
        .unwrap();
    let foreign = http
        .put_new(&origin, &auth, "/cal/", "macro-2.ics", EVENT.as_bytes())
        .await
        .unwrap();

    assert_eq!(
        rewritten,
        PutOutcome {
            etag: None,
            location: Some("/cal/stored.ics".into()),
            schedule_tag: None,
        }
    );
    assert_eq!(foreign.location, None);
    assert_eq!(foreign.schedule_tag.as_deref(), Some("\"s1\""));
}

#[tokio::test]
async fn put_if_match_sends_the_read_etag_and_maps_412_to_conflict() {
    let server = MockServer::start().await;
    Mock::given(method("PUT"))
        .and(path("/cal/a.ics"))
        .and(header("if-match", "\"v1\""))
        .respond_with(ResponseTemplate::new(412))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);
    let resource = ResourceRef::matched(
        &fetched("/cal/a.ics", Some("\"v1\""), EVENT),
        "/cal/",
        "uid-1",
    )
    .unwrap();

    let result = http
        .put_if_match(&origin, &auth, &resource, EVENT.as_bytes())
        .await;

    assert_eq!(result, Err(CalDavError::Conflict));
}

#[tokio::test]
async fn writes_without_a_strong_etag_are_refused_before_any_request() {
    let server = MockServer::start().await;
    let (http, origin, auth) = lab(&server);
    let resource =
        ResourceRef::matched(&fetched("/cal/a.ics", None, EVENT), "/cal/", "uid-1").unwrap();

    let put = http
        .put_if_match(&origin, &auth, &resource, EVENT.as_bytes())
        .await;
    let delete = http.delete_if_match(&origin, &auth, &resource).await;

    assert_eq!(put, Err(CalDavError::Unsupported));
    assert_eq!(delete, Err(CalDavError::Unsupported));
    assert!(server.received_requests().await.unwrap().is_empty());
}

#[tokio::test]
async fn deleting_a_resource_already_gone_succeeds() {
    let server = MockServer::start().await;
    Mock::given(method("DELETE"))
        .and(path("/cal/a.ics"))
        .and(header_exists("if-match"))
        .respond_with(ResponseTemplate::new(404))
        .expect(1)
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);
    let resource = ResourceRef::matched(
        &fetched("/cal/a.ics", Some("\"v1\""), EVENT),
        "/cal/",
        "uid-1",
    )
    .unwrap();

    assert_eq!(
        http.delete_if_match(&origin, &auth, &resource).await,
        Ok(())
    );
}

#[test]
fn a_resource_ref_requires_every_event_to_carry_the_expected_uid() {
    let other_uid = EVENT.replace("UID:uid-1", "UID:uid-2");
    let mixed = EVENT.replace(
        "END:VCALENDAR",
        "BEGIN:VEVENT\r\nUID:uid-2\r\nRECURRENCE-ID:20260112T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR",
    );
    let task = "BEGIN:VCALENDAR\r\nBEGIN:VTODO\r\nUID:uid-1\r\nEND:VTODO\r\nEND:VCALENDAR\r\n";

    let matched = ResourceRef::matched(
        &fetched("/cal/a.ics", Some("\"v1\""), EVENT),
        "/cal/",
        "uid-1",
    )
    .unwrap();
    assert_eq!(matched.href(), "/cal/a.ics");
    assert_eq!(matched.uid(), "uid-1");
    assert_eq!(matched.etag().map(EntityTag::as_str), Some("\"v1\""));

    for body in [other_uid.as_str(), mixed.as_str(), task, "not ical"] {
        assert_eq!(
            ResourceRef::matched(
                &fetched("/cal/a.ics", Some("\"v1\""), body),
                "/cal/",
                "uid-1"
            ),
            None
        );
    }
    assert_eq!(
        ResourceRef::matched(
            &fetched("/other/a.ics", Some("\"v1\""), EVENT),
            "/cal/",
            "uid-1"
        ),
        None
    );
}

#[tokio::test]
async fn request_spans_never_record_credentials_hrefs_or_bodies() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/cal/secret-event.ics"))
        .respond_with(ResponseTemplate::new(200).set_body_string(EVENT))
        .mount(&server)
        .await;
    let (http, origin, _) = lab(&server);
    let auth = CalDavAuth::from_header("Basic c2VjcmV0LXZhbHVl").unwrap();

    let span = recorded_span("caldav.request", async {
        let fetched = http
            .get(&origin, &auth, "/cal/", "/cal/secret-event.ics")
            .await;
        assert!(fetched.is_ok());
    })
    .await;

    let recorded = format!("{span:?}");
    assert!(recorded.contains("GET"));
    assert!(!recorded.contains("c2VjcmV0LXZhbHVl"));
    assert!(!recorded.contains("secret-event"));
    assert!(!recorded.contains("uid-1"));
}
