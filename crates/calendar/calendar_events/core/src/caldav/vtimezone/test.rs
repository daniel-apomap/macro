use chrono::NaiveDateTime;

use super::*;
use crate::domain::caldav::ical::{parse, serialize};
use crate::domain::caldav::values::parse_offset;

/// The offset a reader applying only the observances gets at `instant`: the
/// latest observance that began at or before it.
fn offset_from_observances(timezone: &Component, instant: DateTime<Utc>) -> Option<i32> {
    timezone
        .components
        .iter()
        .filter_map(|observance| {
            let from = parse_offset(observance.value("TZOFFSETFROM")?)?;
            let to = parse_offset(observance.value("TZOFFSETTO")?)?;
            let local =
                NaiveDateTime::parse_from_str(observance.value("DTSTART")?, LOCAL_FORMAT).ok()?;
            let begins = (local - Duration::seconds(i64::from(from))).and_utc();
            Some((begins, to))
        })
        .filter(|(begins, _)| *begins <= instant)
        .max_by_key(|(begins, _)| *begins)
        .map(|(_, to)| to)
}

#[test]
fn generated_zones_give_the_same_offsets_as_chrono_tz_for_five_years() {
    let zones = [
        Tz::Europe__Berlin,
        Tz::Europe__London,
        Tz::America__New_York,
        Tz::America__Los_Angeles,
        Tz::America__Sao_Paulo,
        Tz::Australia__Sydney,
        Tz::Australia__Lord_Howe,
        Tz::Asia__Tokyo,
        Tz::Asia__Kolkata,
        Tz::Pacific__Auckland,
        Tz::Africa__Casablanca,
        Tz::Asia__Tehran,
    ];
    let from = Utc.with_ymd_and_hms(2026, 1, 1, 0, 0, 0).unwrap();
    let until = from + Duration::days(365 * HORIZON_YEARS);

    for zone in zones {
        let generated = vtimezone(zone, from, until);
        let calendar = format!(
            "BEGIN:VCALENDAR\r\n{}END:VCALENDAR\r\n",
            serialize(&generated)
        );
        let reparsed = parse(calendar.as_bytes()).unwrap();
        let timezone = reparsed.children("VTIMEZONE").next().unwrap();

        let mut instant = from;
        while instant < until {
            assert_eq!(
                offset_from_observances(timezone, instant),
                Some(offset_at(zone, instant)),
                "{zone} at {instant}"
            );
            instant += Duration::hours(7);
        }
    }
}

#[test]
fn offsets_format_with_seconds_only_when_needed() {
    assert_eq!(format_offset(3600), "+0100");
    assert_eq!(format_offset(-19800), "-0530");
    assert_eq!(format_offset(20_700), "+0545");
    assert_eq!(format_offset(-1), "-000001");
}
