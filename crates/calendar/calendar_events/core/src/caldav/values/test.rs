use super::*;
use crate::domain::caldav::ical::parse;

#[test]
fn durations_parse_and_format() {
    assert_eq!(parse_duration("PT15M"), Some(Duration::minutes(15)));
    assert_eq!(parse_duration("-PT1H30M"), Some(-Duration::minutes(90)));
    assert_eq!(parse_duration("P1W"), Some(Duration::weeks(1)));
    assert_eq!(parse_duration("P1DT2H"), Some(Duration::hours(26)));
    assert_eq!(parse_duration("P"), None);
    assert_eq!(parse_duration("PT5"), None);
    assert_eq!(parse_duration("P1H"), None);

    assert_eq!(format_duration(-Duration::minutes(15)), "-PT15M");
    assert_eq!(format_duration(Duration::days(1)), "P1D");
    assert_eq!(format_duration(Duration::minutes(90)), "PT1H30M");
}

#[test]
fn offsets_parse_with_optional_seconds() {
    assert_eq!(parse_offset("+0100"), Some(3600));
    assert_eq!(parse_offset("-0530"), Some(-19800));
    assert_eq!(parse_offset("+013000"), Some(5400));
    assert_eq!(parse_offset("0100"), None);
}

#[test]
fn time_values_keep_their_kind() {
    assert_eq!(
        parse_time_value("20260301", None, false),
        Some(IcalTime::Date(NaiveDate::from_ymd_opt(2026, 3, 1).unwrap()))
    );
    assert_eq!(
        parse_time_value("20260301T090000Z", None, false),
        Some(IcalTime::Utc(
            Utc.with_ymd_and_hms(2026, 3, 1, 9, 0, 0).unwrap()
        ))
    );
    assert!(matches!(
        parse_time_value("20260301T090000", Some("Europe/Berlin"), false),
        Some(IcalTime::Local(_, Some(_)))
    ));
}

#[test]
fn gaps_move_forward_and_ambiguous_times_take_the_first() {
    let berlin = Tz::Europe__Berlin;
    let gap = NaiveDate::from_ymd_opt(2026, 3, 29)
        .unwrap()
        .and_hms_opt(2, 30, 0)
        .unwrap();
    assert_eq!(
        localize(gap, berlin),
        Utc.with_ymd_and_hms(2026, 3, 29, 1, 30, 0).unwrap()
    );
    let twice = NaiveDate::from_ymd_opt(2026, 10, 25)
        .unwrap()
        .and_hms_opt(2, 30, 0)
        .unwrap();
    assert_eq!(
        localize(twice, berlin),
        Utc.with_ymd_and_hms(2026, 10, 25, 0, 30, 0).unwrap()
    );
}

const ZONES: &str = concat!(
    "BEGIN:VCALENDAR\r\n",
    "BEGIN:VTIMEZONE\r\n",
    "TZID:Custom Central\r\n",
    "BEGIN:STANDARD\r\n",
    "TZOFFSETFROM:+0200\r\n",
    "TZOFFSETTO:+0100\r\n",
    "DTSTART:19701025T030000\r\n",
    "END:STANDARD\r\n",
    "BEGIN:DAYLIGHT\r\n",
    "TZOFFSETFROM:+0100\r\n",
    "TZOFFSETTO:+0200\r\n",
    "DTSTART:19700329T020000\r\n",
    "END:DAYLIGHT\r\n",
    "END:VTIMEZONE\r\n",
    "BEGIN:VTIMEZONE\r\n",
    "TZID:Lic Zone\r\n",
    "X-LIC-LOCATION:America/New_York\r\n",
    "BEGIN:STANDARD\r\n",
    "TZOFFSETTO:-0500\r\n",
    "DTSTART:19701101T020000\r\n",
    "END:STANDARD\r\n",
    "END:VTIMEZONE\r\n",
    "BEGIN:VTIMEZONE\r\n",
    "TZID:Nowhere\r\n",
    "BEGIN:STANDARD\r\n",
    "TZOFFSETTO:+0317\r\n",
    "DTSTART:19700101T000000\r\n",
    "END:STANDARD\r\n",
    "END:VTIMEZONE\r\n",
    "END:VCALENDAR\r\n",
);

#[test]
fn tzids_resolve_by_name_prefix_windows_location_and_observances() {
    let root = parse(ZONES.as_bytes()).unwrap();
    let resolver = ZoneResolver::new(&root, Some(Tz::Europe__Paris));

    assert_eq!(
        resolver.resolve("Europe/Berlin", 2026),
        Some(Tz::Europe__Berlin)
    );
    assert_eq!(
        resolver.resolve("/mozilla.org/20050126_1/Europe/Berlin", 2026),
        Some(Tz::Europe__Berlin)
    );
    assert_eq!(
        resolver.resolve(
            "/softwarestudio.org/Olson_20011030_5/America/Argentina/Buenos_Aires",
            2026
        ),
        Some(Tz::America__Argentina__Buenos_Aires)
    );
    assert_eq!(
        resolver.resolve("W. Europe Standard Time", 2026),
        Some(Tz::Europe__Berlin)
    );
    assert_eq!(
        resolver.resolve("Lic Zone", 2026),
        Some(Tz::America__New_York)
    );
    // The observances match the calendar's own zone before common zones.
    assert_eq!(
        resolver.resolve("Custom Central", 2026),
        Some(Tz::Europe__Paris)
    );
    assert_eq!(resolver.resolve("Nowhere", 2026), None);
    assert_eq!(resolver.resolve("Unknown/Zone", 2026), None);
}
