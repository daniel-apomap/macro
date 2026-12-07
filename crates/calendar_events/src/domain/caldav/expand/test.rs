use chrono::TimeZone;

use super::*;
use crate::domain::caldav::ical::parse;

fn range(from: (i32, u32, u32), until: (i32, u32, u32)) -> OccurrenceRange {
    let starts_at = Utc
        .with_ymd_and_hms(from.0, from.1, from.2, 0, 0, 0)
        .unwrap();
    let ends_at = Utc
        .with_ymd_and_hms(until.0, until.1, until.2, 0, 0, 0)
        .unwrap();
    OccurrenceRange {
        starts_at,
        ends_at,
        start_date: starts_at.date_naive(),
        end_date: ends_at.date_naive(),
    }
}

fn berlin_nine(date: (i32, u32, u32)) -> MasterTimes {
    MasterTimes {
        start: SeriesStart::Zoned(
            NaiveDate::from_ymd_opt(date.0, date.1, date.2)
                .unwrap()
                .and_hms_opt(9, 0, 0)
                .unwrap(),
            Tz::Europe__Berlin,
        ),
        duration: Duration::hours(1),
        time_zone: Some("Europe/Berlin".into()),
    }
}

fn keys(expanded: &Expanded) -> Vec<String> {
    expanded
        .occurrences
        .iter()
        .map(|o| o.occurrence_key.clone())
        .collect()
}

#[test]
fn a_weekly_berlin_series_keeps_nine_oclock_across_both_transitions() {
    let expanded = expand(
        Uuid::nil(),
        &berlin_nine((2026, 3, 23)),
        &["RRULE:FREQ=WEEKLY;COUNT=2".into()],
        &[],
        &range((2026, 1, 1), (2027, 1, 1)),
    )
    .unwrap();
    assert_eq!(
        keys(&expanded),
        ["2026-03-23T08:00:00+00:00", "2026-03-30T07:00:00+00:00"]
    );

    let autumn = expand(
        Uuid::nil(),
        &berlin_nine((2026, 10, 19)),
        &["RRULE:FREQ=WEEKLY;COUNT=2".into()],
        &[],
        &range((2026, 1, 1), (2027, 1, 1)),
    )
    .unwrap();
    assert_eq!(
        keys(&autumn),
        ["2026-10-19T07:00:00+00:00", "2026-10-26T08:00:00+00:00"]
    );
}

#[test]
fn keys_equal_the_event_start_keys() {
    let expanded = expand(
        Uuid::nil(),
        &berlin_nine((2026, 3, 23)),
        &[],
        &[],
        &range((2026, 1, 1), (2027, 1, 1)),
    )
    .unwrap();

    let start = Utc.with_ymd_and_hms(2026, 3, 23, 8, 0, 0).unwrap();
    assert_eq!(keys(&expanded), [EventStart::Timed(start).occurrence_key()]);
    assert_eq!(expanded.occurrences[0].recurrence_id, None);
}

#[test]
fn until_is_inclusive_and_local_until_reads_in_the_start_zone() {
    let root = parse(
        concat!(
            "BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:x\r\n",
            "DTSTART;TZID=Europe/Berlin:20260302T090000\r\n",
            "RRULE:FREQ=DAILY;UNTIL=20260304T090000\r\n",
            "END:VEVENT\r\nEND:VCALENDAR\r\n"
        )
        .as_bytes(),
    )
    .unwrap();
    let master = root.children("VEVENT").next().unwrap();
    let resolver = ZoneResolver::new(&root, None);
    let times = berlin_nine((2026, 3, 2));

    let lines = recurrence_lines(master, &times.start, &resolver).unwrap();
    assert_eq!(lines, ["RRULE:FREQ=DAILY;UNTIL=20260304T080000Z"]);

    let expanded = expand(
        Uuid::nil(),
        &times,
        &lines,
        &[],
        &range((2026, 1, 1), (2027, 1, 1)),
    )
    .unwrap();
    assert_eq!(expanded.occurrences.len(), 3);
}

#[test]
fn all_day_monthly_by_day_series_repeat_by_date() {
    let times = MasterTimes {
        start: SeriesStart::AllDay(NaiveDate::from_ymd_opt(2026, 1, 5).unwrap()),
        duration: Duration::days(1),
        time_zone: None,
    };

    let expanded = expand(
        Uuid::nil(),
        &times,
        &["RRULE:FREQ=MONTHLY;BYDAY=1MO;COUNT=3".into()],
        &[],
        &range((2026, 1, 1), (2027, 1, 1)),
    )
    .unwrap();

    assert_eq!(keys(&expanded), ["2026-01-05", "2026-02-02", "2026-03-02"]);
    assert_eq!(
        expanded.occurrences[1].time,
        EventTime::AllDay {
            start_date: NaiveDate::from_ymd_opt(2026, 2, 2).unwrap(),
            end_date: NaiveDate::from_ymd_opt(2026, 2, 3).unwrap(),
        }
    );
}

#[test]
fn the_window_bounds_instances_and_the_cap_truncates() {
    let windowed = expand(
        Uuid::nil(),
        &berlin_nine((2026, 1, 5)),
        &["RRULE:FREQ=DAILY".into()],
        &[],
        &range((2026, 2, 1), (2026, 2, 8)),
    )
    .unwrap();
    assert_eq!(windowed.occurrences.len(), 7);
    assert!(!windowed.truncated);

    let minutely = MasterTimes {
        start: SeriesStart::Utc(Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap()),
        duration: Duration::minutes(1),
        time_zone: None,
    };
    let capped = expand(
        Uuid::nil(),
        &minutely,
        &["RRULE:FREQ=MINUTELY".into()],
        &[],
        &range((2026, 1, 1), (2026, 1, 8)),
    )
    .unwrap();
    assert!(capped.truncated);
    assert!(capped.occurrences.len() <= usize::from(MAX_INSTANCES));
}
