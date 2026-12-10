//! Recurrence expansion: `RRULE`, `RDATE` and `EXDATE` with overrides,
//! bounded to the maintained window.

use std::collections::BTreeMap;

use chrono::{DateTime, Duration, NaiveDate, NaiveDateTime, Utc};
use chrono_tz::Tz;
use rrule::RRuleSet;
use uuid::Uuid;

use super::ical::Component;
use super::normalize::Unreadable;
use super::values::{
    DATE_FORMAT, IcalTime, LOCAL_FORMAT, UTC_FORMAT, ZoneResolver, localize, parse_time_value,
    year_of,
};
use crate::domain::models::{
    CalendarEventOverride, CalendarOccurrence, EventStart, EventStatus, EventTime, OccurrenceRange,
};

#[cfg(test)]
mod test;

/// Most instances one series materializes per window, as Google is bounded
/// by its instances page limit.
pub const MAX_INSTANCES: u16 = 2000;

/// How a series' start repeats.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum SeriesStart {
    /// All-day: repeats by date.
    AllDay(NaiveDate),
    /// Local wall time in a zone: repeats at that wall time.
    Zoned(NaiveDateTime, Tz),
    /// A UTC instant.
    Utc(DateTime<Utc>),
}

impl SeriesStart {
    /// The `DTSTART` line rrule expands from.
    fn dtstart_line(&self) -> String {
        match self {
            Self::AllDay(date) => format!("DTSTART;VALUE=DATE:{}", date.format(DATE_FORMAT)),
            Self::Zoned(local, zone) => {
                format!(
                    "DTSTART;TZID={}:{}",
                    zone.name(),
                    local.format(LOCAL_FORMAT)
                )
            }
            Self::Utc(instant) => format!("DTSTART:{}", instant.format(UTC_FORMAT)),
        }
    }

    /// The occurrence key a start in this series' form has.
    fn start_of(&self, instant: DateTime<Utc>) -> EventStart {
        match self {
            Self::AllDay(_) => EventStart::AllDay(instant.date_naive()),
            Self::Zoned(..) | Self::Utc(_) => EventStart::Timed(instant),
        }
    }

    /// A value of `time` in this series' form, for `RDATE`/`EXDATE`.
    fn convert(&self, time: &IcalTime, resolver: &ZoneResolver<'_>) -> Option<String> {
        let instant = |time: &IcalTime| -> Option<DateTime<Utc>> {
            match time {
                IcalTime::Utc(instant) => Some(*instant),
                IcalTime::Local(local, Some(tzid)) => {
                    Some(localize(*local, resolver.resolve(tzid, year_of(time))?))
                }
                IcalTime::Local(local, None) => match self {
                    Self::Zoned(_, zone) => Some(localize(*local, *zone)),
                    _ => Some(local.and_utc()),
                },
                IcalTime::Date(date) => date.and_hms_opt(0, 0, 0).map(|t| t.and_utc()),
            }
        };
        match (self, time) {
            (Self::AllDay(_), IcalTime::Date(date)) => Some(date.format(DATE_FORMAT).to_string()),
            (Self::AllDay(_), IcalTime::Local(local, _)) => {
                Some(local.date().format(DATE_FORMAT).to_string())
            }
            (Self::AllDay(_), IcalTime::Utc(instant)) => {
                Some(instant.date_naive().format(DATE_FORMAT).to_string())
            }
            (Self::Zoned(start, _), IcalTime::Date(date)) => {
                Some(date.and_time(start.time()).format(LOCAL_FORMAT).to_string())
            }
            (Self::Zoned(_, zone), _) => Some(
                instant(time)?
                    .with_timezone(zone)
                    .naive_local()
                    .format(LOCAL_FORMAT)
                    .to_string(),
            ),
            (Self::Utc(start), IcalTime::Date(date)) => Some(
                date.and_time(start.time())
                    .and_utc()
                    .format(UTC_FORMAT)
                    .to_string(),
            ),
            (Self::Utc(_), _) => Some(instant(time)?.format(UTC_FORMAT).to_string()),
        }
    }

    /// The parameters `RDATE`/`EXDATE` lines carry in this form.
    fn list_params(&self) -> String {
        match self {
            Self::AllDay(_) => ";VALUE=DATE".into(),
            Self::Zoned(_, zone) => format!(";TZID={}", zone.name()),
            Self::Utc(_) => String::new(),
        }
    }
}

/// A series' start and length.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MasterTimes {
    /// How the series repeats.
    pub start: SeriesStart,
    /// The first instance's length.
    pub duration: Duration,
    /// The zone name events of this series carry, if any.
    pub time_zone: Option<String>,
}

/// The materialized instances of one series within a window.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Expanded {
    /// Instances overlapping the window, in key order.
    pub occurrences: Vec<CalendarOccurrence>,
    /// Whether the series had more instances than [`MAX_INSTANCES`].
    pub truncated: bool,
}

/// The recurrence lines of `master`, rewritten in the series' form so rrule
/// can read them: `UNTIL` in UTC for timed series and as a DATE for all-day
/// ones, and every `RDATE`/`EXDATE` value in the start's zone and value type.
pub fn recurrence_lines(
    master: &Component,
    start: &SeriesStart,
    resolver: &ZoneResolver<'_>,
) -> Result<Vec<String>, Unreadable> {
    let mut lines = Vec::new();
    for property in &master.properties {
        match property.name.as_str() {
            "RRULE" => lines.push(format!("RRULE:{}", rrule_value(&property.value, start)?)),
            "RDATE" | "EXDATE" => {
                let is_date = property
                    .param("VALUE")
                    .is_some_and(|value| value.eq_ignore_ascii_case("DATE"));
                let mut values = Vec::new();
                for value in property.value.split(',') {
                    // An RDATE period keeps its start.
                    let value = value.split('/').next().unwrap_or(value).trim();
                    let time = parse_time_value(value, property.param("TZID"), is_date)
                        .ok_or_else(|| Unreadable::at(&property.name))?;
                    values.push(
                        start
                            .convert(&time, resolver)
                            .ok_or_else(|| Unreadable::at(&format!("{}.TZID", property.name)))?,
                    );
                }
                if !values.is_empty() {
                    lines.push(format!(
                        "{}{}:{}",
                        property.name,
                        start.list_params(),
                        values.join(",")
                    ));
                }
            }
            _ => {}
        }
    }
    Ok(lines)
}

/// An `RRULE` value with its `UNTIL` in the form rrule requires.
fn rrule_value(value: &str, start: &SeriesStart) -> Result<String, Unreadable> {
    let parts: Vec<String> = value
        .split(';')
        .filter(|part| !part.is_empty())
        .map(|part| {
            let Some(until) = part
                .strip_prefix("UNTIL=")
                .or_else(|| part.strip_prefix("until="))
            else {
                return Ok(part.to_string());
            };
            let time = parse_time_value(until, None, false)
                .ok_or_else(|| Unreadable::at("RRULE.UNTIL"))?;
            let until = match (start, time) {
                (SeriesStart::AllDay(_), IcalTime::Date(date)) => {
                    date.format(DATE_FORMAT).to_string()
                }
                (SeriesStart::AllDay(_), IcalTime::Utc(instant)) => {
                    instant.date_naive().format(DATE_FORMAT).to_string()
                }
                (SeriesStart::AllDay(_), IcalTime::Local(local, _)) => {
                    local.date().format(DATE_FORMAT).to_string()
                }
                (_, IcalTime::Utc(instant)) => instant.format(UTC_FORMAT).to_string(),
                // A local UNTIL is read in the start's zone; a DATE UNTIL
                // includes that whole day.
                (SeriesStart::Zoned(_, zone), IcalTime::Local(local, _)) => {
                    localize(local, *zone).format(UTC_FORMAT).to_string()
                }
                (SeriesStart::Zoned(_, zone), IcalTime::Date(date)) => date
                    .and_hms_opt(23, 59, 59)
                    .map(|end| localize(end, *zone).format(UTC_FORMAT).to_string())
                    .ok_or_else(|| Unreadable::at("RRULE.UNTIL"))?,
                (SeriesStart::Utc(_), IcalTime::Local(local, _)) => {
                    local.and_utc().format(UTC_FORMAT).to_string()
                }
                (SeriesStart::Utc(_), IcalTime::Date(date)) => date
                    .and_hms_opt(23, 59, 59)
                    .map(|end| end.and_utc().format(UTC_FORMAT).to_string())
                    .ok_or_else(|| Unreadable::at("RRULE.UNTIL"))?,
            };
            Ok(format!("UNTIL={until}"))
        })
        .collect::<Result<_, Unreadable>>()?;
    Ok(parts.join(";"))
}

/// Expand a series within `range`. Overrides replace the instance with their
/// `recurrence_id`; a cancelled override cancels it; an override the rule
/// does not produce is still an instance (RFC 5545 allows it).
pub fn expand(
    event_id: Uuid,
    master: &MasterTimes,
    lines: &[String],
    overrides: &[CalendarEventOverride],
    range: &OccurrenceRange,
) -> Result<Expanded, Unreadable> {
    let mut occurrences = BTreeMap::new();
    let mut truncated = false;

    if lines.is_empty() {
        let time = instance_time(master, first_instant(&master.start));
        if time.overlaps(range) {
            let key = time.occurrence_key();
            occurrences.insert(
                key.clone(),
                CalendarOccurrence {
                    event_id,
                    occurrence_key: key,
                    recurrence_id: None,
                    time,
                    is_cancelled: false,
                },
            );
        }
    } else {
        let set: RRuleSet = format!("{}\n{}", master.start.dtstart_line(), lines.join("\n"))
            .parse()
            .map_err(|_| Unreadable::at("RRULE"))?;
        // Widen the window by the instance length and a day of zone offset;
        // the overlap check below keeps what really overlaps.
        let margin = master.duration.abs() + Duration::days(1);
        let set = set
            .after((range.starts_at - margin).with_timezone(&rrule::Tz::UTC))
            .before((range.ends_at + margin).with_timezone(&rrule::Tz::UTC));
        let result = set.all(MAX_INSTANCES);
        truncated = result.limited;
        for date in result.dates {
            let instant = date.with_timezone(&Utc);
            let original = master.start.start_of(instant);
            let key = original.occurrence_key();
            let time = instance_time(master, instant);
            if !time.overlaps(range) {
                continue;
            }
            occurrences.insert(
                key.clone(),
                CalendarOccurrence {
                    event_id,
                    occurrence_key: key.clone(),
                    recurrence_id: Some(key),
                    time,
                    is_cancelled: false,
                },
            );
        }
    }

    for change in overrides {
        let cancelled = change.status == Some(EventStatus::Cancelled);
        let in_range = change.time.overlaps(range);
        match occurrences.get_mut(&change.recurrence_id) {
            Some(occurrence) => {
                occurrence.time = change.time.clone();
                occurrence.is_cancelled = cancelled;
                if !in_range {
                    occurrences.remove(&change.recurrence_id);
                }
            }
            None if in_range => {
                occurrences.insert(
                    change.recurrence_id.clone(),
                    CalendarOccurrence {
                        event_id,
                        occurrence_key: change.recurrence_id.clone(),
                        recurrence_id: Some(change.recurrence_id.clone()),
                        time: change.time.clone(),
                        is_cancelled: cancelled,
                    },
                );
            }
            None => {}
        }
    }

    Ok(Expanded {
        occurrences: occurrences.into_values().collect(),
        truncated,
    })
}

/// The series' first instant (midnight UTC for an all-day series).
pub fn first_instant(start: &SeriesStart) -> DateTime<Utc> {
    match start {
        SeriesStart::AllDay(date) => date.and_hms_opt(0, 0, 0).unwrap_or_default().and_utc(),
        SeriesStart::Zoned(local, zone) => localize(*local, *zone),
        SeriesStart::Utc(instant) => *instant,
    }
}

/// The span of the instance starting at `instant`.
pub fn instance_time(master: &MasterTimes, instant: DateTime<Utc>) -> EventTime {
    match master.start {
        SeriesStart::AllDay(_) => {
            let start_date = instant.date_naive();
            let days = master.duration.num_days().max(1);
            EventTime::AllDay {
                start_date,
                end_date: start_date + Duration::days(days),
            }
        }
        SeriesStart::Zoned(..) | SeriesStart::Utc(_) => EventTime::Timed {
            starts_at: instant,
            ends_at: instant + master.duration,
            time_zone: master.time_zone.clone(),
        },
    }
}
