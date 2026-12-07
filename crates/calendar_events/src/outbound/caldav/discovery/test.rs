use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{header, method, path},
};

use super::*;
use crate::outbound::caldav::http::AllowedOrigins;

const PRINCIPAL: &str = r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
  <d:response><d:href>/principals/ana/</d:href><d:propstat><d:prop>
    <c:calendar-home-set><d:href>/caldav/1/</d:href></c:calendar-home-set>
    <c:calendar-user-address-set>
      <d:href>mailto:Ana@Example.org</d:href>
      <d:href>MAILTO:ana@example.org</d:href>
      <d:href>mailto:alias@example.org</d:href>
      <d:href>urn:uuid:5f1c</d:href>
    </c:calendar-user-address-set>
    <c:schedule-inbox-URL><d:href>/caldav/1/inbox/</d:href></c:schedule-inbox-URL>
    <c:schedule-outbox-URL><d:href>/caldav/1/outbox/</d:href></c:schedule-outbox-URL>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>"#;

const HOME: &str = r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"
    xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/">
  <d:response><d:href>/caldav/1/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/></d:resourcetype>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/caldav/1/events/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
    <d:displayname>Personal</d:displayname>
    <d:current-user-privilege-set><d:privilege><d:all/></d:privilege></d:current-user-privilege-set>
    <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
    <cs:getctag>c1</cs:getctag>
    <d:sync-token>s1</d:sync-token>
    <d:supported-report-set>
      <d:supported-report><d:report><d:sync-collection/></d:report></d:supported-report>
      <d:supported-report><d:report><c:calendar-multiget/></d:report></d:supported-report>
    </d:supported-report-set>
    <a:calendar-color>#FF8800CC</a:calendar-color>
    <c:calendar-description>Mine</c:calendar-description>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/caldav/1/team/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
    <d:current-user-privilege-set><d:privilege><d:read/></d:privilege></d:current-user-privilege-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/caldav/1/holidays/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:calendar/><cs:subscribed/></d:resourcetype>
    <d:displayname>Holidays</d:displayname>
    <c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/caldav/1/tasks/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
    <d:current-user-privilege-set><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>
    <c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/caldav/1/inbox/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:schedule-inbox/></d:resourcetype>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
  <d:response><d:href>/caldav/1/outbox/</d:href><d:propstat><d:prop>
    <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
  </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
</d:multistatus>"#;

const WELL_KNOWN_ANSWER: &str = r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>/.well-known/caldav</d:href>
  <d:propstat><d:prop><d:current-user-principal><d:href>/principals/ana/</d:href></d:current-user-principal></d:prop>
  <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#;

fn lab(server: &MockServer) -> (CalDavHttp, ServerOrigin, CalDavAuth) {
    let origins = AllowedOrigins::parse(&server.uri(), true).unwrap();
    let origin = origins.server_of(&server.uri()).unwrap();
    let auth = CalDavAuth::from_header("Basic dTpw").unwrap();
    (CalDavHttp::new(origins).unwrap(), origin, auth)
}

fn multistatus(body: &str) -> ResponseTemplate {
    ResponseTemplate::new(207)
        .insert_header("content-type", "application/xml; charset=utf-8")
        .set_body_string(body)
}

/// The principal, home and OPTIONS answers every discovery reaches.
async fn mount_account(server: &MockServer) {
    Mock::given(method("PROPFIND"))
        .and(path("/principals/ana/"))
        .and(header("depth", "0"))
        .respond_with(multistatus(PRINCIPAL))
        .mount(server)
        .await;
    Mock::given(method("PROPFIND"))
        .and(path("/caldav/1/"))
        .and(header("depth", "1"))
        .respond_with(multistatus(HOME))
        .mount(server)
        .await;
    Mock::given(method("OPTIONS"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("dav", "1, calendar-access, Calendar-Auto-Schedule"),
        )
        .mount(server)
        .await;
}

#[tokio::test]
async fn discovers_the_account_from_a_well_known_multistatus() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .and(header("depth", "0"))
        .respond_with(multistatus(WELL_KNOWN_ANSWER))
        .expect(1)
        .mount(&server)
        .await;
    mount_account(&server).await;
    let (http, origin, auth) = lab(&server);
    let configured = format!("{}/caldav/1/events", server.uri());

    let facts = discover(&http, &origin, &auth, &configured).await.unwrap();

    assert_eq!(facts.principal_path, "/principals/ana/");
    assert_eq!(facts.calendar_home_path, "/caldav/1/");
    assert_eq!(
        facts.addresses,
        vec!["ana@example.org".to_owned(), "alias@example.org".to_owned()]
    );
    assert_eq!(
        facts.collections,
        vec![
            CalDavCollectionFacts {
                path: "/caldav/1/events/".into(),
                name: "Personal".into(),
                description: Some("Mine".into()),
                color: Some("#ff8800".into()),
                time_zone: None,
                writable: true,
                in_home: true,
                subscription: false,
                ctag: Some("c1".into()),
                sync_token: Some("s1".into()),
            },
            CalDavCollectionFacts {
                path: "/caldav/1/team/".into(),
                name: "team".into(),
                description: None,
                color: None,
                time_zone: None,
                writable: false,
                in_home: true,
                subscription: false,
                ctag: None,
                sync_token: None,
            },
            CalDavCollectionFacts {
                path: "/caldav/1/holidays/".into(),
                name: "Holidays".into(),
                description: None,
                color: None,
                time_zone: None,
                writable: false,
                in_home: true,
                subscription: true,
                ctag: None,
                sync_token: None,
            },
        ]
    );
    assert_eq!(
        facts.features,
        CalDavServerFeatures {
            sync_collection: true,
            multiget: true,
            ctag: true,
            auto_schedule: true,
            schedule_outbox: true,
            trusts_query_filters: true,
            stable_put_href: true,
        }
    );
}

#[tokio::test]
async fn one_same_origin_redirect_is_followed() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .respond_with(ResponseTemplate::new(301).insert_header("location", "/caldav/"))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("PROPFIND"))
        .and(path("/caldav/"))
        .respond_with(multistatus(
            r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>/caldav/</d:href><d:propstat><d:prop>
               <d:current-user-principal><d:href>/principals/ana/</d:href></d:current-user-principal>
               </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#,
        ))
        .expect(1)
        .mount(&server)
        .await;
    mount_account(&server).await;
    let (http, origin, auth) = lab(&server);

    let facts = discover(&http, &origin, &auth, "/caldav/1/events/")
        .await
        .unwrap();

    assert_eq!(facts.principal_path, "/principals/ana/");
}

#[tokio::test]
async fn a_cross_origin_redirect_is_refused() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .respond_with(
            ResponseTemplate::new(301)
                .insert_header("location", "https://elsewhere.example.org/caldav/"),
        )
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let result = discover(&http, &origin, &auth, "/caldav/1/events/").await;

    assert_eq!(result, Err(DiscoveryError::Refused));
    assert_eq!(server.received_requests().await.unwrap().len(), 1);
}

#[tokio::test]
async fn a_second_redirect_is_refused() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .respond_with(ResponseTemplate::new(301).insert_header("location", "/caldav/"))
        .mount(&server)
        .await;
    Mock::given(method("PROPFIND"))
        .and(path("/caldav/"))
        .respond_with(ResponseTemplate::new(302).insert_header("location", "/again/"))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let result = discover(&http, &origin, &auth, "/caldav/1/events/").await;

    assert_eq!(result, Err(DiscoveryError::Refused));
}

#[tokio::test]
async fn a_read_only_or_task_collection_is_not_writable() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .respond_with(multistatus(WELL_KNOWN_ANSWER))
        .mount(&server)
        .await;
    Mock::given(method("PROPFIND"))
        .and(path("/caldav/1/tasks/"))
        .and(header("depth", "0"))
        .respond_with(multistatus(
            r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
               <d:response><d:href>/caldav/1/tasks/</d:href><d:propstat><d:prop>
               <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
               <d:current-user-privilege-set><d:privilege><d:write/></d:privilege></d:current-user-privilege-set>
               <c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>
               </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#,
        ))
        .mount(&server)
        .await;
    mount_account(&server).await;
    let (http, origin, auth) = lab(&server);

    let read_only = discover(&http, &origin, &auth, "/caldav/1/team/").await;
    let tasks = discover(&http, &origin, &auth, "/caldav/1/tasks/").await;

    assert_eq!(read_only, Err(DiscoveryError::NotWritable));
    assert_eq!(tasks, Err(DiscoveryError::NotWritable));
}

#[tokio::test]
async fn a_writable_group_calendar_outside_the_home_is_read_on_its_own() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .respond_with(multistatus(WELL_KNOWN_ANSWER))
        .mount(&server)
        .await;
    Mock::given(method("PROPFIND"))
        .and(path("/caldav/group-7/"))
        .and(header("depth", "0"))
        .respond_with(multistatus(
            r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
               <d:response><d:href>/caldav/group-7/</d:href><d:propstat><d:prop>
               <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
               <d:displayname>Team</d:displayname>
               <d:current-user-privilege-set><d:privilege><d:write-content/></d:privilege></d:current-user-privilege-set>
               <d:supported-report-set>
                 <d:supported-report><d:report><c:calendar-multiget/></d:report></d:supported-report>
               </d:supported-report-set>
               </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#,
        ))
        .expect(1)
        .mount(&server)
        .await;
    mount_account(&server).await;
    let (http, origin, auth) = lab(&server);

    let facts = discover(&http, &origin, &auth, "/caldav/group-7/")
        .await
        .unwrap();

    let group = facts
        .collections
        .iter()
        .find(|collection| collection.path == "/caldav/group-7/")
        .unwrap();
    assert!(group.writable);
    assert!(!group.in_home);
    assert_eq!(group.name, "Team");
    assert!(!facts.features.sync_collection);
    assert!(facts.features.multiget);
    assert!(!facts.features.ctag);
}

#[tokio::test]
async fn rejected_credentials_and_outages_map_to_route_codes() {
    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .and(path("/.well-known/caldav"))
        .respond_with(ResponseTemplate::new(401))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let rejected = discover(&http, &origin, &auth, "/caldav/1/events/").await;

    assert_eq!(rejected, Err(DiscoveryError::Rejected));
    assert_eq!(DiscoveryError::Rejected.code(), "caldav_rejected");

    let server = MockServer::start().await;
    Mock::given(method("PROPFIND"))
        .respond_with(ResponseTemplate::new(502))
        .mount(&server)
        .await;
    let (http, origin, auth) = lab(&server);

    let unreachable = discover(&http, &origin, &auth, "/caldav/1/events/").await;

    assert_eq!(unreachable, Err(DiscoveryError::Unreachable));
    assert_eq!(DiscoveryError::NotWritable.code(), "caldav_not_writable");
}

#[test]
fn colors_and_addresses_are_normalized() {
    assert_eq!(color("#FF8800CC").as_deref(), Some("#ff8800"));
    assert_eq!(color("#ff8800").as_deref(), Some("#ff8800"));
    assert_eq!(color("#ff88"), None);
    assert_eq!(color("#ff8800zz"), None);

    let hrefs = vec![
        "mailto:Ana@Example.org".to_owned(),
        " mailto:ana@example.org ".to_owned(),
        "https://dav.example.org/principals/ana/".to_owned(),
        "mailto:".to_owned(),
    ];
    assert_eq!(addresses(&hrefs), vec!["ana@example.org".to_owned()]);
}
