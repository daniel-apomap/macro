//! `VTIMEZONE` components for the zones Macro writes, generated from
//! chrono-tz: one explicit `STANDARD`/`DAYLIGHT` observance per transition,
//! so a reader without the IANA database computes the same instants.

use chrono::{DateTime, Duration, Offset, TimeZone, Utc};
use chrono_tz::{OffsetComponents, Tz};

use super::ical::{Component, Property};
use super::values::LOCAL_FORMAT;

#[cfg(test)]
mod test;

/// How far ahead of the series start transitions are written at most.
pub const HORIZON_YEARS: i64 = 5;

/// The `VTIMEZONE` for `zone` covering `[from, until]`.
pub fn vtimezone(zone: Tz, from: DateTime<Utc>, until: DateTime<Utc>) -> Component {
    let mut timezone = Component::new("VTIMEZONE");
    timezone
        .properties
        .push(Property::new("TZID", Vec::new(), zone.name()));

    // The offset in effect at the start, as an observance without change.
    let first = offset_at(zone, from);
    timezone
        .components
        .push(observance(zone, from, first, first));

    let mut day = from;
    let mut previous = first;
    while day < until {
        let next = (day + Duration::days(1)).min(until);
        let offset = offset_at(zone, next);
        if offset != previous {
            let instant = transition(zone, day, next, previous);
            timezone
                .components
                .push(observance(zone, instant, previous, offset));
            previous = offset;
        }
        day = next;
    }
    timezone
}

/// The UTC offset (seconds) of `zone` at `instant`.
fn offset_at(zone: Tz, instant: DateTime<Utc>) -> i32 {
    zone.offset_from_utc_datetime(&instant.naive_utc())
        .fix()
        .local_minus_utc()
}

/// The first second in `(low, high]` whose offset differs from `before`.
fn transition(
    zone: Tz,
    mut low: DateTime<Utc>,
    mut high: DateTime<Utc>,
    before: i32,
) -> DateTime<Utc> {
    while high - low > Duration::seconds(1) {
        let middle = low + (high - low) / 2;
        if offset_at(zone, middle) == before {
            low = middle;
        } else {
            high = middle;
        }
    }
    high
}

/// One observance starting at `instant` (UTC), changing `from` to `to`.
fn observance(zone: Tz, instant: DateTime<Utc>, from: i32, to: i32) -> Component {
    let is_daylight = zone
        .offset_from_utc_datetime(&instant.naive_utc())
        .dst_offset()
        != Duration::zero();
    let mut component = Component::new(if is_daylight { "DAYLIGHT" } else { "STANDARD" });
    // DTSTART is the local time the observance begins, read in the offset
    // before it (RFC 5545 §3.6.5).
    let local = instant.naive_utc() + Duration::seconds(i64::from(from));
    component.properties.push(Property::new(
        "DTSTART",
        Vec::new(),
        local.format(LOCAL_FORMAT).to_string(),
    ));
    component.properties.push(Property::new(
        "TZOFFSETFROM",
        Vec::new(),
        format_offset(from),
    ));
    component
        .properties
        .push(Property::new("TZOFFSETTO", Vec::new(), format_offset(to)));
    component
}

/// `+hhmm`, or `+hhmmss` when seconds are not zero.
pub fn format_offset(seconds: i32) -> String {
    let sign = if seconds < 0 { '-' } else { '+' };
    let seconds = seconds.unsigned_abs();
    let (hours, minutes, rest) = (seconds / 3600, (seconds % 3600) / 60, seconds % 60);
    if rest == 0 {
        format!("{sign}{hours:02}{minutes:02}")
    } else {
        format!("{sign}{hours:02}{minutes:02}{rest:02}")
    }
}
