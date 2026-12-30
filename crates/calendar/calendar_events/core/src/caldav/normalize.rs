//! A calendar object resource read as Macro's normalized event (plan §8.2).
//!
//! A resource Macro cannot represent is [`Unreadable`]: the sync skips it and
//! retires any stored copy rather than failing the calendar or showing wrong
//! times.

use chrono::{DateTime, Duration, Utc};
use chrono_tz::Tz;
use serde_json::json;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::expand::{self, MasterTimes, SeriesStart};
use super::ical::{self, Component, Property};
use super::values::{IcalTime, ZoneResolver, localize, parse_duration, parse_time, year_of};
use crate::capabilities::{GuestPolicy, ViewerCapabilities};
use crate::models::{
    AttendeeResponseStatus, CalendarAttendee, CalendarEvent, CalendarEventOverride,
    CalendarEventSource, CalendarEventUpsert, ConferenceProvider, EventReminderOverride,
    EventReminders, EventStart, EventStatus, EventTransparency, EventType, EventVisibility,
    ProviderCalendarTarget, ProviderEventSource, REMINDER_METHOD_EMAIL, REMINDER_METHOD_POPUP,
    REMINDER_MINUTES_MAX,
};
use crate::sync_progress::SkippedOccurrence;

#[cfg(test)]
mod test;

/// Largest resource kept whole in `raw_payload`; larger ones keep a digest.
const RAW_ICAL_MAX_BYTES: usize = 256 * 1024;
/// Most attendees kept per event or override.
const MAX_ATTENDEES: usize = 500;
/// Marker Macro writes on an imported snapshot of a shared meeting.
pub const SNAPSHOT_PROPERTY: &str = "X-MACRO-SNAPSHOT";

/// The field Macro could not read; the resource is skipped and retired.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
#[error("unreadable CalDAV resource at {field}")]
pub struct Unreadable {
    /// The rejected property path, such as `DTSTART.TZID` (never a value).
    pub field: String,
}

impl Unreadable {
    /// Reject at `field`.
    pub fn at(field: &str) -> Self {
        Self {
            field: field.to_string(),
        }
    }
}

/// Facts about the account and calendar a resource is read for.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizeContext {
    /// The account's own addresses (lower-case, no `mailto:`).
    pub addresses: Vec<String>,
    /// The inbox's address.
    pub link_email: String,
    /// The calendar's zone, for floating times and observance matching.
    pub calendar_time_zone: Option<Tz>,
}

impl NormalizeContext {
    /// Whether `address` is the account's.
    pub fn is_self(&self, address: &str) -> bool {
        self.link_email.eq_ignore_ascii_case(address)
            || self
                .addresses
                .iter()
                .any(|own| own.eq_ignore_ascii_case(address))
    }
}

/// A resource read as an event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NormalizedResource {
    /// What the calendar stores.
    pub upsert: CalendarEventUpsert,
    /// Instances left out of the series.
    pub skipped: Vec<SkippedOccurrence>,
    /// Whether the series had more instances in the window than are kept.
    pub truncated: bool,
}

/// What a resource is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Normalized {
    /// An event.
    Event(Box<NormalizedResource>),
    /// A task or journal entry, kept as a member without a projection.
    NotAnEvent,
}

/// Parse and normalize one resource.
pub fn normalize_bytes(
    bytes: &[u8],
    href: &str,
    etag: Option<&str>,
    ctx: &NormalizeContext,
    target: &ProviderCalendarTarget,
) -> Result<Normalized, Unreadable> {
    let root = ical::parse(bytes).map_err(|error| {
        Unreadable::at(match error {
            ical::IcalError::TooLarge => "resource.size",
            ical::IcalError::NotUtf8 => "resource.utf8",
            ical::IcalError::TooManyComponents => "resource.components",
            ical::IcalError::NotCalendar | ical::IcalError::Malformed => "resource",
        })
    })?;
    normalize(&root, bytes, href, etag, ctx, target)
}

/// Normalize a parsed resource. `bytes` is the resource as read, kept in
/// `raw_payload`.
pub fn normalize(
    root: &Component,
    bytes: &[u8],
    href: &str,
    etag: Option<&str>,
    ctx: &NormalizeContext,
    target: &ProviderCalendarTarget,
) -> Result<Normalized, Unreadable> {
    let events: Vec<&Component> = root.children("VEVENT").collect();
    if events.is_empty() {
        let is_other =
            root.children("VTODO").next().is_some() || root.children("VJOURNAL").next().is_some();
        return if is_other {
            Ok(Normalized::NotAnEvent)
        } else {
            Err(Unreadable::at("VEVENT"))
        };
    }

    let mut uids: Vec<&str> = events
        .iter()
        .map(|event| event.value("UID").map(str::trim))
        .collect::<Option<_>>()
        .ok_or_else(|| Unreadable::at("UID"))?;
    uids.sort_unstable();
    uids.dedup();
    let uid = match uids.as_slice() {
        [uid] if !uid.is_empty() => uid.to_string(),
        [_] => return Err(Unreadable::at("UID")),
        _ => return Err(Unreadable::at("UID.multiple")),
    };

    let resolver = ZoneResolver::new(root, ctx.calendar_time_zone);
    let masters: Vec<&Component> = events
        .iter()
        .copied()
        .filter(|event| event.property("RECURRENCE-ID").is_none())
        .collect();
    let exceptions: Vec<&Component> = events
        .iter()
        .copied()
        .filter(|event| event.property("RECURRENCE-ID").is_some())
        .collect();

    // An invitation to single instances holds only overrides: synthesize the
    // master from the earliest, recurring on every override's RECURRENCE-ID.
    let synthesized;
    let (master, synthetic) = match masters.as_slice() {
        [master] => (*master, false),
        [] => {
            synthesized = synthesize_master(&exceptions)?;
            (&synthesized, true)
        }
        _ => return Err(Unreadable::at("VEVENT.multiple")),
    };

    let times = series_times(master, &resolver, ctx)?;
    let lines = expand::recurrence_lines(master, &times.start, &resolver)?;
    let event_id = Uuid::now_v7();

    let mut overrides = Vec::new();
    let mut skipped = Vec::new();
    for exception in &exceptions {
        let recurrence = exception
            .property("RECURRENCE-ID")
            .ok_or_else(|| Unreadable::at("RECURRENCE-ID"))?;
        let original = recurrence_start(recurrence, &times, &resolver)?;
        if recurrence
            .param("RANGE")
            .is_some_and(|range| range.eq_ignore_ascii_case("THISANDFUTURE"))
        {
            skipped.push(SkippedOccurrence {
                provider_id: original.occurrence_key(),
                field: "RECURRENCE-ID.RANGE".into(),
            });
        }
        let override_times = series_times(exception, &resolver, ctx)?;
        overrides.push(CalendarEventOverride {
            reminders: Some(reminders(exception)),
            automatic_decline: None,
            sequence: exception
                .value("SEQUENCE")
                .and_then(|s| s.trim().parse().ok()),
            source_updated_at: updated_at(exception),
            recurrence_id: original.occurrence_key(),
            original_time: original,
            time: expand::instance_time(
                &override_times,
                expand::first_instant(&override_times.start),
            ),
            title: exception.text("SUMMARY"),
            description: description(exception),
            location: exception.text("LOCATION"),
            status: Some(status(exception)),
            visibility: Some(visibility(exception)),
            transparency: Some(transparency(exception)),
            attendees: Some(attendees(exception, ctx)),
            // CalDAV has no per-event color of its own.
            color_id: None,
        });
    }

    let expanded = expand::expand(event_id, &times, &lines, &overrides, &target.range)?;
    let organizer = organizer(master);
    let (conference_url, conference_provider) = conference(master);
    let attendees = attendees(master, ctx);
    let is_snapshot = master
        .value(SNAPSHOT_PROPERTY)
        .is_some_and(|value| value.trim() == "1")
        && attendees.len() <= 1;
    let updated = updated_at(master).unwrap_or(DateTime::<Utc>::UNIX_EPOCH);
    let created = master
        .property("CREATED")
        .and_then(parse_time)
        .and_then(|time| match time {
            IcalTime::Utc(instant) => Some(instant),
            _ => None,
        })
        .unwrap_or(updated);
    let first = expand::instance_time(&times, expand::first_instant(&times.start));

    let event = CalendarEvent {
        id: event_id,
        owner_id: target.owner_id.clone(),
        ical_uid: uid,
        calendar_id: Some(target.calendar_id),
        sources: Vec::new(),
        title: master.text("SUMMARY").unwrap_or_default(),
        description: description(master),
        location: master.text("LOCATION"),
        status: status(master),
        visibility: visibility(master),
        transparency: transparency(master),
        // Out-of-office is unsupported on CalDAV (plan §18): an Exchange
        // OOF busy status stays a regular, opaque event.
        event_type: EventType::Default,
        time: first,
        recurrence_lines: lines,
        creator_email: organizer.as_ref().map(|(email, _)| email.clone()),
        creator_name: None,
        organizer_name: organizer.as_ref().and_then(|(_, name)| name.clone()),
        organizer_email: organizer.map(|(email, _)| email),
        conference_url,
        conference_provider,
        sequence: master
            .value("SEQUENCE")
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0),
        is_read_only: target.is_read_only,
        attendees,
        reminders: reminders(master),
        guest_policy: GuestPolicy::default(),
        is_snapshot,
        viewer_can: ViewerCapabilities::NONE,
        color_id: None,
        created_at: created,
        updated_at: updated,
    };

    let mut raw = json!({ "href": href, "etag": etag });
    if bytes.len() <= RAW_ICAL_MAX_BYTES {
        raw["ical"] = json!(String::from_utf8_lossy(bytes));
    } else {
        raw["ical_sha256"] = json!(hex_digest(bytes));
    }
    if synthetic {
        raw["synthetic_master"] = json!(true);
    }
    if master_is_floating(master) {
        raw["floating"] = json!(true);
    }

    Ok(Normalized::Event(Box::new(NormalizedResource {
        upsert: CalendarEventUpsert {
            event,
            source: CalendarEventSource::CalDav(ProviderEventSource {
                automatic_decline: None,
                binding: target.binding,
                email_link_id: target.email_link_id,
                account_id: target.account_id,
                calendar_id: target.calendar_id,
                observed_access_role: target.observed_access_role.clone(),
                provider_event_id: href.to_string(),
                provider_recurring_event_id: None,
                provider_etag: etag.map(str::to_string),
                raw_payload: raw,
            }),
            overrides,
            occurrences: expanded.occurrences,
        },
        skipped,
        truncated: expanded.truncated,
    })))
}

/// The SHA-256 of a resource, as lowercase hex.
pub fn hex_digest(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn synthesize_master(exceptions: &[&Component]) -> Result<Component, Unreadable> {
    let earliest = exceptions
        .iter()
        .min_by_key(|event| event.value("RECURRENCE-ID").unwrap_or_default().to_string())
        .ok_or_else(|| Unreadable::at("VEVENT"))?;
    let mut master = (*earliest).clone();
    master.remove("RECURRENCE-ID");
    for exception in exceptions {
        if let Some(recurrence) = exception.property("RECURRENCE-ID") {
            let mut params = recurrence.params.clone();
            params.retain(|(name, _)| name != "RANGE");
            master
                .properties
                .push(Property::new("RDATE", params, recurrence.value.clone()));
        }
    }
    Ok(master)
}

/// The start, length and zone of an event component.
pub fn series_times(
    event: &Component,
    resolver: &ZoneResolver<'_>,
    ctx: &NormalizeContext,
) -> Result<MasterTimes, Unreadable> {
    let dtstart = event
        .property("DTSTART")
        .and_then(parse_time)
        .ok_or_else(|| Unreadable::at("DTSTART"))?;
    let floating_zone = ctx.calendar_time_zone.unwrap_or(Tz::UTC);
    let (start, time_zone) = match &dtstart {
        IcalTime::Date(date) => (SeriesStart::AllDay(*date), None),
        IcalTime::Utc(instant) => (SeriesStart::Utc(*instant), None),
        IcalTime::Local(local, Some(tzid)) => {
            let zone = resolver
                .resolve(tzid, year_of(&dtstart))
                .ok_or_else(|| Unreadable::at("DTSTART.TZID"))?;
            (
                SeriesStart::Zoned(*local, zone),
                Some(zone.name().to_string()),
            )
        }
        IcalTime::Local(local, None) => (
            SeriesStart::Zoned(*local, floating_zone),
            Some(floating_zone.name().to_string()),
        ),
    };
    let start_instant = expand::first_instant(&start);

    let duration = if let Some(end) = event.property("DTEND") {
        let end = parse_time(end).ok_or_else(|| Unreadable::at("DTEND"))?;
        match (&start, end) {
            (SeriesStart::AllDay(first), IcalTime::Date(last)) => {
                Duration::days((last - *first).num_days())
            }
            (SeriesStart::AllDay(_), _) => return Err(Unreadable::at("DTEND")),
            (_, end) => {
                let end_instant = match &end {
                    IcalTime::Utc(instant) => *instant,
                    IcalTime::Local(local, Some(tzid)) => localize(
                        *local,
                        resolver
                            .resolve(tzid, year_of(&end))
                            .ok_or_else(|| Unreadable::at("DTEND.TZID"))?,
                    ),
                    IcalTime::Local(local, None) => localize(*local, floating_zone),
                    IcalTime::Date(_) => return Err(Unreadable::at("DTEND")),
                };
                end_instant - start_instant
            }
        }
    } else if let Some(duration) = event.value("DURATION") {
        parse_duration(duration).ok_or_else(|| Unreadable::at("DURATION"))?
    } else if matches!(start, SeriesStart::AllDay(_)) {
        Duration::days(1)
    } else {
        // A timed event without an end is a point in time (RFC 5545).
        Duration::zero()
    };
    let all_day = matches!(start, SeriesStart::AllDay(_));
    if duration < Duration::zero() || (all_day && duration < Duration::days(1)) {
        return Err(Unreadable::at("DTEND"));
    }
    Ok(MasterTimes {
        start,
        duration,
        time_zone,
    })
}

/// The original start a `RECURRENCE-ID` names, in the series' form.
fn recurrence_start(
    recurrence: &Property,
    times: &MasterTimes,
    resolver: &ZoneResolver<'_>,
) -> Result<EventStart, Unreadable> {
    let time = parse_time(recurrence).ok_or_else(|| Unreadable::at("RECURRENCE-ID"))?;
    Ok(match (&times.start, &time) {
        (SeriesStart::AllDay(_), IcalTime::Date(date)) => EventStart::AllDay(*date),
        (SeriesStart::AllDay(_), IcalTime::Utc(instant)) => {
            EventStart::AllDay(instant.date_naive())
        }
        (SeriesStart::AllDay(_), IcalTime::Local(local, _)) => EventStart::AllDay(local.date()),
        (_, IcalTime::Utc(instant)) => EventStart::Timed(*instant),
        (_, IcalTime::Local(local, Some(tzid))) => EventStart::Timed(localize(
            *local,
            resolver
                .resolve(tzid, year_of(&time))
                .ok_or_else(|| Unreadable::at("RECURRENCE-ID.TZID"))?,
        )),
        (SeriesStart::Zoned(_, zone), IcalTime::Local(local, None)) => {
            EventStart::Timed(localize(*local, *zone))
        }
        (SeriesStart::Utc(_), IcalTime::Local(local, None)) => EventStart::Timed(local.and_utc()),
        (SeriesStart::Zoned(start, zone), IcalTime::Date(date)) => {
            EventStart::Timed(localize(date.and_time(start.time()), *zone))
        }
        (SeriesStart::Utc(start), IcalTime::Date(date)) => {
            EventStart::Timed(date.and_time(start.time()).and_utc())
        }
    })
}

fn master_is_floating(event: &Component) -> bool {
    event
        .property("DTSTART")
        .and_then(parse_time)
        .is_some_and(|time| matches!(time, IcalTime::Local(_, None)))
}

fn updated_at(event: &Component) -> Option<DateTime<Utc>> {
    ["LAST-MODIFIED", "DTSTAMP", "CREATED"]
        .iter()
        .filter_map(|name| event.property(name).and_then(parse_time))
        .find_map(|time| match time {
            IcalTime::Utc(instant) => Some(instant),
            IcalTime::Local(local, _) => Some(local.and_utc()),
            IcalTime::Date(_) => None,
        })
}

fn description(event: &Component) -> Option<String> {
    // The renderer sanitizes HTML, so the richer alternative wins.
    event
        .properties_named("X-ALT-DESC")
        .find(|property| {
            property
                .param("FMTTYPE")
                .is_some_and(|kind| kind.eq_ignore_ascii_case("text/html"))
        })
        .map(Property::text)
        .or_else(|| event.text("DESCRIPTION"))
}

fn status(event: &Component) -> EventStatus {
    match event
        .value("STATUS")
        .map(|s| s.trim().to_ascii_uppercase())
        .as_deref()
    {
        Some("TENTATIVE") => EventStatus::Tentative,
        Some("CANCELLED") => EventStatus::Cancelled,
        _ => EventStatus::Confirmed,
    }
}

fn visibility(event: &Component) -> EventVisibility {
    match event
        .value("CLASS")
        .map(|s| s.trim().to_ascii_uppercase())
        .as_deref()
    {
        Some("PUBLIC") => EventVisibility::Public,
        Some("PRIVATE") => EventVisibility::Private,
        Some("CONFIDENTIAL") => EventVisibility::Confidential,
        _ => EventVisibility::Default,
    }
}

fn transparency(event: &Component) -> EventTransparency {
    match event
        .value("TRANSP")
        .map(|s| s.trim().to_ascii_uppercase())
        .as_deref()
    {
        Some("TRANSPARENT") => EventTransparency::Transparent,
        _ => EventTransparency::Opaque,
    }
}

/// An address without `mailto:`, lower-cased.
pub fn address(value: &str) -> Option<String> {
    let value = value.trim();
    let address = value
        .get(..7)
        .filter(|scheme| scheme.eq_ignore_ascii_case("mailto:"))
        .map_or(value, |_| &value[7..]);
    let address = address.trim().to_ascii_lowercase();
    address.contains('@').then_some(address)
}

fn organizer(event: &Component) -> Option<(String, Option<String>)> {
    let property = event.property("ORGANIZER")?;
    Some((
        address(&property.value)?,
        property.param("CN").map(str::to_string),
    ))
}

/// `PARTSTAT` as Macro's response; `DELEGATED` and unknown values count as
/// unanswered.
pub fn response_status(partstat: Option<&str>) -> AttendeeResponseStatus {
    match partstat.map(str::to_ascii_uppercase).as_deref() {
        Some("ACCEPTED") => AttendeeResponseStatus::Accepted,
        Some("DECLINED") => AttendeeResponseStatus::Declined,
        Some("TENTATIVE") => AttendeeResponseStatus::Tentative,
        _ => AttendeeResponseStatus::NeedsAction,
    }
}

fn attendees(event: &Component, ctx: &NormalizeContext) -> Vec<CalendarAttendee> {
    let organizer = organizer(event).map(|(email, _)| email);
    let mut attendees: Vec<CalendarAttendee> = Vec::new();
    for property in event.properties_named("ATTENDEE") {
        let Some(email) = address(&property.value) else {
            continue;
        };
        if attendees.iter().any(|known| known.email == email) {
            continue;
        }
        if attendees.len() == MAX_ATTENDEES {
            tracing::warn!(
                kept = MAX_ATTENDEES,
                "dropping CalDAV attendees beyond the limit"
            );
            break;
        }
        let role = property.param("ROLE").map(str::to_ascii_uppercase);
        attendees.push(CalendarAttendee {
            is_organizer: organizer.as_deref() == Some(email.as_str()),
            is_self: ctx.is_self(&email),
            display_name: property.param("CN").map(str::to_string),
            response_status: response_status(property.param("PARTSTAT")),
            is_optional: matches!(role.as_deref(), Some("OPT-PARTICIPANT" | "NON-PARTICIPANT")),
            comment: None,
            email,
        });
    }
    attendees
}

/// Popup and email reminders from `VALARM`s with a relative trigger before
/// the start, capped at four weeks. Absolute and after-start triggers are
/// ignored.
fn reminders(event: &Component) -> EventReminders {
    let mut overrides: Vec<EventReminderOverride> = Vec::new();
    for alarm in event.children("VALARM") {
        let Some(trigger) = alarm.property("TRIGGER") else {
            continue;
        };
        let relative_to_end = trigger
            .param("RELATED")
            .is_some_and(|related| related.eq_ignore_ascii_case("END"));
        let is_absolute = trigger
            .param("VALUE")
            .is_some_and(|value| value.eq_ignore_ascii_case("DATE-TIME"));
        if relative_to_end || is_absolute {
            continue;
        }
        let Some(offset) = parse_duration(&trigger.value) else {
            continue;
        };
        if offset > Duration::zero() {
            continue;
        }
        let Ok(minutes) = u32::try_from((-offset).num_minutes()) else {
            continue;
        };
        if minutes > REMINDER_MINUTES_MAX {
            continue;
        }
        let method = match alarm
            .value("ACTION")
            .map(|a| a.trim().to_ascii_uppercase())
            .as_deref()
        {
            Some("EMAIL") => REMINDER_METHOD_EMAIL,
            Some("DISPLAY" | "AUDIO") => REMINDER_METHOD_POPUP,
            _ => continue,
        };
        let reminder = EventReminderOverride {
            method: method.to_string(),
            minutes,
        };
        if !overrides.contains(&reminder) {
            overrides.push(reminder);
        }
    }
    EventReminders {
        use_default: false,
        overrides,
    }
}

/// The join link and its provider, from RFC 7986 `CONFERENCE`, vendor
/// properties, `URL`, or a link in `LOCATION`. Only https links count.
fn conference(event: &Component) -> (Option<String>, Option<ConferenceProvider>) {
    let candidates = event
        .properties_named("CONFERENCE")
        .chain(event.properties_named("X-GOOGLE-CONFERENCE"))
        .chain(event.properties_named("X-MICROSOFT-SKYPETEAMSMEETINGURL"))
        .map(|property| property.value.trim().to_string())
        .chain(
            event
                .properties_named("URL")
                .map(|p| p.value.trim().to_string()),
        )
        .chain(event.text("LOCATION").into_iter().flat_map(|location| {
            location
                .split_whitespace()
                .map(str::to_string)
                .collect::<Vec<_>>()
        }));
    for candidate in candidates {
        let Some(url) = https_url(&candidate) else {
            continue;
        };
        let host = url
            .trim_start_matches("https://")
            .split(['/', '?', '#'])
            .next()
            .unwrap_or_default()
            .to_ascii_lowercase();
        let provider = if host == "meet.google.com" {
            ConferenceProvider::GoogleMeet
        } else if host == "teams.microsoft.com" || host.ends_with(".teams.microsoft.com") {
            ConferenceProvider::MicrosoftTeams
        } else {
            ConferenceProvider::Other
        };
        return (Some(url), Some(provider));
    }
    (None, None)
}

fn https_url(text: &str) -> Option<String> {
    let text = text.trim().trim_matches(['<', '>', '"', ',', ';']);
    let scheme = text.get(..8)?;
    if !scheme.eq_ignore_ascii_case("https://") || text.len() <= 8 {
        return None;
    }
    if text.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return None;
    }
    Some(text.to_string())
}
