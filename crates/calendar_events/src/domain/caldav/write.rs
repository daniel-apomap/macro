//! Macro's changes as edits of a provider's resource tree (plan §8.5).
//!
//! Every write edits the tree read from the provider, so lines Macro does
//! not touch go back unchanged. Creation builds a new tree.

use chrono::{DateTime, Duration, NaiveDate, Utc};
use chrono_tz::Tz;

use super::SchedulingMode;
use super::expand::{self, MasterTimes, SeriesStart};
use super::ical::{Component, Property, escape_text};
use super::normalize::{NormalizeContext, Unreadable, address, series_times};
use super::values::{
    DATE_FORMAT, IcalTime, LOCAL_FORMAT, UTC_FORMAT, ZoneResolver, format_duration, localize,
    parse_time, parse_time_value, year_of,
};
use super::vtimezone::{HORIZON_YEARS, vtimezone};
use crate::domain::models::{
    AttendeeResponseStatus, CalendarAttendeeInput, CalendarEventDraft, CalendarEventPatch,
    ConferenceChange, EventReminders, EventStart, EventTime, EventTransparency, EventVisibility,
};

#[cfg(test)]
mod test;

/// Product identifier Macro writes on new resources.
pub const PRODID: &str = "-//Macro//Calendar//EN";
/// Properties naming a conference that `ConferenceChange::Removed` strips.
const CONFERENCE_PROPERTIES: &[&str] = &[
    "CONFERENCE",
    "X-GOOGLE-CONFERENCE",
    "X-MICROSOFT-SKYPETEAMSMEETINGURL",
    "X-MICROSOFT-ONLINEMEETINGCONFLINK",
    "X-MICROSOFT-ONLINEMEETINGEXTERNALLINK",
];
/// Recurrence properties only a master carries.
const RECURRENCE_PROPERTIES: &[&str] = &["RRULE", "RDATE", "EXDATE", "EXRULE"];

/// Why Macro will not make a change.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum WriteRefusal {
    /// The change has no CalDAV representation; the message is for the user.
    #[error("{0}")]
    ProviderRejected(&'static str),
    /// The stored resource cannot be read.
    #[error(transparent)]
    Unreadable(#[from] Unreadable),
    /// The account is not an attendee.
    #[error("not an attendee")]
    NotAttendee,
}

/// Which part of a series an edit addresses.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PatchScope {
    /// The master.
    Series,
    /// One instance, by its original start's occurrence key.
    Instance {
        /// [`EventStart::occurrence_key`] of the original start.
        original_start: String,
    },
}

/// What a patch changed that scheduling cares about.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct PatchEffect {
    /// Time, recurrence, location, attendees or status changed (RFC 5546
    /// §2.1.4): `SEQUENCE` rose and guests' answers were reset.
    pub significant: bool,
    /// Addresses added to the guest list.
    pub attendees_added: Vec<String>,
    /// Addresses removed from the guest list.
    pub attendees_removed: Vec<String>,
}

/// What a truncation left.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TruncateEffect {
    /// Earlier instances remain.
    Truncated,
    /// No instance remains: delete the resource.
    NothingLeft,
}

/// The organizer a new resource names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Organizer {
    /// The inbox's address.
    pub email: String,
    /// Display name.
    pub name: Option<String>,
}

/// Facts every write needs.
#[derive(Debug, Clone)]
pub struct WriteContext {
    /// Who sends invitations; client mode marks guests `SCHEDULE-AGENT=CLIENT`.
    pub mode: SchedulingMode,
    /// The account's addresses and calendar zone.
    pub normalize: NormalizeContext,
    /// The time the change is made.
    pub now: DateTime<Utc>,
}

/// A new resource from a draft.
pub fn new_resource(
    draft: &CalendarEventDraft,
    uid: &str,
    organizer: &Organizer,
    ctx: &WriteContext,
) -> Result<Component, WriteRefusal> {
    if draft.out_of_office.is_some() {
        return Err(WriteRefusal::ProviderRejected(
            "Out-of-office events are not supported for this calendar",
        ));
    }
    if draft.guest_policy.is_some() {
        return Err(WriteRefusal::ProviderRejected(
            "This calendar has no guest permissions to set",
        ));
    }
    refuse_provider_conference(draft.conference)?;

    let mut root = Component::new("VCALENDAR");
    root.properties
        .push(Property::new("VERSION", Vec::new(), "2.0"));
    root.properties
        .push(Property::new("PRODID", Vec::new(), PRODID));
    root.properties
        .push(Property::new("CALSCALE", Vec::new(), "GREGORIAN"));

    let mut event = Component::new("VEVENT");
    event.properties.push(Property::new("UID", Vec::new(), uid));
    stamp(&mut event, ctx.now);
    event
        .properties
        .push(Property::new("CREATED", Vec::new(), utc(ctx.now)));
    event
        .properties
        .push(Property::new("SEQUENCE", Vec::new(), "0"));
    event.set_text("SUMMARY", &draft.title);
    if let Some(description) = draft.description.as_deref().filter(|d| !d.is_empty()) {
        event.set_text("DESCRIPTION", description);
    }
    if let Some(location) = draft.location.as_deref().filter(|l| !l.is_empty()) {
        event.set_text("LOCATION", location);
    }
    let zone = set_time(&mut event, &draft.time);
    if !draft.recurrence_lines.is_empty() {
        set_recurrence(&mut event, &draft.recurrence_lines)?;
    }
    if let Some(visibility) = draft.visibility {
        set_visibility(&mut event, visibility);
    }
    if let Some(transparency) = draft.transparency {
        set_transparency(&mut event, transparency);
    }
    if !draft.attendees.is_empty() {
        event.properties.push(organizer_property(organizer));
        for guest in &draft.attendees {
            let is_organizer = guest.email.eq_ignore_ascii_case(&organizer.email);
            event.properties.push(attendee_property(
                guest,
                is_organizer,
                ctx.mode,
                AttendeeResponseStatus::NeedsAction,
            ));
        }
    }
    if let Some(reminders) = &draft.reminders {
        set_alarms(&mut event, reminders, &draft.title, &organizer.email);
    }
    if let Some(zone) = zone {
        root.components.push(vtimezone(
            zone,
            event_start(&draft.time) - Duration::days(1),
            event_start(&draft.time) + Duration::days(365 * HORIZON_YEARS),
        ));
    }
    root.components.push(event);
    validate(&root, ctx)?;
    Ok(root)
}

/// A capability-free snapshot of a shared meeting for the account's own
/// calendar (plan §9.5): the meeting's UID and organizer, the account as its
/// only guest, and the snapshot marker.
pub fn snapshot_resource(
    snapshot: &crate::domain::ics::EventSnapshot,
    ctx: &WriteContext,
) -> Result<Component, WriteRefusal> {
    let mut root = Component::new("VCALENDAR");
    root.properties
        .push(Property::new("VERSION", Vec::new(), "2.0"));
    root.properties
        .push(Property::new("PRODID", Vec::new(), PRODID));
    let mut event = Component::new("VEVENT");
    event
        .properties
        .push(Property::new("UID", Vec::new(), snapshot.ical_uid.clone()));
    stamp(&mut event, ctx.now);
    event.properties.push(Property::new(
        "SEQUENCE",
        Vec::new(),
        snapshot.sequence.to_string(),
    ));
    event.set_text("SUMMARY", &snapshot.title);
    if let Some(description) = snapshot.description.as_deref().filter(|d| !d.is_empty()) {
        event.set_text("DESCRIPTION", description);
    }
    if let Some(location) = snapshot.location.as_deref().filter(|l| !l.is_empty()) {
        event.set_text("LOCATION", location);
    }
    let zone = set_time(&mut event, &snapshot.time);
    if !snapshot.recurrence_lines.is_empty() {
        set_recurrence(&mut event, &snapshot.recurrence_lines)?;
    }
    if let Some(email) = &snapshot.organizer_email {
        event.properties.push(organizer_property(&Organizer {
            email: email.clone(),
            name: snapshot.organizer_name.clone(),
        }));
    }
    let me = CalendarAttendeeInput {
        email: ctx.normalize.link_email.clone(),
        is_optional: false,
        response_status: Some(AttendeeResponseStatus::Accepted),
    };
    let mut own = attendee_property(
        &me,
        false,
        SchedulingMode::Server,
        AttendeeResponseStatus::Accepted,
    );
    // The account's copy never schedules anyone.
    own.remove_param("RSVP");
    own.set_param("SCHEDULE-AGENT", "NONE");
    event.properties.push(own);
    event.properties.push(Property::new(
        super::normalize::SNAPSHOT_PROPERTY,
        Vec::new(),
        "1",
    ));
    if let Some(zone) = zone {
        root.components.push(vtimezone(
            zone,
            event_start(&snapshot.time) - Duration::days(1),
            event_start(&snapshot.time) + Duration::days(365 * HORIZON_YEARS),
        ));
    }
    root.components.push(event);
    validate(&root, ctx)?;
    Ok(root)
}

/// Apply a patch to the series or one instance.
pub fn apply_patch(
    root: &mut Component,
    scope: &PatchScope,
    patch: &CalendarEventPatch,
    ctx: &WriteContext,
) -> Result<PatchEffect, WriteRefusal> {
    if patch.out_of_office.is_some() {
        return Err(WriteRefusal::ProviderRejected(
            "Out-of-office events are not supported for this calendar",
        ));
    }
    if patch.guest_policy.is_some() {
        return Err(WriteRefusal::ProviderRejected(
            "This calendar has no guest permissions to set",
        ));
    }
    refuse_provider_conference(patch.conference)?;
    if patch.recurrence_lines.is_some() && matches!(scope, PatchScope::Instance { .. }) {
        return Err(WriteRefusal::ProviderRejected(
            "Change the recurrence on the whole series",
        ));
    }
    if is_synthetic(root) && matches!(scope, PatchScope::Series) {
        return Err(WriteRefusal::ProviderRejected(
            "Only single occurrences of this invitation can be changed",
        ));
    }
    if matches!(scope, PatchScope::Series)
        && patch.time.is_some()
        && has_exceptions(root)
        && start_moves(root, patch, ctx)?
    {
        return Err(WriteRefusal::ProviderRejected(
            "Edit occurrences separately",
        ));
    }

    let index = component_index(root, scope, ctx)?;
    let mut effect = PatchEffect::default();
    let mut new_zone = None;
    {
        let event = &mut root.components[index];
        if let Some(title) = &patch.title {
            event.set_text("SUMMARY", title);
        }
        if let Some(description) = &patch.description {
            event.remove("X-ALT-DESC");
            set_optional_text(event, "DESCRIPTION", description);
        }
        if let Some(location) = &patch.location {
            if event.text("LOCATION").as_deref() != Some(location.as_str()) {
                effect.significant = true;
            }
            set_optional_text(event, "LOCATION", location);
        }
        if let Some(time) = &patch.time {
            effect.significant = true;
            new_zone = set_time(event, time);
        }
        if let Some(lines) = &patch.recurrence_lines {
            effect.significant = true;
            set_recurrence(event, lines)?;
        }
        if let Some(visibility) = patch.visibility {
            set_visibility(event, visibility);
        }
        if let Some(transparency) = patch.transparency {
            set_transparency(event, transparency);
        }
        if let Some(reminders) = &patch.reminders {
            let title = event.text("SUMMARY").unwrap_or_default();
            set_alarms(event, reminders, &title, &ctx.normalize.link_email);
        }
        if patch.conference == Some(ConferenceChange::Removed) {
            for name in CONFERENCE_PROPERTIES {
                event.remove(name);
            }
        }
        if let Some(guests) = &patch.attendees {
            let (added, removed) = replace_attendees(event, guests, ctx);
            if !added.is_empty() || !removed.is_empty() {
                effect.significant = true;
            }
            effect.attendees_added = added;
            effect.attendees_removed = removed;
        }
        if effect.significant {
            bump_sequence(event);
            reset_answers(event, ctx);
        }
        stamp(event, ctx.now);
    }
    if let (Some(zone), Some(time)) = (new_zone, &patch.time) {
        ensure_vtimezone(root, zone, event_start(time));
    }
    validate(root, ctx)?;
    Ok(effect)
}

/// Remove one instance: an `EXDATE` in `DTSTART`'s form, without its
/// override, and a higher `SEQUENCE`.
pub fn exclude_instance(
    root: &mut Component,
    original_start: &str,
    ctx: &WriteContext,
) -> Result<(), WriteRefusal> {
    let master_index = master_index(root).ok_or_else(|| Unreadable::at("VEVENT"))?;
    let times = master_times(root, master_index, ctx)?;
    let value = recurrence_value(&times, original_start)?;
    remove_override(root, original_start, ctx)?;
    let master = &mut root.components[master_index];
    master
        .properties
        .push(Property::new("EXDATE", value.params, value.value));
    bump_sequence(master);
    stamp(master, ctx.now);
    Ok(())
}

/// End the series before `original_start`.
pub fn truncate_before(
    root: &mut Component,
    original_start: &str,
    ctx: &WriteContext,
) -> Result<TruncateEffect, WriteRefusal> {
    let master_index = master_index(root).ok_or_else(|| Unreadable::at("VEVENT"))?;
    let times = master_times(root, master_index, ctx)?;
    let cutoff = parse_key(original_start)?;
    let first = expand::first_instant(&times.start);
    if instant_of(&cutoff) <= first {
        return Ok(TruncateEffect::NothingLeft);
    }

    // UNTIL is inclusive: end on the last moment before the cut.
    let until = match &times.start {
        SeriesStart::AllDay(_) => match cutoff {
            EventStart::AllDay(date) => (date - Duration::days(1)).format(DATE_FORMAT).to_string(),
            EventStart::Timed(instant) => (instant.date_naive() - Duration::days(1))
                .format(DATE_FORMAT)
                .to_string(),
        },
        _ => (instant_of(&cutoff) - Duration::seconds(1))
            .format(UTC_FORMAT)
            .to_string(),
    };
    let cutoff_instant = instant_of(&cutoff);

    // Drop overrides at or after the cut.
    let keys = override_keys(root, ctx)?;
    let mut position = 0usize;
    root.components.retain(|component| {
        let keep = match keys.get(position) {
            Some(Some(key)) => {
                parse_key(key).map_or(true, |start| instant_of(&start) < cutoff_instant)
            }
            _ => true,
        };
        if component.name == "VEVENT" {
            position += 1;
        }
        keep || component.name != "VEVENT"
    });

    let resolver_root = root.clone();
    let resolver = ZoneResolver::new(&resolver_root, ctx.normalize.calendar_time_zone);
    // Removing overrides may have moved the master.
    let master_index = self::master_index(root).ok_or_else(|| Unreadable::at("VEVENT"))?;
    let master = &mut root.components[master_index];
    let mut has_rule = false;
    for property in master.properties.iter_mut() {
        if property.name == "RRULE" {
            has_rule = true;
            let parts: Vec<String> = property
                .value
                .split(';')
                .filter(|part| {
                    let upper = part.to_ascii_uppercase();
                    !upper.starts_with("UNTIL=") && !upper.starts_with("COUNT=") && !part.is_empty()
                })
                .map(str::to_string)
                .chain(std::iter::once(format!("UNTIL={until}")))
                .collect();
            property.set_value(parts.join(";"));
        }
    }
    // RDATE and EXDATE values at or after the cut go.
    let mut remaining_dates = 0usize;
    for property in master.properties.iter_mut() {
        if property.name != "RDATE" && property.name != "EXDATE" {
            continue;
        }
        let is_date = property
            .param("VALUE")
            .is_some_and(|v| v.eq_ignore_ascii_case("DATE"));
        let tzid = property.param("TZID").map(str::to_string);
        let kept: Vec<&str> = property
            .value
            .split(',')
            .filter(|value| {
                let start = value.split('/').next().unwrap_or(value).trim();
                parse_time_value(start, tzid.as_deref(), is_date)
                    .and_then(|time| time_instant(&time, &times, &resolver))
                    .is_none_or(|instant| instant < cutoff_instant)
            })
            .collect();
        let kept = kept.join(",");
        if property.name == "RDATE" && !kept.is_empty() {
            remaining_dates += 1;
        }
        if kept != property.value {
            property.set_value(kept);
        }
    }
    master
        .properties
        .retain(|p| !((p.name == "RDATE" || p.name == "EXDATE") && p.value.is_empty()));
    if !has_rule && remaining_dates == 0 {
        // Only the first instance is left, which the cut keeps (it is
        // earlier), so the series becomes a single event.
        master.remove("RDATE");
        master.remove("EXDATE");
    }
    bump_sequence(master);
    stamp(master, ctx.now);
    Ok(TruncateEffect::Truncated)
}

/// Set the account's own answer, dropping `RSVP=TRUE`. `SEQUENCE` stays.
/// `PatchScope::Series` answers on the master and every override that lists
/// the account.
pub fn set_partstat(
    root: &mut Component,
    scope: &PatchScope,
    status: AttendeeResponseStatus,
    ctx: &WriteContext,
) -> Result<(), WriteRefusal> {
    let partstat = partstat(status);
    let indexes: Vec<usize> = match scope {
        PatchScope::Series => root
            .components
            .iter()
            .enumerate()
            .filter(|(_, c)| c.name == "VEVENT")
            .map(|(index, _)| index)
            .collect(),
        PatchScope::Instance { .. } => vec![component_index(root, scope, ctx)?],
    };
    let mut answered = false;
    for index in indexes {
        let event = &mut root.components[index];
        for property in event.properties.iter_mut() {
            if property.name == "ATTENDEE"
                && address(&property.value).is_some_and(|email| ctx.normalize.is_self(&email))
            {
                property.set_param("PARTSTAT", partstat);
                property.remove_param("RSVP");
                answered = true;
            }
        }
        if answered {
            stamp(event, ctx.now);
        }
    }
    if !answered {
        return Err(WriteRefusal::NotAttendee);
    }
    Ok(())
}

/// Add guests; returns the addresses that were new.
pub fn add_attendees(
    root: &mut Component,
    scope: &PatchScope,
    guests: &[CalendarAttendeeInput],
    ctx: &WriteContext,
) -> Result<Vec<String>, WriteRefusal> {
    let index = component_index(root, scope, ctx)?;
    let event = &mut root.components[index];
    let known: Vec<String> = event
        .properties_named("ATTENDEE")
        .filter_map(|p| address(&p.value))
        .collect();
    let mut added = Vec::new();
    for guest in guests {
        let email = guest.email.trim().to_ascii_lowercase();
        if known.contains(&email) || added.contains(&email) {
            continue;
        }
        event.properties.push(attendee_property(
            guest,
            false,
            ctx.mode,
            AttendeeResponseStatus::NeedsAction,
        ));
        added.push(email);
    }
    if !added.is_empty() {
        if event.property("ORGANIZER").is_none() {
            event.properties.push(organizer_property(&Organizer {
                email: ctx.normalize.link_email.clone(),
                name: None,
            }));
        }
        bump_sequence(event);
        stamp(event, ctx.now);
    }
    Ok(added)
}

/// The VEVENT a scope addresses, creating an instance's override from the
/// master when it has none.
fn component_index(
    root: &mut Component,
    scope: &PatchScope,
    ctx: &WriteContext,
) -> Result<usize, WriteRefusal> {
    let master_index = master_index(root).ok_or_else(|| Unreadable::at("VEVENT"))?;
    let PatchScope::Instance { original_start } = scope else {
        return Ok(master_index);
    };
    let keys = override_keys(root, ctx)?;
    let mut vevent = 0usize;
    for (index, component) in root.components.iter().enumerate() {
        if component.name != "VEVENT" {
            continue;
        }
        if keys.get(vevent).and_then(Option::as_deref) == Some(original_start.as_str()) {
            return Ok(index);
        }
        vevent += 1;
    }

    // Copy the master without its recurrence, at the instance's time.
    let times = master_times(root, master_index, ctx)?;
    let recurrence = recurrence_value(&times, original_start)?;
    let start = parse_key(original_start)?;
    let mut instance = root.components[master_index].clone();
    for name in RECURRENCE_PROPERTIES {
        instance.remove(name);
    }
    instance.remove("RECURRENCE-ID");
    let instant = instant_of(&start);
    let time = expand::instance_time(&times, instant);
    let zone = set_time(&mut instance, &time);
    instance.properties.push(Property::new(
        "RECURRENCE-ID",
        recurrence.params,
        recurrence.value,
    ));
    root.components.push(instance);
    let index = root.components.len() - 1;
    if let Some(zone) = zone {
        ensure_vtimezone(root, zone, instant);
        // A new VTIMEZONE goes before the events, which moves the override.
        return Ok(root.components.len() - 1);
    }
    Ok(index)
}

/// The index of the master VEVENT.
fn master_index(root: &Component) -> Option<usize> {
    root.components
        .iter()
        .position(|c| c.name == "VEVENT" && c.property("RECURRENCE-ID").is_none())
}

fn has_exceptions(root: &Component) -> bool {
    root.children("VEVENT")
        .any(|event| event.property("RECURRENCE-ID").is_some())
        || root
            .children("VEVENT")
            .any(|event| event.property("EXDATE").is_some())
}

fn is_synthetic(root: &Component) -> bool {
    master_index(root).is_none()
}

/// Whether a series patch moves the series' start.
fn start_moves(
    root: &Component,
    patch: &CalendarEventPatch,
    ctx: &WriteContext,
) -> Result<bool, WriteRefusal> {
    let Some(time) = &patch.time else {
        return Ok(false);
    };
    let index = master_index(root).ok_or_else(|| Unreadable::at("VEVENT"))?;
    let times = master_times(root, index, ctx)?;
    Ok(event_start(time) != expand::first_instant(&times.start))
}

fn master_times(
    root: &Component,
    index: usize,
    ctx: &WriteContext,
) -> Result<MasterTimes, WriteRefusal> {
    let resolver = ZoneResolver::new(root, ctx.normalize.calendar_time_zone);
    let master = root
        .components
        .get(index)
        .ok_or_else(|| Unreadable::at("VEVENT"))?;
    Ok(series_times(master, &resolver, &ctx.normalize)?)
}

/// The occurrence key of every VEVENT in order (`None` for the master).
fn override_keys(
    root: &Component,
    ctx: &WriteContext,
) -> Result<Vec<Option<String>>, WriteRefusal> {
    let resolver = ZoneResolver::new(root, ctx.normalize.calendar_time_zone);
    let times = match master_index(root) {
        Some(index) => Some(master_times(root, index, ctx)?),
        None => None,
    };
    root.children("VEVENT")
        .map(|event| {
            let Some(recurrence) = event.property("RECURRENCE-ID") else {
                return Ok(None);
            };
            let time = parse_time(recurrence).ok_or_else(|| Unreadable::at("RECURRENCE-ID"))?;
            let key = match (&time, times.as_ref().map(|t| &t.start)) {
                (IcalTime::Date(date), _) => EventStart::AllDay(*date),
                (IcalTime::Utc(instant), Some(SeriesStart::AllDay(_))) => {
                    EventStart::AllDay(instant.date_naive())
                }
                (IcalTime::Utc(instant), _) => EventStart::Timed(*instant),
                (IcalTime::Local(local, _), Some(SeriesStart::AllDay(_))) => {
                    EventStart::AllDay(local.date())
                }
                (IcalTime::Local(local, Some(tzid)), _) => EventStart::Timed(localize(
                    *local,
                    resolver
                        .resolve(tzid, year_of(&time))
                        .ok_or_else(|| Unreadable::at("RECURRENCE-ID.TZID"))?,
                )),
                (IcalTime::Local(local, None), Some(SeriesStart::Zoned(_, zone))) => {
                    EventStart::Timed(localize(*local, *zone))
                }
                (IcalTime::Local(local, None), _) => EventStart::Timed(local.and_utc()),
            };
            Ok(Some(key.occurrence_key()))
        })
        .collect()
}

fn remove_override(
    root: &mut Component,
    original_start: &str,
    ctx: &WriteContext,
) -> Result<(), WriteRefusal> {
    let keys = override_keys(root, ctx)?;
    let mut position = 0usize;
    root.components.retain(|component| {
        if component.name != "VEVENT" {
            return true;
        }
        let keep = keys.get(position).and_then(Option::as_deref) != Some(original_start);
        position += 1;
        keep
    });
    Ok(())
}

/// A `RECURRENCE-ID`/`EXDATE` value for an instance, in `DTSTART`'s form.
struct RecurrenceValue {
    params: Vec<(String, Vec<String>)>,
    value: String,
}

fn recurrence_value(
    times: &MasterTimes,
    original_start: &str,
) -> Result<RecurrenceValue, WriteRefusal> {
    let start = parse_key(original_start)?;
    Ok(match (&times.start, start) {
        (SeriesStart::AllDay(_), EventStart::AllDay(date)) => RecurrenceValue {
            params: vec![("VALUE".into(), vec!["DATE".into()])],
            value: date.format(DATE_FORMAT).to_string(),
        },
        (SeriesStart::AllDay(_), EventStart::Timed(instant)) => RecurrenceValue {
            params: vec![("VALUE".into(), vec!["DATE".into()])],
            value: instant.date_naive().format(DATE_FORMAT).to_string(),
        },
        (SeriesStart::Zoned(_, zone), start) => RecurrenceValue {
            params: vec![("TZID".into(), vec![zone.name().to_string()])],
            value: instant_of(&start)
                .with_timezone(zone)
                .naive_local()
                .format(LOCAL_FORMAT)
                .to_string(),
        },
        (SeriesStart::Utc(_), start) => RecurrenceValue {
            params: Vec::new(),
            value: instant_of(&start).format(UTC_FORMAT).to_string(),
        },
    })
}

/// Parse an occurrence key: `YYYY-MM-DD` or RFC 3339.
pub fn parse_key(key: &str) -> Result<EventStart, WriteRefusal> {
    if let Ok(date) = NaiveDate::parse_from_str(key, "%Y-%m-%d") {
        return Ok(EventStart::AllDay(date));
    }
    DateTime::parse_from_rfc3339(key)
        .map(|instant| EventStart::Timed(instant.with_timezone(&Utc)))
        .map_err(|_| WriteRefusal::ProviderRejected("Unknown occurrence"))
}

fn instant_of(start: &EventStart) -> DateTime<Utc> {
    match start {
        EventStart::Timed(instant) => *instant,
        EventStart::AllDay(date) => date.and_hms_opt(0, 0, 0).unwrap_or_default().and_utc(),
    }
}

fn time_instant(
    time: &IcalTime,
    times: &MasterTimes,
    resolver: &ZoneResolver<'_>,
) -> Option<DateTime<Utc>> {
    match time {
        IcalTime::Date(date) => date.and_hms_opt(0, 0, 0).map(|t| t.and_utc()),
        IcalTime::Utc(instant) => Some(*instant),
        IcalTime::Local(local, Some(tzid)) => {
            Some(localize(*local, resolver.resolve(tzid, year_of(time))?))
        }
        IcalTime::Local(local, None) => match times.start {
            SeriesStart::Zoned(_, zone) => Some(localize(*local, zone)),
            _ => Some(local.and_utc()),
        },
    }
}

fn event_start(time: &EventTime) -> DateTime<Utc> {
    match time {
        EventTime::Timed { starts_at, .. } => *starts_at,
        EventTime::AllDay { start_date, .. } => start_date
            .and_hms_opt(0, 0, 0)
            .unwrap_or_default()
            .and_utc(),
    }
}

/// Write `DTSTART`/`DTEND` (dropping `DURATION`); returns the zone a
/// `VTIMEZONE` is needed for.
fn set_time(event: &mut Component, time: &EventTime) -> Option<Tz> {
    event.remove("DURATION");
    match time {
        EventTime::AllDay {
            start_date,
            end_date,
        } => {
            let date = vec![("VALUE".to_string(), vec!["DATE".to_string()])];
            event.set(Property::new(
                "DTSTART",
                date.clone(),
                start_date.format(DATE_FORMAT).to_string(),
            ));
            event.set(Property::new(
                "DTEND",
                date,
                end_date.format(DATE_FORMAT).to_string(),
            ));
            None
        }
        EventTime::Timed {
            starts_at,
            ends_at,
            time_zone,
        } => {
            let zone = time_zone
                .as_deref()
                .and_then(|name| name.parse::<Tz>().ok())
                .filter(|zone| *zone != Tz::UTC);
            match zone {
                Some(zone) => {
                    let params = vec![("TZID".to_string(), vec![zone.name().to_string()])];
                    let local = |instant: &DateTime<Utc>| {
                        instant
                            .with_timezone(&zone)
                            .naive_local()
                            .format(LOCAL_FORMAT)
                            .to_string()
                    };
                    event.set(Property::new("DTSTART", params.clone(), local(starts_at)));
                    event.set(Property::new("DTEND", params, local(ends_at)));
                }
                None => {
                    event.set(Property::new("DTSTART", Vec::new(), utc(*starts_at)));
                    event.set(Property::new("DTEND", Vec::new(), utc(*ends_at)));
                }
            }
            zone
        }
    }
}

fn ensure_vtimezone(root: &mut Component, zone: Tz, from: DateTime<Utc>) {
    let present = root
        .children("VTIMEZONE")
        .any(|timezone| timezone.value("TZID").map(str::trim) == Some(zone.name()));
    if present {
        return;
    }
    let generated = vtimezone(
        zone,
        from - Duration::days(1),
        from + Duration::days(365 * HORIZON_YEARS),
    );
    let position = root
        .components
        .iter()
        .position(|c| c.name == "VEVENT")
        .unwrap_or(root.components.len());
    root.components.insert(position, generated);
}

/// Replace `RRULE`/`RDATE`/`EXDATE` verbatim after a syntax check.
fn set_recurrence(event: &mut Component, lines: &[String]) -> Result<(), WriteRefusal> {
    for name in RECURRENCE_PROPERTIES {
        event.remove(name);
    }
    for line in lines {
        let (head, value) = line
            .split_once(':')
            .ok_or(WriteRefusal::ProviderRejected("Invalid recurrence rule"))?;
        let mut parts = head.split(';');
        let name = parts.next().unwrap_or_default().trim().to_ascii_uppercase();
        if !matches!(name.as_str(), "RRULE" | "RDATE" | "EXDATE") {
            return Err(WriteRefusal::ProviderRejected("Invalid recurrence rule"));
        }
        let params = parts
            .filter_map(|param| param.split_once('='))
            .map(|(k, v)| (k.trim().to_ascii_uppercase(), vec![v.trim().to_string()]))
            .collect();
        event
            .properties
            .push(Property::new(&name, params, value.trim()));
    }
    Ok(())
}

fn set_optional_text(event: &mut Component, name: &str, text: &str) {
    if text.is_empty() {
        event.remove(name);
    } else {
        event.set_text(name, text);
    }
}

fn set_visibility(event: &mut Component, visibility: EventVisibility) {
    let class = match visibility {
        EventVisibility::Default => {
            event.remove("CLASS");
            return;
        }
        EventVisibility::Public => "PUBLIC",
        EventVisibility::Private => "PRIVATE",
        EventVisibility::Confidential => "CONFIDENTIAL",
    };
    event.set(Property::new("CLASS", Vec::new(), class));
}

fn set_transparency(event: &mut Component, transparency: EventTransparency) {
    let value = match transparency {
        EventTransparency::Opaque => "OPAQUE",
        EventTransparency::Transparent => "TRANSPARENT",
    };
    event.set(Property::new("TRANSP", Vec::new(), value));
}

/// Replace the event's alarms. Default reminders write none.
fn set_alarms(event: &mut Component, reminders: &EventReminders, title: &str, me: &str) {
    event.components.retain(|c| c.name != "VALARM");
    if reminders.use_default {
        return;
    }
    for reminder in &reminders.overrides {
        let mut alarm = Component::new("VALARM");
        let trigger = format_duration(-Duration::minutes(i64::from(reminder.minutes)));
        if reminder.method == crate::domain::models::REMINDER_METHOD_EMAIL {
            alarm
                .properties
                .push(Property::new("ACTION", Vec::new(), "EMAIL"));
            alarm
                .properties
                .push(Property::new("SUMMARY", Vec::new(), escape_text(title)));
            alarm
                .properties
                .push(Property::new("DESCRIPTION", Vec::new(), escape_text(title)));
            alarm.properties.push(Property::new(
                "ATTENDEE",
                Vec::new(),
                format!("mailto:{me}"),
            ));
        } else {
            alarm
                .properties
                .push(Property::new("ACTION", Vec::new(), "DISPLAY"));
            alarm
                .properties
                .push(Property::new("DESCRIPTION", Vec::new(), escape_text(title)));
        }
        alarm
            .properties
            .push(Property::new("TRIGGER", Vec::new(), trigger));
        event.components.push(alarm);
    }
}

fn organizer_property(organizer: &Organizer) -> Property {
    let params = organizer
        .name
        .as_ref()
        .map(|name| vec![("CN".to_string(), vec![name.clone()])])
        .unwrap_or_default();
    Property::new("ORGANIZER", params, format!("mailto:{}", organizer.email))
}

fn attendee_property(
    guest: &CalendarAttendeeInput,
    is_organizer: bool,
    mode: SchedulingMode,
    default_status: AttendeeResponseStatus,
) -> Property {
    let role = if guest.is_optional {
        "OPT-PARTICIPANT"
    } else {
        "REQ-PARTICIPANT"
    };
    let status = if is_organizer {
        AttendeeResponseStatus::Accepted
    } else {
        guest.response_status.unwrap_or(default_status)
    };
    let mut params = vec![
        ("ROLE".to_string(), vec![role.to_string()]),
        ("PARTSTAT".to_string(), vec![partstat(status).to_string()]),
    ];
    if !is_organizer {
        params.push(("RSVP".to_string(), vec!["TRUE".to_string()]));
        // In client mode Macro sends the invitations itself, so an RFC 6638
        // server must not send them as well.
        if mode == SchedulingMode::Client {
            params.push(("SCHEDULE-AGENT".to_string(), vec!["CLIENT".to_string()]));
        }
    }
    Property::new(
        "ATTENDEE",
        params,
        format!("mailto:{}", guest.email.trim().to_ascii_lowercase()),
    )
}

/// Replace the guest list, keeping existing guests' lines and answers.
fn replace_attendees(
    event: &mut Component,
    guests: &[CalendarAttendeeInput],
    ctx: &WriteContext,
) -> (Vec<String>, Vec<String>) {
    let wanted: Vec<String> = guests
        .iter()
        .map(|guest| guest.email.trim().to_ascii_lowercase())
        .collect();
    let organizer = event.value("ORGANIZER").and_then(address);
    let mut removed = Vec::new();
    event.properties.retain(|property| {
        if property.name != "ATTENDEE" {
            return true;
        }
        match address(&property.value) {
            Some(email) if wanted.contains(&email) => true,
            Some(email) => {
                removed.push(email);
                false
            }
            None => true,
        }
    });
    let known: Vec<String> = event
        .properties_named("ATTENDEE")
        .filter_map(|p| address(&p.value))
        .collect();
    let mut added = Vec::new();
    for guest in guests {
        let email = guest.email.trim().to_ascii_lowercase();
        if known.contains(&email) || added.contains(&email) {
            continue;
        }
        let is_organizer = organizer.as_deref() == Some(email.as_str());
        event.properties.push(attendee_property(
            guest,
            is_organizer,
            ctx.mode,
            AttendeeResponseStatus::NeedsAction,
        ));
        added.push(email);
    }
    if !wanted.is_empty() && organizer.is_none() {
        event.properties.push(organizer_property(&Organizer {
            email: ctx.normalize.link_email.clone(),
            name: None,
        }));
    }
    (added, removed)
}

/// RFC 5546 §2.1.4: after a significant change every guest answers again.
fn reset_answers(event: &mut Component, ctx: &WriteContext) {
    let organizer = event.value("ORGANIZER").and_then(address);
    for property in event.properties.iter_mut() {
        if property.name != "ATTENDEE" {
            continue;
        }
        let Some(email) = address(&property.value) else {
            continue;
        };
        if organizer.as_deref() == Some(email.as_str()) || ctx.normalize.is_self(&email) {
            continue;
        }
        if property.param("PARTSTAT") != Some("NEEDS-ACTION") {
            property.set_param("PARTSTAT", "NEEDS-ACTION");
        }
        if property.param("RSVP") != Some("TRUE") {
            property.set_param("RSVP", "TRUE");
        }
    }
}

fn bump_sequence(event: &mut Component) {
    let sequence: u32 = event
        .value("SEQUENCE")
        .and_then(|s| s.trim().parse().ok())
        .unwrap_or(0);
    event.set(Property::new(
        "SEQUENCE",
        Vec::new(),
        sequence.saturating_add(1).to_string(),
    ));
}

fn stamp(event: &mut Component, now: DateTime<Utc>) {
    event.set(Property::new("DTSTAMP", Vec::new(), utc(now)));
    event.set(Property::new("LAST-MODIFIED", Vec::new(), utc(now)));
}

fn utc(instant: DateTime<Utc>) -> String {
    instant.format(UTC_FORMAT).to_string()
}

/// `PARTSTAT` for a response.
pub fn partstat(status: AttendeeResponseStatus) -> &'static str {
    match status {
        AttendeeResponseStatus::Accepted => "ACCEPTED",
        AttendeeResponseStatus::Declined => "DECLINED",
        AttendeeResponseStatus::Tentative => "TENTATIVE",
        AttendeeResponseStatus::NeedsAction => "NEEDS-ACTION",
    }
}

fn refuse_provider_conference(conference: Option<ConferenceChange>) -> Result<(), WriteRefusal> {
    match conference {
        Some(
            ConferenceChange::ProviderDefault
            | ConferenceChange::GoogleMeet
            | ConferenceChange::MicrosoftTeams,
        ) => Err(WriteRefusal::ProviderRejected(
            "This calendar has no meeting provider; add a Macro call instead",
        )),
        Some(ConferenceChange::Removed) | None => Ok(()),
    }
}

/// A written tree must read back: Macro never PUTs what it cannot read.
fn validate(root: &Component, ctx: &WriteContext) -> Result<(), WriteRefusal> {
    let resolver = ZoneResolver::new(root, ctx.normalize.calendar_time_zone);
    for event in root.children("VEVENT") {
        let times = series_times(event, &resolver, &ctx.normalize)?;
        if event.property("RECURRENCE-ID").is_none() {
            let lines = expand::recurrence_lines(event, &times.start, &resolver)?;
            if !lines.is_empty() {
                format!("{}\n{}", dtstart_line(&times.start), lines.join("\n"))
                    .parse::<rrule::RRuleSet>()
                    .map_err(|_| WriteRefusal::ProviderRejected("Invalid recurrence rule"))?;
            }
        }
    }
    Ok(())
}

fn dtstart_line(start: &SeriesStart) -> String {
    match start {
        SeriesStart::AllDay(date) => format!("DTSTART;VALUE=DATE:{}", date.format(DATE_FORMAT)),
        SeriesStart::Zoned(local, zone) => {
            format!(
                "DTSTART;TZID={}:{}",
                zone.name(),
                local.format(LOCAL_FORMAT)
            )
        }
        SeriesStart::Utc(instant) => format!("DTSTART:{}", instant.format(UTC_FORMAT)),
    }
}
