use super::*;
use crate::outbound::caldav::http::AllowedOrigins;

const HOME_LISTING: &str = r#"<?xml version="1.0" encoding="utf-8"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"
    xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/">
  <d:response>
    <d:href>/caldav/1/events/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:calendar/></d:resourcetype>
        <d:displayname>Work &amp; Life &#x263A;</d:displayname>
        <d:current-user-privilege-set>
          <d:privilege><d:read/></d:privilege>
          <d:privilege><d:write-content/></d:privilege>
        </d:current-user-privilege-set>
        <c:supported-calendar-component-set>
          <c:comp name="VEVENT"/><c:comp name="vtodo"/>
        </c:supported-calendar-component-set>
        <d:sync-token>https://dav.example.org/sync/7</d:sync-token>
        <d:supported-report-set>
          <d:supported-report><d:report><d:sync-collection/></d:report></d:supported-report>
          <d:supported-report><d:report><c:calendar-multiget/></d:report></d:supported-report>
        </d:supported-report-set>
        <a:calendar-color>#FF8800CC</a:calendar-color>
        <c:calendar-timezone><![CDATA[BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//test//EN
BEGIN:VTIMEZONE
TZID:Europe/Berlin
END:VTIMEZONE
END:VCALENDAR
]]></c:calendar-timezone>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
    <d:propstat>
      <d:prop><cs:getctag/><c:calendar-description/></d:prop>
      <d:status>HTTP/1.1 404 Not Found</d:status>
    </d:propstat>
  </d:response>
  <d:response>
    <d:href>/caldav/1/inbox/</d:href>
    <d:propstat>
      <d:prop>
        <d:resourcetype><d:collection/><c:schedule-inbox/></d:resourcetype>
      </d:prop>
      <d:status>HTTP/1.1 200 OK</d:status>
    </d:propstat>
  </d:response>
</d:multistatus>"#;

#[test]
fn reads_collection_properties_from_found_propstats_only() {
    let listing = parse_multistatus(HOME_LISTING.as_bytes()).unwrap();

    assert_eq!(listing.responses.len(), 2);
    let events = &listing.responses[0];
    assert_eq!(events.href, "/caldav/1/events/");
    let props = &events.props;
    assert!(props.resource_type.collection && props.resource_type.calendar);
    assert!(!props.resource_type.schedule_inbox);
    assert_eq!(props.display_name.as_deref(), Some("Work & Life \u{263A}"));
    assert!(props.writable);
    assert_eq!(props.components, vec!["VEVENT", "VTODO"]);
    assert_eq!(
        props.sync_token.as_deref(),
        Some("https://dav.example.org/sync/7")
    );
    assert_eq!(props.reports, vec!["sync-collection", "calendar-multiget"]);
    assert_eq!(props.color.as_deref(), Some("#FF8800CC"));
    assert_eq!(props.time_zone.as_deref(), Some("Europe/Berlin"));
    assert_eq!(props.ctag, None);
    assert_eq!(props.description, None);

    assert!(listing.responses[1].props.resource_type.schedule_inbox);
}

#[test]
fn read_only_privileges_are_not_writable() {
    let body = r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>/cal/</d:href>
      <d:propstat><d:prop><d:current-user-privilege-set>
        <d:privilege><d:read/></d:privilege>
      </d:current-user-privilege-set></d:prop>
      <d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>"#;

    let listing = parse_multistatus(body.as_bytes()).unwrap();

    assert!(!listing.responses[0].props.writable);
}

#[test]
fn reads_principal_hrefs_and_addresses() {
    let body = r#"<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">
      <d:response><d:href>/principals/ana/</d:href><d:propstat><d:prop>
        <d:current-user-principal><d:href>/principals/ana/</d:href></d:current-user-principal>
        <c:calendar-home-set><d:href>/caldav/1/</d:href></c:calendar-home-set>
        <c:calendar-user-address-set>
          <d:href>mailto:Ana@Example.org</d:href>
          <d:href>urn:uuid:5f1c</d:href>
        </c:calendar-user-address-set>
        <c:schedule-inbox-URL><d:href>/caldav/1/inbox/</d:href></c:schedule-inbox-URL>
        <c:schedule-outbox-URL><d:href>/caldav/1/outbox/</d:href></c:schedule-outbox-URL>
      </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
    </d:multistatus>"#;

    let props = &parse_multistatus(body.as_bytes()).unwrap().responses[0].props;

    assert_eq!(
        props.current_user_principal.as_deref(),
        Some("/principals/ana/")
    );
    assert_eq!(props.calendar_home_set.as_deref(), Some("/caldav/1/"));
    assert_eq!(
        props.addresses,
        vec!["mailto:Ana@Example.org", "urn:uuid:5f1c"]
    );
    assert_eq!(props.schedule_inbox.as_deref(), Some("/caldav/1/inbox/"));
    assert_eq!(props.schedule_outbox.as_deref(), Some("/caldav/1/outbox/"));
}

#[test]
fn reads_sync_entries_the_token_and_truncation() {
    let body = r#"<d:multistatus xmlns:d="DAV:">
      <d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>
        <d:getetag>"a-1"</d:getetag>
      </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>
      <d:response><d:href>/cal/b.ics</d:href>
        <d:status>HTTP/1.1 404 Not Found</d:status></d:response>
      <d:response><d:href>https://dav.example.org/cal/</d:href>
        <d:status>HTTP/1.1 507 Insufficient Storage</d:status></d:response>
      <d:sync-token>t2</d:sync-token>
    </d:multistatus>"#;
    let origins = AllowedOrigins::parse("https://dav.example.org", false).unwrap();
    let server = origins.server_of("https://dav.example.org").unwrap();

    let listing = parse_multistatus(body.as_bytes()).unwrap();

    assert_eq!(listing.sync_token.as_deref(), Some("t2"));
    assert_eq!(listing.responses[0].props.etag.as_deref(), Some("\"a-1\""));
    assert_eq!(listing.responses[1].status, Some(404));
    assert!(listing.truncated(&server, "/cal/"));
    assert!(!listing.truncated(&server, "/other/"));
}

#[test]
fn calendar_data_keeps_its_lines_and_ends_with_crlf() {
    let body = "<d:multistatus xmlns:d=\"DAV:\" xmlns:c=\"urn:ietf:params:xml:ns:caldav\">\
      <d:response><d:href>/cal/a.ics</d:href><d:propstat><d:prop>\
      <c:calendar-data>\n      BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n    </c:calendar-data>\
      </d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>\
      </d:multistatus>";

    let listing = parse_multistatus(body.as_bytes()).unwrap();

    let data = listing.responses[0].props.calendar_data.as_deref().unwrap();
    assert!(data.starts_with("BEGIN:VCALENDAR"));
    assert!(data.ends_with("END:VCALENDAR\r\n"));
}

#[test]
fn a_doctype_is_refused() {
    let body = r#"<?xml version="1.0"?>
<!DOCTYPE d:multistatus [<!ENTITY name "expanded">]>
<d:multistatus xmlns:d="DAV:"><d:response><d:href>&name;</d:href></d:response></d:multistatus>"#;

    assert_eq!(
        parse_multistatus(body.as_bytes()),
        Err(CalDavError::Unsupported)
    );
}

#[test]
fn undeclared_entities_are_refused_not_expanded() {
    let body = r#"<d:multistatus xmlns:d="DAV:"><d:response><d:href>&name;</d:href></d:response></d:multistatus>"#;

    assert_eq!(
        parse_multistatus(body.as_bytes()),
        Err(CalDavError::Unsupported)
    );
}

#[test]
fn only_a_dav_multistatus_root_is_accepted() {
    let error = r#"<d:error xmlns:d="DAV:"><d:valid-sync-token/></d:error>"#;
    let unbound = r#"<multistatus><response><href>/cal/a.ics</href></response></multistatus>"#;
    let other = r#"<x:multistatus xmlns:x="urn:example"/>"#;

    for body in [error, unbound, other, ""] {
        assert_eq!(
            parse_multistatus(body.as_bytes()),
            Err(CalDavError::Unsupported)
        );
    }
}

#[test]
fn request_bodies_escape_their_values() {
    let multiget = String::from_utf8(calendar_multiget(&["/cal/a&b.ics".to_owned()])).unwrap();
    assert!(multiget.contains("<d:href>/cal/a&amp;b.ics</d:href>"));

    let sync = String::from_utf8(sync_collection(Some("t<1>"))).unwrap();
    assert!(sync.contains("<d:sync-token>t&lt;1&gt;</d:sync-token>"));

    let initial = String::from_utf8(sync_collection(None)).unwrap();
    assert!(initial.contains("<d:sync-token></d:sync-token>"));
}
