use chrono::{TimeZone, Utc};
use chrono_tz::Tz;
use uuid::Uuid;
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{method, path},
};

use super::*;
use crate::domain::models::CalendarProvider;
use crate::outbound::caldav::http::AllowedOrigins;

const EVENT: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:uid-1\r\nDTSTART:20260310T090000Z\r\nDTEND:20260310T100000Z\r\nSUMMARY:Plan\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
const TASK: &str =
    "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VTODO\r\nUID:task-1\r\nEND:VTODO\r\nEND:VCALENDAR\r\n";
const AUTH: &str = "Basic dTpw";

fn reader(server: &MockServer) -> CalDavReader {
    let origins = AllowedOrigins::parse(&server.uri(), true).unwrap();
    CalDavReader::new(CalDavHttp::new(origins).unwrap())
}

fn target() -> ProviderCalendarTarget {
    let starts_at = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    let ends_at = Utc.with_ymd_and_hms(2027, 1, 1, 0, 0, 0).unwrap();
    ProviderCalendarTarget {
        binding: None,
        provider: CalendarProvider::CalDav,
        owner_id: "macro|ana@example.org".into(),
        email_link_id: Uuid::from_u128(1),
        account_id: Uuid::from_u128(2),
        calendar_id: Uuid::from_u128(3),
        provider_calendar_id: "/cal/".into(),
        observed_access_role: Some("owner".into()),
        is_read_only: false,
        range: OccurrenceRange {
            starts_at,
            ends_at,
            start_date: starts_at.date_naive(),
            end_date: ends_at.date_naive(),
        },
    }
}

fn ctx() -> NormalizeContext {
    NormalizeContext {
        addresses: vec!["ana@example.org".into()],
        link_email: "ana@example.org".into(),
        calendar_time_zone: Some(Tz::Europe__Berlin),
    }
}

#[tokio::test]
async fn read_normalizes_multiget_results_in_request_order() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .and(path("/cal/"))
        .respond_with(
            ResponseTemplate::new(207).set_body_string(format!(
                r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
                   <d:response><d:href>/cal/gone.ics</d:href>
                   <d:status>HTTP/1.1 404 Not Found</d:status></d:response>
                   <d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>
                   <d:getetag>"a-1"</d:getetag><c:calendar-data>{EVENT}</c:calendar-data>
                   </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
                   </d:multistatus>"#
            )),
        )
        .expect(1)
        .mount(&server)
        .await;
    let reader = reader(&server);
    let hrefs = vec![
        "/cal/a.ics".to_owned(),
        "/other/x.ics".to_owned(),
        "/cal/gone.ics".to_owned(),
    ];

    let results = reader
        .read(AUTH, &server.uri(), &target(), &ctx(), &hrefs)
        .await
        .unwrap();

    assert_eq!(results.len(), 3);
    assert_eq!(results[0].0, "/cal/a.ics");
    let CalDavRead::Refreshed {
        etag,
        ical_uid,
        upsert,
        ..
    } = &results[0].1
    else {
        panic!("a.ics was not refreshed");
    };
    assert_eq!(etag.as_deref(), Some("\"a-1\""));
    assert_eq!(ical_uid, "uid-1");
    assert_eq!(upsert.event.title, "Plan");
    assert_eq!(
        results[1],
        (
            "/other/x.ics".to_owned(),
            CalDavRead::Unreadable {
                etag: None,
                field: "href".into(),
            }
        )
    );
    assert_eq!(results[2], ("/cal/gone.ics".to_owned(), CalDavRead::Gone));
}

#[tokio::test]
async fn read_falls_back_to_get_when_multiget_is_refused() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .respond_with(ResponseTemplate::new(405))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"a-2\"")
                .set_body_string(EVENT),
        )
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cal/task.ics"))
        .respond_with(ResponseTemplate::new(200).set_body_string(TASK))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path("/cal/gone.ics"))
        .respond_with(ResponseTemplate::new(404))
        .mount(&server)
        .await;
    let reader = reader(&server);
    let hrefs = vec![
        "/cal/a.ics".to_owned(),
        "/cal/task.ics".to_owned(),
        "/cal/gone.ics".to_owned(),
    ];

    let results = reader
        .read(AUTH, &server.uri(), &target(), &ctx(), &hrefs)
        .await
        .unwrap();

    assert!(matches!(
        &results[0].1,
        CalDavRead::Refreshed { etag: Some(etag), .. } if etag == "\"a-2\""
    ));
    assert_eq!(results[1].1, CalDavRead::NotAnEvent { etag: None });
    assert_eq!(results[2].1, CalDavRead::Gone);
}

#[tokio::test]
async fn collection_state_reads_the_ctag_and_sync_token() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/cal/"))
        .respond_with(ResponseTemplate::new(207).set_body_string(
            r#"<d:multistatus xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/">
               <d:response><d:href>/cal</d:href><d:propstat><d:prop>
               <cs:getctag>c7</cs:getctag><d:sync-token>s7</d:sync-token>
               </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
               </d:multistatus>"#,
        ))
        .mount(&server)
        .await;
    let reader = reader(&server);

    let state = reader
        .collection_state(AUTH, &server.uri(), &target())
        .await
        .unwrap();

    assert_eq!(
        state,
        CollectionState {
            ctag: Some("c7".into()),
            sync_token: Some("s7".into()),
        }
    );
}

#[tokio::test]
async fn failures_carry_fixed_kinds_and_messages() {
    let server = MockServer::start().await;
    Mock::given(method("REPORT"))
        .respond_with(ResponseTemplate::new(404).set_body_string("<p>/cal/ is gone</p>"))
        .mount(&server)
        .await;
    let reader = reader(&server);

    let gone = reader
        .changes(AUTH, &server.uri(), &target(), Some("t1"))
        .await
        .unwrap_err();
    let foreign = reader
        .changes(AUTH, "https://elsewhere.example.org", &target(), None)
        .await
        .unwrap_err();

    assert_eq!(gone.kind(), CalendarProviderErrorKind::Permanent);
    assert_eq!(gone.message(), "collection_gone");
    assert_eq!(foreign.kind(), CalendarProviderErrorKind::Permanent);
    assert_eq!(foreign.message(), "caldav_address");
    assert_eq!(
        provider_error(CalDavError::Unauthorized).kind(),
        CalendarProviderErrorKind::ReauthRequired
    );
    assert_eq!(
        provider_error(CalDavError::Throttled(None)).kind(),
        CalendarProviderErrorKind::Transient
    );
    assert_eq!(
        provider_error(CalDavError::SyncTokenExpired).kind(),
        CalendarProviderErrorKind::SyncTokenExpired
    );
}
