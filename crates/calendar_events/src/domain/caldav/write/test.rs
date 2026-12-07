use chrono::TimeZone;

use super::*;
use crate::domain::caldav::ical::{Component, parse};
use crate::domain::models::{EventReminderOverride, OutOfOfficeProperties};

/// The serialized tree with its content lines unfolded, so assertions can
/// match a whole property however long it is.
fn serialize(root: &Component) -> String {
    crate::domain::caldav::ical::serialize(root).replace("\r\n ", "")
}

fn ctx(mode: SchedulingMode) -> WriteContext {
    WriteContext {
        mode,
        normalize: NormalizeContext {
            addresses: vec!["ana.alias@example.org".into()],
            link_email: "ana@example.org".into(),
            calendar_time_zone: Some(Tz::Europe__Berlin),
        },
        now: Utc.with_ymd_and_hms(2026, 3, 1, 12, 0, 0).unwrap(),
    }
}

fn draft(attendees: &[&str]) -> CalendarEventDraft {
    CalendarEventDraft {
        idempotency_key: None,
        title: "Plan".into(),
        description: Some("Agenda".into()),
        location: None,
        time: EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 10, 8, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 10, 9, 0, 0).unwrap(),
            time_zone: Some("Europe/Berlin".into()),
        },
        attendees: attendees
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
        reminders: Some(EventReminders {
            use_default: false,
            overrides: vec![EventReminderOverride {
                method: "popup".into(),
                minutes: 10,
            }],
        }),
        conference: None,
        out_of_office: None,
        guest_policy: None,
    }
}

fn organizer() -> Organizer {
    Organizer {
        email: "ana@example.org".into(),
        name: Some("Ana".into()),
    }
}

fn event(root: &Component) -> &Component {
    root.children("VEVENT").next().unwrap()
}

const SERIES: &str = concat!(
    "BEGIN:VCALENDAR\r\n",
    "VERSION:2.0\r\n",
    "PRODID:-//Other//EN\r\n",
    "BEGIN:VEVENT\r\n",
    "UID:s1\r\n",
    "DTSTAMP:20260101T000000Z\r\n",
    "DTSTART:20260302T080000Z\r\n",
    "DTEND:20260302T090000Z\r\n",
    "RRULE:FREQ=WEEKLY;COUNT=4\r\n",
    "SUMMARY:Weekly\r\n",
    "X-VENDOR:keep me\r\n",
    "SEQUENCE:2\r\n",
    "ORGANIZER:mailto:ana@example.org\r\n",
    "ATTENDEE;PARTSTAT=ACCEPTED:mailto:ana@example.org\r\n",
    "ATTENDEE;PARTSTAT=ACCEPTED:mailto:bo@example.org\r\n",
    "END:VEVENT\r\n",
    "END:VCALENDAR\r\n",
);

#[test]
fn a_new_resource_has_the_required_lines_and_a_zone() {
    let root = new_resource(
        &draft(&["ana@example.org", "bo@example.org"]),
        "macro-1@example.org",
        &organizer(),
        &ctx(SchedulingMode::Server),
    )
    .unwrap();
    let text = serialize(&root);

    assert!(text.contains("PRODID:-//Macro//Calendar//EN\r\n"));
    assert!(text.contains("UID:macro-1@example.org\r\n"));
    assert!(text.contains("DTSTART;TZID=Europe/Berlin:20260310T090000\r\n"));
    assert!(text.contains("BEGIN:VTIMEZONE\r\nTZID:Europe/Berlin\r\n"));
    assert!(text.contains("ORGANIZER;CN=Ana:mailto:ana@example.org\r\n"));
    assert!(
        text.contains("ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED:mailto:ana@example.org\r\n")
    );
    assert!(text.contains(
        "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:bo@example.org\r\n"
    ));
    assert!(text.contains("TRIGGER:-PT10M\r\n"));
    assert!(!text.contains("SCHEDULE-AGENT"));
}

#[test]
fn client_mode_marks_guests_for_client_scheduling_only() {
    let root = new_resource(
        &draft(&["ana@example.org", "bo@example.org"]),
        "macro-1@example.org",
        &organizer(),
        &ctx(SchedulingMode::Client),
    )
    .unwrap();
    let text = serialize(&root);

    assert!(text.contains("RSVP=TRUE;SCHEDULE-AGENT=CLIENT:mailto:bo@example.org"));
    assert!(!text.contains("SCHEDULE-AGENT=CLIENT:mailto:ana@example.org"));
}

#[test]
fn a_new_resource_without_guests_names_no_organizer() {
    let root = new_resource(
        &draft(&[]),
        "macro-2@example.org",
        &organizer(),
        &ctx(SchedulingMode::Server),
    )
    .unwrap();

    assert!(event(&root).property("ORGANIZER").is_none());
}

#[test]
fn out_of_office_guest_policy_and_provider_meetings_are_refused() {
    let mut ooo = draft(&[]);
    ooo.out_of_office = Some(OutOfOfficeProperties::default());
    assert!(matches!(
        new_resource(&ooo, "u", &organizer(), &ctx(SchedulingMode::Server)),
        Err(WriteRefusal::ProviderRejected(_))
    ));

    let mut meet = draft(&[]);
    meet.conference = Some(ConferenceChange::GoogleMeet);
    assert!(matches!(
        new_resource(&meet, "u", &organizer(), &ctx(SchedulingMode::Server)),
        Err(WriteRefusal::ProviderRejected(_))
    ));
}

#[test]
fn a_title_patch_leaves_every_other_line_byte_identical() {
    let mut root = parse(SERIES.as_bytes()).unwrap();
    let patch = CalendarEventPatch {
        title: Some("Renamed".into()),
        ..CalendarEventPatch::default()
    };

    let effect = apply_patch(
        &mut root,
        &PatchScope::Series,
        &patch,
        &ctx(SchedulingMode::Server),
    )
    .unwrap();

    assert!(!effect.significant);
    let text = serialize(&root);
    assert!(text.contains("SUMMARY:Renamed\r\n"));
    assert!(text.contains("X-VENDOR:keep me\r\n"));
    assert!(text.contains("RRULE:FREQ=WEEKLY;COUNT=4\r\n"));
    assert!(text.contains("SEQUENCE:2\r\n"));
    assert!(text.contains("ATTENDEE;PARTSTAT=ACCEPTED:mailto:bo@example.org\r\n"));
}

#[test]
fn a_time_change_is_significant_and_resets_guests_answers() {
    let mut root = parse(SERIES.as_bytes()).unwrap();
    let patch = CalendarEventPatch {
        time: Some(EventTime::Timed {
            starts_at: Utc.with_ymd_and_hms(2026, 3, 2, 10, 0, 0).unwrap(),
            ends_at: Utc.with_ymd_and_hms(2026, 3, 2, 11, 0, 0).unwrap(),
            time_zone: None,
        }),
        ..CalendarEventPatch::default()
    };

    let effect = apply_patch(
        &mut root,
        &PatchScope::Series,
        &patch,
        &ctx(SchedulingMode::Server),
    )
    .unwrap();

    assert!(effect.significant);
    let text = serialize(&root);
    assert!(text.contains("SEQUENCE:3\r\n"));
    assert!(text.contains("PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:bo@example.org"));
    assert!(text.contains("ATTENDEE;PARTSTAT=ACCEPTED:mailto:ana@example.org\r\n"));
}

#[test]
fn an_instance_patch_creates_its_override() {
    let mut root = parse(SERIES.as_bytes()).unwrap();
    let patch = CalendarEventPatch {
        title: Some("Moved".into()),
        ..CalendarEventPatch::default()
    };
    let scope = PatchScope::Instance {
        original_start: "2026-03-09T08:00:00+00:00".into(),
    };

    apply_patch(&mut root, &scope, &patch, &ctx(SchedulingMode::Server)).unwrap();

    let overrides: Vec<&Component> = root
        .children("VEVENT")
        .filter(|e| e.property("RECURRENCE-ID").is_some())
        .collect();
    assert_eq!(overrides.len(), 1);
    assert_eq!(
        overrides[0].value("RECURRENCE-ID"),
        Some("20260309T080000Z")
    );
    assert_eq!(overrides[0].text("SUMMARY").as_deref(), Some("Moved"));
    assert!(overrides[0].property("RRULE").is_none());
    assert_eq!(event(&root).text("SUMMARY").as_deref(), Some("Weekly"));
}

#[test]
fn deleting_an_instance_writes_an_exdate_of_the_start_type() {
    let mut root = parse(SERIES.as_bytes()).unwrap();

    exclude_instance(
        &mut root,
        "2026-03-09T08:00:00+00:00",
        &ctx(SchedulingMode::Server),
    )
    .unwrap();

    let text = serialize(&root);
    assert!(text.contains("EXDATE:20260309T080000Z\r\n"));
    assert!(text.contains("SEQUENCE:3\r\n"));
}

#[test]
fn truncating_sets_a_utc_until_or_leaves_nothing() {
    let mut root = parse(SERIES.as_bytes()).unwrap();
    assert_eq!(
        truncate_before(
            &mut root,
            "2026-03-16T08:00:00+00:00",
            &ctx(SchedulingMode::Server)
        )
        .unwrap(),
        TruncateEffect::Truncated
    );
    assert!(serialize(&root).contains("RRULE:FREQ=WEEKLY;UNTIL=20260316T075959Z\r\n"));

    let mut root = parse(SERIES.as_bytes()).unwrap();
    assert_eq!(
        truncate_before(
            &mut root,
            "2026-03-02T08:00:00+00:00",
            &ctx(SchedulingMode::Server)
        )
        .unwrap(),
        TruncateEffect::NothingLeft
    );
}

#[test]
fn rsvp_changes_only_the_own_answer_including_through_an_alias() {
    let input = SERIES.replace(
        "ATTENDEE;PARTSTAT=ACCEPTED:mailto:ana@example.org",
        "ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ana.alias@example.org",
    );
    let mut root = parse(input.as_bytes()).unwrap();

    set_partstat(
        &mut root,
        &PatchScope::Series,
        AttendeeResponseStatus::Declined,
        &ctx(SchedulingMode::Server),
    )
    .unwrap();

    let text = serialize(&root);
    assert!(text.contains("ATTENDEE;PARTSTAT=DECLINED:mailto:ana.alias@example.org\r\n"));
    assert!(text.contains("ATTENDEE;PARTSTAT=ACCEPTED:mailto:bo@example.org\r\n"));
    assert!(text.contains("SEQUENCE:2\r\n"));
}

#[test]
fn rsvp_without_an_own_attendee_is_refused() {
    let input = SERIES.replace("mailto:ana@example.org", "mailto:other@example.org");
    let mut root = parse(input.as_bytes()).unwrap();

    assert_eq!(
        set_partstat(
            &mut root,
            &PatchScope::Series,
            AttendeeResponseStatus::Accepted,
            &ctx(SchedulingMode::Server)
        ),
        Err(WriteRefusal::NotAttendee)
    );
}

#[test]
fn adding_guests_adds_only_new_ones() {
    let mut root = parse(SERIES.as_bytes()).unwrap();
    let guests = [
        CalendarAttendeeInput {
            email: "BO@example.org".into(),
            is_optional: false,
            response_status: None,
        },
        CalendarAttendeeInput {
            email: "cy@example.org".into(),
            is_optional: true,
            response_status: None,
        },
    ];

    let added = add_attendees(
        &mut root,
        &PatchScope::Series,
        &guests,
        &ctx(SchedulingMode::Client),
    )
    .unwrap();

    assert_eq!(added, ["cy@example.org"]);
    assert!(serialize(&root).contains(
        "ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;SCHEDULE-AGENT=CLIENT:mailto:cy@example.org"
    ));
}
