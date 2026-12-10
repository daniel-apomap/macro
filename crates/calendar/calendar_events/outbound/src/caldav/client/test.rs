use std::sync::Mutex;

use chrono::TimeZone;
use rootcause::Report;
use wiremock::{
    Mock, MockServer, ResponseTemplate,
    matchers::{header, header_exists, method, path},
};

use super::*;
use calendar_events_core::caldav::normalize::NormalizeContext;
use calendar_events_core::caldav::{
    CalDavServerFeatures, ClaimedOutboxMessage, DeliveryFailure, OutboxMethod, StoredMember,
};
use calendar_events_core::models::{CalendarProvider, EventTime, OccurrenceRange};
use crate::caldav::http::AllowedOrigins;

const AUTH: &str = "Basic YW5hOnB3";
const COLLECTION: &str = "/cal/";

struct Facts {
    origin: String,
    mode: SchedulingMode,
    members: Vec<StoredMember>,
}

impl CalDavWriteFactsReader for Facts {
    async fn caldav_itip_target(
        &self,
        _link_id: Uuid,
        _ical_uid: &str,
        _range: OccurrenceRange,
    ) -> Result<Option<calendar_events_core::caldav::CalDavItipTarget>, Report> {
        Ok(None)
    }

    async fn caldav_is_teammate(&self, _user_id: &str, _email: &str) -> Result<bool, Report> {
        Ok(false)
    }

    async fn caldav_write_facts(
        &self,
        _link_id: Uuid,
        _calendar_id: Uuid,
    ) -> Result<Option<CalDavWriteFacts>, Report> {
        Ok(Some(CalDavWriteFacts {
            server_origin: self.origin.clone(),
            provider: "lab".into(),
            scheduling_mode: self.mode,
            features: CalDavServerFeatures {
                sync_collection: true,
                stable_put_href: true,
                ..CalDavServerFeatures::default()
            },
            context: NormalizeContext {
                addresses: Vec::new(),
                link_email: "ana@example.org".into(),
                calendar_time_zone: None,
            },
            user_id: "macro|ana@example.org".into(),
            display_name: None,
        }))
    }

    async fn caldav_member_by_href(
        &self,
        _calendar_id: Uuid,
        href: &str,
    ) -> Result<Option<StoredMember>, Report> {
        Ok(self.members.iter().find(|m| m.href == href).cloned())
    }

    async fn caldav_member_by_uid(
        &self,
        _calendar_id: Uuid,
        ical_uid: &str,
    ) -> Result<Option<StoredMember>, Report> {
        Ok(self
            .members
            .iter()
            .find(|m| m.ical_uid.as_deref() == Some(ical_uid))
            .cloned())
    }
}

#[derive(Default)]
struct Outbox(Mutex<Vec<OutboxMessage>>);

impl CalDavItipOutbox for &'static Outbox {
    async fn enqueue_itip(&self, messages: Vec<OutboxMessage>) -> Result<(), Report> {
        self.0.lock().unwrap().extend(messages);
        Ok(())
    }
    async fn claim_itip(&self, _: Uuid, _: i64) -> Result<Vec<ClaimedOutboxMessage>, Report> {
        Ok(Vec::new())
    }
    async fn complete_itip(&self, _: &ClaimedOutboxMessage) -> Result<(), Report> {
        Ok(())
    }
    async fn retry_itip(
        &self,
        _: &ClaimedOutboxMessage,
        _: std::time::Duration,
        _: &'static str,
    ) -> Result<(), Report> {
        Ok(())
    }
    async fn fail_itip(&self, _: &ClaimedOutboxMessage, _: &'static str) -> Result<(), Report> {
        Ok(())
    }
    async fn delivery_failures(&self, _: &str) -> Result<Vec<DeliveryFailure>, Report> {
        Ok(Vec::new())
    }
    async fn retry_delivery_failure(&self, _: &str, _: Uuid) -> Result<bool, Report> {
        Ok(false)
    }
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
        provider_calendar_id: COLLECTION.into(),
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

fn client(
    server: &MockServer,
    mode: SchedulingMode,
    members: Vec<StoredMember>,
) -> (CalDavClient<Facts, &'static Outbox>, &'static Outbox) {
    let outbox: &'static Outbox = Box::leak(Box::default());
    let origins = AllowedOrigins::parse(&server.uri(), true).unwrap();
    let client = CalDavClient::new(
        CalDavHttp::new(origins).unwrap(),
        Facts {
            origin: server.uri(),
            mode,
            members,
        },
        outbox,
        "example.org".into(),
    );
    (client, outbox)
}

fn draft(guests: &[&str]) -> CalendarEventDraft {
    CalendarEventDraft {
        idempotency_key: Some(Uuid::from_u128(7)),
        title: "Plan".into(),
        description: None,
        location: None,
        time: EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 10, 9, 0, 0).unwrap(),
            time_zone: None,
        },
        attendees: guests
            .iter()
            .map(|email| CalendarAttendeeInput {
                email: email.to_string(),
                is_optional: false,
                response_status: None,
            })
            .collect(),
        recurrence_lines: Vec::new(),
        visibility: None,
        transparency: None,
        reminders: None,
        conference: None,
        out_of_office: None,
        guest_policy: None,
    }
}

fn stored_event(uid: &str, guests: &[&str]) -> String {
    let mut text = format!(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:{uid}\r\nDTSTART:20260310T080000Z\r\nDTEND:20260310T090000Z\r\nSUMMARY:Plan\r\nORGANIZER:mailto:ana@example.org\r\n"
    );
    for guest in guests {
        text.push_str(&format!(
            "ATTENDEE;PARTSTAT=NEEDS-ACTION:mailto:{guest}\r\n"
        ));
    }
    text.push_str("END:VEVENT\r\nEND:VCALENDAR\r\n");
    text
}

fn member(href: &str, uid: &str) -> StoredMember {
    StoredMember {
        href: href.into(),
        etag: Some("\"1\"".into()),
        ical_uid: Some(uid.into()),
    }
}

#[tokio::test]
async fn create_puts_if_none_match_and_echoes_the_stored_copy_queueing_invites_in_client_mode() {
    let server = MockServer::start().await;
    let uid = format!("macro-{}@example.org", Uuid::from_u128(7));
    let href = format!("/cal/macro-{}.ics", Uuid::from_u128(7));
    Mock::given(method("PUT"))
        .and(path(href.as_str()))
        .and(header("if-none-match", "*"))
        .and(header("authorization", AUTH))
        .respond_with(ResponseTemplate::new(201))
        .expect(1)
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .and(path(href.as_str()))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"2\"")
                .set_body_string(stored_event(&uid, &["bo@example.org"])),
        )
        .mount(&server)
        .await;
    let (client, outbox) = client(&server, SchedulingMode::Client, Vec::new());

    let upsert = client
        .create_event(AUTH, &target(), &draft(&["bo@example.org"]))
        .await
        .unwrap();

    assert_eq!(upsert.event.ical_uid, uid);
    assert_eq!(upsert.source.details().provider_event_id, href);
    assert_eq!(
        upsert.source.details().provider_etag.as_deref(),
        Some("\"2\"")
    );
    let queued = outbox.0.lock().unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].method, OutboxMethod::Request);
    assert_eq!(queued[0].recipients, ["bo@example.org"]);
}

#[tokio::test]
async fn server_mode_queues_no_mail() {
    let server = MockServer::start().await;
    let uid = format!("macro-{}@example.org", Uuid::from_u128(7));
    Mock::given(method("PUT"))
        .respond_with(ResponseTemplate::new(201))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"2\"")
                .set_body_string(stored_event(&uid, &["bo@example.org"])),
        )
        .mount(&server)
        .await;
    let (client, outbox) = client(&server, SchedulingMode::Server, Vec::new());

    client
        .create_event(AUTH, &target(), &draft(&["bo@example.org"]))
        .await
        .unwrap();

    assert!(outbox.0.lock().unwrap().is_empty());
}

#[tokio::test]
async fn a_repeated_create_finds_the_copy_the_first_attempt_made() {
    let server = MockServer::start().await;
    let uid = format!("macro-{}@example.org", Uuid::from_u128(7));
    Mock::given(method("PUT"))
        .respond_with(ResponseTemplate::new(412))
        .mount(&server)
        .await;
    Mock::given(method("GET"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"2\"")
                .set_body_string(stored_event(&uid, &[])),
        )
        .mount(&server)
        .await;
    let (client, _) = client(&server, SchedulingMode::Server, Vec::new());

    let upsert = client
        .create_event(AUTH, &target(), &draft(&[]))
        .await
        .unwrap();

    assert_eq!(upsert.event.ical_uid, uid);
}

#[tokio::test]
async fn a_second_conflict_gives_up_instead_of_overwriting() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"1\"")
                .set_body_string(stored_event("a", &[])),
        )
        .mount(&server)
        .await;
    Mock::given(method("PUT"))
        .and(header_exists("if-match"))
        .respond_with(ResponseTemplate::new(412))
        .expect(2)
        .mount(&server)
        .await;
    let (client, _) = client(
        &server,
        SchedulingMode::Server,
        vec![member("/cal/a.ics", "a")],
    );
    let patch = CalendarEventPatch {
        title: Some("Renamed".into()),
        ..CalendarEventPatch::default()
    };

    let error = client
        .update_event(AUTH, &target(), "/cal/a.ics", &patch)
        .await
        .unwrap_err();

    assert!(error.is_refused());
}

#[tokio::test]
async fn a_resource_whose_uid_differs_from_the_stored_one_is_never_deleted() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"1\"")
                .set_body_string(stored_event("someone-else", &[])),
        )
        .mount(&server)
        .await;
    Mock::given(method("DELETE"))
        .respond_with(ResponseTemplate::new(204))
        .expect(0)
        .mount(&server)
        .await;
    let (client, _) = client(
        &server,
        SchedulingMode::Server,
        vec![member("/cal/a.ics", "a")],
    );

    let error = client
        .delete_event(AUTH, &target(), "/cal/a.ics")
        .await
        .unwrap_err();

    assert!(error.is_refused());
}

#[tokio::test]
async fn deleting_a_matched_resource_sends_if_match_and_cancels_for_guests() {
    let server = MockServer::start().await;
    Mock::given(method("GET"))
        .and(path("/cal/a.ics"))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"1\"")
                .set_body_string(stored_event("a", &["bo@example.org"])),
        )
        .mount(&server)
        .await;
    Mock::given(method("DELETE"))
        .and(path("/cal/a.ics"))
        .and(header("if-match", "\"1\""))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let (client, outbox) = client(
        &server,
        SchedulingMode::Client,
        vec![member("/cal/a.ics", "a")],
    );

    client
        .delete_event(AUTH, &target(), "/cal/a.ics")
        .await
        .unwrap();

    let queued = outbox.0.lock().unwrap();
    assert_eq!(queued.len(), 1);
    assert_eq!(queued[0].method, OutboxMethod::Cancel);
}

#[tokio::test]
async fn delete_created_event_deletes_the_macro_resource_found_by_uid() {
    let server = MockServer::start().await;
    let uid = format!("macro-{}@example.org", Uuid::from_u128(9));
    let href = format!("/cal/macro-{}.ics", Uuid::from_u128(9));
    Mock::given(method("GET"))
        .and(path(href.as_str()))
        .respond_with(
            ResponseTemplate::new(200)
                .insert_header("etag", "\"1\"")
                .set_body_string(stored_event(&uid, &[])),
        )
        .mount(&server)
        .await;
    Mock::given(method("DELETE"))
        .and(path(href.as_str()))
        .respond_with(ResponseTemplate::new(204))
        .expect(1)
        .mount(&server)
        .await;
    let (client, _) = client(&server, SchedulingMode::Server, vec![member(&href, &uid)]);

    let deleted = client
        .delete_created_event(AUTH, &target(), Uuid::from_u128(9))
        .await
        .unwrap();

    assert_eq!(deleted, [href]);
}

/// Against the local lab only (`docker/caldav-lab`, `CALDAV_LAB=1`): create,
/// rename and delete an event in Radicale through the real transport.
#[tokio::test]
#[ignore = "needs the local CalDAV lab"]
async fn caldav_lab_create_rename_and_delete_in_radicale() {
    if std::env::var_os("CALDAV_LAB").as_deref() != Some(std::ffi::OsStr::new("1")) {
        return;
    }
    let origin = std::env::var_os("CALDAV_LAB_RADICALE_ORIGIN")
        .and_then(|origin| origin.into_string().ok())
        .unwrap_or_else(|| "http://127.0.0.1:5232".into());
    // The lab's throwaway login (docker/caldav-lab/lab-vars.sh): alice.
    let user = "alice";
    let auth = "Basic YWxpY2U6YWxpY2UtbGFiLXBhc3M=".to_string();
    let mut lab_target = target();
    lab_target.provider_calendar_id = format!("/{user}/personal/");
    let lab_client = |members: Vec<StoredMember>| {
        CalDavClient::new(
            CalDavHttp::new(AllowedOrigins::parse(&origin, true).unwrap()).unwrap(),
            Facts {
                origin: origin.clone(),
                mode: SchedulingMode::Server,
                members,
            },
            Box::leak(Box::<Outbox>::default()) as &'static Outbox,
            "lab.example".into(),
        )
    };

    let mut lab_draft = draft(&[]);
    lab_draft.idempotency_key = Some(Uuid::now_v7());
    let created = lab_client(Vec::new())
        .create_event(&auth, &lab_target, &lab_draft)
        .await
        .unwrap();
    let href = created.source.details().provider_event_id.clone();
    let stored = vec![StoredMember {
        href: href.clone(),
        etag: created.source.details().provider_etag.clone(),
        ical_uid: Some(created.event.ical_uid.clone()),
    }];

    let patch = CalendarEventPatch {
        title: Some("Renamed in the lab".into()),
        ..CalendarEventPatch::default()
    };
    let renamed = lab_client(stored.clone())
        .update_event(&auth, &lab_target, &href, &patch)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(renamed.event.title, "Renamed in the lab");

    lab_client(stored)
        .delete_event(&auth, &lab_target, &href)
        .await
        .unwrap();
}
