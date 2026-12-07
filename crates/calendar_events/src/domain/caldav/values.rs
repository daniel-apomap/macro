//! iCalendar value types shared by reads and writes: DATE, DATE-TIME,
//! DURATION, UTC offsets, and `TZID` resolution to IANA zones.

use chrono::{DateTime, Datelike, Duration, NaiveDate, NaiveDateTime, Offset, TimeZone, Utc};
use chrono_tz::Tz;

use super::ical::{Component, Property};
use crate::domain::time_zone::windows;

#[cfg(test)]
mod test;

/// `YYYYMMDD`.
pub const DATE_FORMAT: &str = "%Y%m%d";
/// `YYYYMMDDTHHMMSS`, local or floating.
pub const LOCAL_FORMAT: &str = "%Y%m%dT%H%M%S";
/// `YYYYMMDDTHHMMSSZ`.
pub const UTC_FORMAT: &str = "%Y%m%dT%H%M%SZ";

/// Zones tried, after the calendar's own, when a `VTIMEZONE` names no zone
/// Macro knows and only its observances can identify it.
const COMMON_ZONES: &[Tz] = &[
    Tz::Europe__Berlin,
    Tz::Europe__London,
    Tz::Europe__Paris,
    Tz::Europe__Helsinki,
    Tz::Europe__Moscow,
    Tz::Europe__Istanbul,
    Tz::Europe__Lisbon,
    Tz::America__New_York,
    Tz::America__Chicago,
    Tz::America__Denver,
    Tz::America__Los_Angeles,
    Tz::America__Phoenix,
    Tz::America__Sao_Paulo,
    Tz::Asia__Tokyo,
    Tz::Asia__Shanghai,
    Tz::Asia__Kolkata,
    Tz::Asia__Dubai,
    Tz::Asia__Singapore,
    Tz::Australia__Sydney,
    Tz::Pacific__Auckland,
    Tz::UTC,
];

/// A DATE or DATE-TIME value as written.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum IcalTime {
    /// `VALUE=DATE`.
    Date(NaiveDate),
    /// A UTC DATE-TIME (`...Z`).
    Utc(DateTime<Utc>),
    /// A local DATE-TIME with its `TZID`, or floating without one.
    Local(NaiveDateTime, Option<String>),
}

/// Parse a DATE or DATE-TIME property (`DTSTART`, `DTEND`, `RECURRENCE-ID`).
pub fn parse_time(property: &Property) -> Option<IcalTime> {
    let is_date = property
        .param("VALUE")
        .is_some_and(|value| value.eq_ignore_ascii_case("DATE"));
    parse_time_value(property.value.trim(), property.param("TZID"), is_date)
}

/// Parse one DATE or DATE-TIME value text.
pub fn parse_time_value(value: &str, tzid: Option<&str>, is_date: bool) -> Option<IcalTime> {
    if is_date || value.len() == 8 {
        return NaiveDate::parse_from_str(value, DATE_FORMAT)
            .ok()
            .map(IcalTime::Date);
    }
    if let Some(utc) = value.strip_suffix(['Z', 'z']) {
        return NaiveDateTime::parse_from_str(utc, LOCAL_FORMAT)
            .ok()
            .map(|naive| IcalTime::Utc(naive.and_utc()));
    }
    NaiveDateTime::parse_from_str(value, LOCAL_FORMAT)
        .ok()
        .map(|naive| IcalTime::Local(naive, tzid.map(str::to_string)))
}

/// A signed RFC 5545 DURATION (`[+-]P[nW][nD][T[nH][nM][nS]]`).
pub fn parse_duration(value: &str) -> Option<Duration> {
    let value = value.trim();
    let (negative, rest) = match value.as_bytes().first()? {
        b'-' => (true, &value[1..]),
        b'+' => (false, &value[1..]),
        _ => (false, value),
    };
    let rest = rest.strip_prefix(['P', 'p'])?;
    let mut total = Duration::zero();
    let mut number = String::new();
    let mut in_time = false;
    let mut any = false;
    for c in rest.chars() {
        match c {
            '0'..='9' => number.push(c),
            'T' | 't' => in_time = true,
            unit => {
                let amount: i64 = number.parse().ok()?;
                number.clear();
                any = true;
                total += match (unit.to_ascii_uppercase(), in_time) {
                    ('W', false) => Duration::weeks(amount),
                    ('D', false) => Duration::days(amount),
                    ('H', true) => Duration::hours(amount),
                    ('M', true) => Duration::minutes(amount),
                    ('S', true) => Duration::seconds(amount),
                    _ => return None,
                };
            }
        }
    }
    if !number.is_empty() || !any {
        return None;
    }
    Some(if negative { -total } else { total })
}

/// Format a duration as a DURATION value (`PT15M`, `-PT1H30M`, `P1D`).
pub fn format_duration(duration: Duration) -> String {
    let sign = if duration < Duration::zero() { "-" } else { "" };
    let seconds = duration.num_seconds().abs();
    if seconds % 86_400 == 0 && seconds > 0 {
        return format!("{sign}P{}D", seconds / 86_400);
    }
    let (hours, minutes, rest) = (seconds / 3600, (seconds % 3600) / 60, seconds % 60);
    let mut out = format!("{sign}PT");
    if hours > 0 {
        out.push_str(&format!("{hours}H"));
    }
    if minutes > 0 {
        out.push_str(&format!("{minutes}M"));
    }
    if rest > 0 || (hours == 0 && minutes == 0) {
        out.push_str(&format!("{rest}S"));
    }
    out
}

/// A UTC offset (`+0100`, `-053000`) in seconds.
pub fn parse_offset(value: &str) -> Option<i32> {
    let value = value.trim();
    let sign = match value.as_bytes().first()? {
        b'+' => 1,
        b'-' => -1,
        _ => return None,
    };
    let digits = &value[1..];
    if !(digits.len() == 4 || digits.len() == 6) || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let hours: i32 = digits[0..2].parse().ok()?;
    let minutes: i32 = digits[2..4].parse().ok()?;
    let seconds: i32 = digits.get(4..6).map_or(Some(0), |s| s.parse().ok())?;
    Some(sign * (hours * 3600 + minutes * 60 + seconds))
}

/// The UTC instant of a local time in `zone`. An ambiguous time takes its
/// first occurrence; a time in a gap is read with the offset before the gap
/// (RFC 5545 §3.3.5), which moves it forward by the gap's length.
pub fn localize(naive: NaiveDateTime, zone: Tz) -> DateTime<Utc> {
    match zone.from_local_datetime(&naive).earliest() {
        Some(local) => local.with_timezone(&Utc),
        None => {
            let before = zone
                .offset_from_utc_datetime(&(naive - Duration::hours(12)))
                .fix()
                .local_minus_utc();
            (naive - Duration::seconds(i64::from(before))).and_utc()
        }
    }
}

/// Resolves `TZID`s to IANA zones (plan §8.2, in order): an IANA name, the
/// `Area/City` tail of a prefixed id, a Windows name, the `VTIMEZONE`'s
/// `X-LIC-LOCATION`, then a zone whose offsets match the `VTIMEZONE`'s
/// observances (the calendar's zone first, then common zones).
pub struct ZoneResolver<'a> {
    timezones: Vec<&'a Component>,
    calendar_zone: Option<Tz>,
}

impl<'a> ZoneResolver<'a> {
    /// Use the resource's `VTIMEZONE`s and the calendar's zone.
    pub fn new(root: &'a Component, calendar_zone: Option<Tz>) -> Self {
        Self {
            timezones: root.children("VTIMEZONE").collect(),
            calendar_zone,
        }
    }

    /// The zone `tzid` names, judged around `year` for observance matching.
    pub fn resolve(&self, tzid: &str, year: i32) -> Option<Tz> {
        let tzid = tzid.trim().trim_matches('"');
        if let Some(zone) = named_zone(tzid) {
            return Some(zone);
        }
        let definition = self
            .timezones
            .iter()
            .find(|timezone| timezone.value("TZID").is_some_and(|id| id.trim() == tzid))?;
        if let Some(zone) = definition
            .value("X-LIC-LOCATION")
            .and_then(|location| named_zone(location.trim()))
        {
            return Some(zone);
        }
        let observed = observed_offsets(definition)?;
        self.calendar_zone
            .into_iter()
            .chain(COMMON_ZONES.iter().copied())
            .find(|zone| zone_offsets(*zone, year) == observed)
    }
}

/// An IANA name, a prefixed id ending in one, or a Windows name.
fn named_zone(tzid: &str) -> Option<Tz> {
    if let Ok(zone) = tzid.parse::<Tz>() {
        return Some(zone);
    }
    // Prefixed ids such as `/mozilla.org/20050126_1/Europe/Berlin` or
    // `/softwarestudio.org/Olson_20011030_5/America/Argentina/Buenos_Aires`.
    let segments: Vec<&str> = tzid.split('/').filter(|s| !s.is_empty()).collect();
    for take in [3, 2] {
        if segments.len() > take
            && let Some(tail) = segments.get(segments.len() - take..)
            && let Ok(zone) = tail.join("/").parse::<Tz>()
        {
            return Some(zone);
        }
    }
    windows::iana_zone(tzid).and_then(|zone| zone.parse().ok())
}

/// The sorted standard and daylight offsets a `VTIMEZONE` declares.
fn observed_offsets(definition: &Component) -> Option<Vec<i32>> {
    let mut offsets: Vec<i32> = definition
        .components
        .iter()
        .filter(|c| c.name == "STANDARD" || c.name == "DAYLIGHT")
        .filter_map(|c| c.value("TZOFFSETTO").and_then(parse_offset))
        .collect();
    if offsets.is_empty() {
        return None;
    }
    offsets.sort_unstable();
    offsets.dedup();
    Some(offsets)
}

/// The sorted distinct offsets a zone uses in mid-January and mid-July.
fn zone_offsets(zone: Tz, year: i32) -> Vec<i32> {
    let mut offsets: Vec<i32> = [1, 7]
        .into_iter()
        .filter_map(|month| NaiveDate::from_ymd_opt(year, month, 15))
        .filter_map(|date| date.and_hms_opt(12, 0, 0))
        .map(|noon| {
            zone.offset_from_utc_datetime(&noon)
                .fix()
                .local_minus_utc()
        })
        .collect();
    offsets.sort_unstable();
    offsets.dedup();
    offsets
}

/// The year a time value falls in, for observance matching.
pub fn year_of(time: &IcalTime) -> i32 {
    match time {
        IcalTime::Date(date) => date.year(),
        IcalTime::Utc(instant) => instant.year(),
        IcalTime::Local(naive, _) => naive.year(),
    }
}
