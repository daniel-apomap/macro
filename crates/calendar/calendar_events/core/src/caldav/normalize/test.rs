use chrono::{NaiveDate, TimeZone};

use super::*;
use serde_json::json;

use crate::domain::models::{CalendarProvider, EventTime, OccurrenceRange};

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
        addresses: vec!["ana.alias@example.org".into()],
        link_email: "ana@example.org".into(),
        calendar_time_zone: Some(Tz::Europe__Berlin),
    }
}

fn calendar(events: &str) -> String {
    format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{events}END:VCALENDAR\r\n")
}

fn event(body: &str) -> NormalizedResource {
    let text = calendar(&format!("BEGIN:VEVENT\r\nUID:u1\r\n{body}END:VEVENT\r\n"));
    match normalize_bytes(
        text.as_bytes(),
        "/cal/u1.ics",
        Some("\"1\""),
        &ctx(),
        &target(),
    ) {
        Ok(Normalized::Event(resource)) => *resource,
        other => panic!("{other:?}"),
    }
}

fn unreadable(body: &str) -> String {
    let text = calendar(&format!("BEGIN:VEVENT\r\nUID:u1\r\n{body}END:VEVENT\r\n"));
    normalize_bytes(text.as_bytes(), "/cal/u1.ics", None, &ctx(), &target())
        .unwrap_err()
        .field
}

#[test]
fn a_zoned_event_keeps_its_zone_and_instant() {
    let resource = event(
        "DTSTART;TZID=Europe/Berlin:20260310T090000\r\nDTEND;TZID=Europe/Berlin:20260310T100000\r\nSUMMARY:Plan\\, review\r\n",
    );
    let event = &resource.upsert.event;

    assert_eq!(event.title, "Plan, review");
    assert_eq!(
        event.time,
        EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 10, 9, 0, 0).unwrap(),
            time_zone: Some("Europe/Berlin".into()),
        }
    );
    assert_eq!(resource.upsert.occurrences.len(), 1);
    assert_eq!(
        resource.upsert.source.details().provider_event_id,
        "/cal/u1.ics"
    );
    assert_eq!(resource.upsert.source.kind(), "caldav");
}

#[test]
fn utc_floating_all_day_duration_and_point_events_read() {
    let utc = event("DTSTART:20260310T090000Z\r\nDURATION:PT30M\r\n");
    assert_eq!(
        utc.upsert.event.time,
        EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 10, 9, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 10, 9, 30, 0).unwrap(),
            time_zone: None,
        }
    );

    let floating = event("DTSTART:20260310T090000\r\n");
    assert_eq!(
        floating.upsert.event.time,
        EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap(),
            time_zone: Some("Europe/Berlin".into()),
        }
    );
    assert_eq!(
        floating.upsert.source.details().raw_payload["floating"],
        json!(true)
    );

    let all_day = event("DTSTART;VALUE=DATE:20260310\r\n");
    assert_eq!(
        all_day.upsert.event.time,
        EventTime::AllDay {
            start_date: NaiveDate::from_ymd_opt(2026, 3, 10).unwrap(),
            end_date: NaiveDate::from_ymd_opt(2026, 3, 11).unwrap(),
        }
    );
}

#[test]
fn unreadable_resources_name_the_field() {
    assert_eq!(unreadable("SUMMARY:x\r\n"), "DTSTART");
    assert_eq!(
        unreadable("DTSTART:20260310T100000Z\r\nDTEND:20260310T090000Z\r\n"),
        "DTEND"
    );
    assert_eq!(
        unreadable("DTSTART;TZID=Nowhere/Zone:20260310T100000\r\n"),
        "DTSTART.TZID"
    );
    assert_eq!(
        unreadable("DTSTART:20260310T100000Z\r\nRRULE:FREQ=SOMETIMES\r\n"),
        "RRULE"
    );

    let two_uids = calendar(
        "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20260310T100000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:b\r\nRECURRENCE-ID:20260310T100000Z\r\nDTSTART:20260310T100000Z\r\nEND:VEVENT\r\n",
    );
    assert_eq!(
        normalize_bytes(two_uids.as_bytes(), "/cal/x.ics", None, &ctx(), &target())
            .unwrap_err()
            .field,
        "UID.multiple"
    );
}

#[test]
fn tasks_are_not_events() {
    let todo = calendar("BEGIN:VTODO\r\nUID:t\r\nSUMMARY:Task\r\nEND:VTODO\r\n");

    assert_eq!(
        normalize_bytes(todo.as_bytes(), "/cal/t.ics", None, &ctx(), &target()),
        Ok(Normalized::NotAnEvent)
    );
}

#[test]
fn a_weekly_series_with_exdate_and_moved_and_cancelled_overrides() {
    let text = calendar(concat!(
        "BEGIN:VEVENT\r\nUID:w\r\n",
        "DTSTART;TZID=Europe/Berlin:20260302T090000\r\n",
        "DTEND;TZID=Europe/Berlin:20260302T093000\r\n",
        "RRULE:FREQ=WEEKLY;COUNT=6\r\n",
        "EXDATE;TZID=Europe/Berlin:20260309T090000\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\nUID:w\r\n",
        "RECURRENCE-ID;TZID=Europe/Berlin:20260316T090000\r\n",
        "DTSTART;TZID=Europe/Berlin:20260316T110000\r\n",
        "DTEND;TZID=Europe/Berlin:20260316T113000\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\nUID:w\r\n",
        "RECURRENCE-ID;TZID=Europe/Berlin:20260323T090000\r\n",
        "DTSTART;TZID=Europe/Berlin:20260323T090000\r\n",
        "STATUS:CANCELLED\r\n",
        "END:VEVENT\r\n",
    ));
    let Ok(Normalized::Event(resource)) =
        normalize_bytes(text.as_bytes(), "/cal/w.ics", None, &ctx(), &target())
    else {
        panic!("not an event");
    };
    let occurrences = &resource.upsert.occurrences;

    let keys: Vec<&str> = occurrences
        .iter()
        .map(|o| o.occurrence_key.as_str())
        .collect();
    // 2 March and 30 March (summer time) keep 09:00 local; 9 March is excluded.
    assert_eq!(
        keys,
        [
            "2026-03-02T08:00:00+00:00",
            "2026-03-16T08:00:00+00:00",
            "2026-03-23T08:00:00+00:00",
            "2026-03-30T07:00:00+00:00",
            "2026-04-06T07:00:00+00:00",
        ]
    );
    let moved = &occurrences[1];
    assert_eq!(
        moved.time,
        EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 16, 10, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 16, 10, 30, 0).unwrap(),
            time_zone: Some("Europe/Berlin".into()),
        }
    );
    assert!(occurrences[2].is_cancelled);
    assert_eq!(resource.upsert.overrides.len(), 2);
}

#[test]
fn an_overrides_only_invitation_gets_a_synthetic_master() {
    let text = calendar(concat!(
        "BEGIN:VEVENT\r\nUID:o\r\n",
        "RECURRENCE-ID:20260316T080000Z\r\n",
        "DTSTART:20260316T080000Z\r\nDTEND:20260316T090000Z\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\nUID:o\r\n",
        "RECURRENCE-ID:20260323T080000Z\r\n",
        "DTSTART:20260323T080000Z\r\nDTEND:20260323T090000Z\r\n",
        "END:VEVENT\r\n",
    ));
    let Ok(Normalized::Event(resource)) =
        normalize_bytes(text.as_bytes(), "/cal/o.ics", None, &ctx(), &target())
    else {
        panic!("not an event");
    };

    assert_eq!(
        resource.upsert.source.details().raw_payload["synthetic_master"],
        json!(true)
    );
    assert_eq!(resource.upsert.occurrences.len(), 2);
}

#[test]
fn this_and_future_applies_to_its_own_instance_and_is_reported() {
    let text = calendar(concat!(
        "BEGIN:VEVENT\r\nUID:f\r\n",
        "DTSTART:20260302T080000Z\r\nRRULE:FREQ=DAILY;COUNT=3\r\n",
        "END:VEVENT\r\n",
        "BEGIN:VEVENT\r\nUID:f\r\n",
        "RECURRENCE-ID;RANGE=THISANDFUTURE:20260303T080000Z\r\n",
        "DTSTART:20260303T100000Z\r\n",
        "END:VEVENT\r\n",
    ));
    let Ok(Normalized::Event(resource)) =
        normalize_bytes(text.as_bytes(), "/cal/f.ics", None, &ctx(), &target())
    else {
        panic!("not an event");
    };

    assert_eq!(resource.skipped.len(), 1);
    assert_eq!(resource.skipped[0].field, "RECURRENCE-ID.RANGE");
}

#[test]
fn attendees_read_roles_answers_and_self_through_aliases() {
    let resource = event(concat!(
        "DTSTART:20260310T090000Z\r\n",
        "ORGANIZER;CN=Bo:mailto:bo@example.org\r\n",
        "ATTENDEE;CN=Bo;PARTSTAT=ACCEPTED:mailto:bo@example.org\r\n",
        "ATTENDEE;PARTSTAT=TENTATIVE;ROLE=OPT-PARTICIPANT:MAILTO:Ana.Alias@Example.org\r\n",
        "ATTENDEE;PARTSTAT=DELEGATED:mailto:cy@example.org\r\n",
        "ATTENDEE;CUTYPE=ROOM;PARTSTAT=DECLINED:mailto:room@example.org\r\n",
    ));
    let event = &resource.upsert.event;

    assert_eq!(event.organizer_email.as_deref(), Some("bo@example.org"));
    assert_eq!(event.organizer_name.as_deref(), Some("Bo"));
    let attendees = &event.attendees;
    assert!(attendees[0].is_organizer);
    assert!(attendees[1].is_self && attendees[1].is_optional);
    assert_eq!(
        attendees[1].response_status,
        AttendeeResponseStatus::Tentative
    );
    assert_eq!(
        attendees[2].response_status,
        AttendeeResponseStatus::NeedsAction
    );
    assert_eq!(attendees[3].email, "room@example.org");
    assert_eq!(
        attendees[3].response_status,
        AttendeeResponseStatus::Declined
    );
}

#[test]
fn class_transp_and_status_map() {
    let resource = event(
        "DTSTART:20260310T090000Z\r\nCLASS:CONFIDENTIAL\r\nTRANSP:TRANSPARENT\r\nSTATUS:TENTATIVE\r\n",
    );
    let event = &resource.upsert.event;

    assert_eq!(event.visibility, EventVisibility::Confidential);
    assert_eq!(event.transparency, EventTransparency::Transparent);
    assert_eq!(event.status, EventStatus::Tentative);
}

#[test]
fn conferences_are_detected_from_vendor_properties_and_links() {
    let meet = event(
        "DTSTART:20260310T090000Z\r\nX-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij\r\n",
    );
    assert_eq!(
        meet.upsert.event.conference_provider,
        Some(ConferenceProvider::GoogleMeet)
    );

    let link = event("DTSTART:20260310T090000Z\r\nLOCATION:Room 1 https://example.org/call/42\r\n");
    assert_eq!(
        link.upsert.event.conference_url.as_deref(),
        Some("https://example.org/call/42")
    );
    assert_eq!(
        link.upsert.event.conference_provider,
        Some(ConferenceProvider::Other)
    );

    let plain = event("DTSTART:20260310T090000Z\r\nURL:http://example.org\r\n");
    assert_eq!(plain.upsert.event.conference_url, None);
}

#[test]
fn alarms_become_reminders_only_before_the_start() {
    let resource = event(concat!(
        "DTSTART:20260310T090000Z\r\n",
        "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT15M\r\nEND:VALARM\r\n",
        "BEGIN:VALARM\r\nACTION:EMAIL\r\nTRIGGER;RELATED=START:-P1D\r\nEND:VALARM\r\n",
        "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER;VALUE=DATE-TIME:20260310T080000Z\r\nEND:VALARM\r\n",
        "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:PT5M\r\nEND:VALARM\r\n",
        "BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-P5W\r\nEND:VALARM\r\n",
    ));

    assert_eq!(
        resource.upsert.event.reminders,
        EventReminders {
            use_default: false,
            overrides: vec![
                EventReminderOverride {
                    method: "popup".into(),
                    minutes: 15
                },
                EventReminderOverride {
                    method: "email".into(),
                    minutes: 1440
                },
            ],
        }
    );
}

#[test]
fn the_snapshot_marker_holds_only_for_a_sole_attendee() {
    let snapshot = event(
        "DTSTART:20260310T090000Z\r\nX-MACRO-SNAPSHOT:1\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:ana@example.org\r\n",
    );
    assert!(snapshot.upsert.event.is_snapshot);

    let edited = event(concat!(
        "DTSTART:20260310T090000Z\r\nX-MACRO-SNAPSHOT:1\r\n",
        "ATTENDEE:mailto:ana@example.org\r\nATTENDEE:mailto:bo@example.org\r\n",
    ));
    assert!(!edited.upsert.event.is_snapshot);
}

#[test]
fn windows_and_prefixed_tzids_resolve() {
    let windows = event(
        "DTSTART;TZID=W. Europe Standard Time:20260310T090000\r\nDTEND;TZID=W. Europe Standard Time:20260310T100000\r\n",
    );
    assert_eq!(
        windows.upsert.event.time,
        EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 10, 9, 0, 0).unwrap(),
            time_zone: Some("Europe/Berlin".into()),
        }
    );
    let prefixed = event("DTSTART;TZID=/mozilla.org/20050126_1/Europe/Berlin:20260310T090000\r\n");
    assert!(matches!(
        prefixed.upsert.event.time,
        EventTime::Timed { starts_at, .. } if starts_at == Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap()
    ));
}
