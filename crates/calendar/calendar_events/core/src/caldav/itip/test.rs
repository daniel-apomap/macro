use chrono::TimeZone;
use chrono_tz::Tz;

use super::*;
use crate::domain::caldav::SchedulingMode;
use crate::domain::caldav::ical::parse;

fn ctx() -> NormalizeContext {
    NormalizeContext {
        addresses: Vec::new(),
        link_email: "ana@example.org".into(),
        calendar_time_zone: Some(Tz::Europe__Berlin),
    }
}

fn write_ctx() -> WriteContext {
    WriteContext {
        mode: SchedulingMode::Client,
        normalize: ctx(),
        now: Utc.with_ymd_and_hms(2026, 3, 1, 12, 0, 0).unwrap(),
    }
}

fn meeting(organizer: &str, guests: &[(&str, &str)], sequence: u32) -> Component {
    let mut text = format!(
        "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:m1\r\nDTSTART:20260310T090000Z\r\nSUMMARY:Plan\r\nSEQUENCE:{sequence}\r\nORGANIZER:mailto:{organizer}\r\n"
    );
    for (guest, partstat) in guests {
        text.push_str(&format!("ATTENDEE;PARTSTAT={partstat}:mailto:{guest}\r\n"));
    }
    text.push_str("BEGIN:VALARM\r\nACTION:DISPLAY\r\nTRIGGER:-PT5M\r\nEND:VALARM\r\n");
    text.push_str("END:VEVENT\r\nEND:VCALENDAR\r\n");
    parse(text.as_bytes()).unwrap()
}

fn inbound(message: &Component, stored: Option<&Component>, sender: &str) -> InboundOutcome {
    let ctx = write_ctx();
    apply_inbound(message, stored, Some(sender), &ctx, ctx.now)
}

#[test]
fn an_organizer_creating_with_guests_sends_one_request_without_alarms() {
    let after = meeting(
        "ana@example.org",
        &[
            ("ana@example.org", "ACCEPTED"),
            ("bo@example.org", "NEEDS-ACTION"),
        ],
        0,
    );

    let sent = messages(None, Some(&after), &ctx());

    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].method, ItipMethod::Request);
    assert_eq!(sent[0].recipients, ["bo@example.org"]);
    assert!(sent[0].ics.contains("METHOD:REQUEST\r\n"));
    assert!(!sent[0].ics.contains("VALARM"));
}

#[test]
fn removed_guests_get_a_cancel_and_unchanged_events_send_nothing() {
    let before = meeting(
        "ana@example.org",
        &[
            ("bo@example.org", "ACCEPTED"),
            ("cy@example.org", "ACCEPTED"),
        ],
        1,
    );
    let after = meeting("ana@example.org", &[("bo@example.org", "NEEDS-ACTION")], 2);

    let sent: Vec<(ItipMethod, Vec<String>)> = messages(Some(&before), Some(&after), &ctx())
        .into_iter()
        .map(|m| (m.method, m.recipients))
        .collect();
    assert_eq!(
        sent,
        [
            (ItipMethod::Request, vec!["bo@example.org".to_string()]),
            (ItipMethod::Cancel, vec!["cy@example.org".to_string()]),
        ]
    );

    assert!(messages(Some(&after), Some(&after), &ctx()).is_empty());
}

#[test]
fn an_organizer_deleting_cancels_for_every_guest() {
    let before = meeting("ana@example.org", &[("bo@example.org", "ACCEPTED")], 1);

    let sent = messages(Some(&before), None, &ctx());

    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].method, ItipMethod::Cancel);
    assert!(sent[0].ics.contains("STATUS:CANCELLED\r\n"));
    assert!(sent[0].ics.contains("SEQUENCE:2\r\n"));
}

#[test]
fn an_attendee_answer_replies_with_only_their_own_line() {
    let guests_before = [
        ("bo@example.org", "ACCEPTED"),
        ("ana@example.org", "NEEDS-ACTION"),
        ("cy@example.org", "ACCEPTED"),
    ];
    let guests_after = [
        ("bo@example.org", "ACCEPTED"),
        ("ana@example.org", "TENTATIVE"),
        ("cy@example.org", "ACCEPTED"),
    ];
    let before = meeting("bo@example.org", &guests_before, 1);
    let after = meeting("bo@example.org", &guests_after, 1);

    let sent = messages(Some(&before), Some(&after), &ctx());

    assert_eq!(sent.len(), 1);
    assert_eq!(sent[0].method, ItipMethod::Reply);
    assert_eq!(sent[0].recipients, ["bo@example.org"]);
    assert!(
        sent[0]
            .ics
            .contains("PARTSTAT=TENTATIVE:mailto:ana@example.org")
    );
    assert!(!sent[0].ics.contains("cy@example.org"));
    assert!(!sent[0].ics.contains("VALARM"));
}

#[test]
fn an_attendee_deleting_their_copy_declines() {
    let before = meeting("bo@example.org", &[("ana@example.org", "ACCEPTED")], 1);

    let sent = messages(Some(&before), None, &ctx());

    assert_eq!(sent.len(), 1);
    assert!(
        sent[0]
            .ics
            .contains("PARTSTAT=DECLINED:mailto:ana@example.org")
    );
}

#[test]
fn a_reply_applies_only_from_the_replying_attendee() {
    let stored = meeting("ana@example.org", &[("bo@example.org", "NEEDS-ACTION")], 1);
    let reply = parse(
        b"BEGIN:VCALENDAR\r\nMETHOD:REPLY\r\nBEGIN:VEVENT\r\nUID:m1\r\nSEQUENCE:1\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:bo@example.org\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
    )
    .unwrap();

    assert_eq!(
        inbound(&reply, Some(&stored), "eve@example.org"),
        InboundOutcome::Ignore("sender is not the replying attendee")
    );
    let InboundOutcome::Update(updated) = inbound(&reply, Some(&stored), "Bo@Example.org") else {
        panic!("not applied");
    };
    assert!(serialize(&updated).contains("ATTENDEE;PARTSTAT=ACCEPTED:mailto:bo@example.org"));
}

#[test]
fn a_cancel_applies_only_from_the_organizer() {
    let stored = meeting("bo@example.org", &[("ana@example.org", "ACCEPTED")], 1);
    let cancel = parse(
        b"BEGIN:VCALENDAR\r\nMETHOD:CANCEL\r\nBEGIN:VEVENT\r\nUID:m1\r\nSEQUENCE:2\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
    )
    .unwrap();

    assert_eq!(
        inbound(&cancel, Some(&stored), "eve@example.org"),
        InboundOutcome::Ignore("sender is not the organizer")
    );
    let InboundOutcome::Update(updated) = inbound(&cancel, Some(&stored), "bo@example.org") else {
        panic!("not applied");
    };
    assert!(serialize(&updated).contains("STATUS:CANCELLED"));
}

#[test]
fn an_unknown_request_is_a_new_invitation_and_counters_are_ignored() {
    let request = parse(
        b"BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nBEGIN:VEVENT\r\nUID:new\r\nDTSTART:20260310T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
    )
    .unwrap();
    assert!(matches!(
        inbound(&request, None, "bo@example.org"),
        InboundOutcome::NewInvitation(_)
    ));

    let stored = meeting("bo@example.org", &[("ana@example.org", "ACCEPTED")], 1);
    let counter = parse(
        b"BEGIN:VCALENDAR\r\nMETHOD:COUNTER\r\nBEGIN:VEVENT\r\nUID:m1\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n",
    )
    .unwrap();
    assert_eq!(
        inbound(&counter, Some(&stored), "bo@example.org"),
        InboundOutcome::Ignore("unsupported method")
    );
}
