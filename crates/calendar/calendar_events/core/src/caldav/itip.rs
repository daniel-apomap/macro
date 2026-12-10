//! iTIP (RFC 5546) for client-scheduled accounts: the messages a write
//! sends (plan §9.3) and how a received message changes a stored resource
//! (plan §9.4).

use chrono::{DateTime, Utc};

use super::ical::{Component, Property, serialize};
use super::normalize::{NormalizeContext, address};
use super::values::ZoneResolver;
use super::write::{self, PatchScope, WriteContext};

#[cfg(test)]
mod test;

/// Parameters only a CalDAV server reads, removed from mailed objects
/// (RFC 6638 §7.1).
const SCHEDULING_PARAMS: &[&str] = &["SCHEDULE-AGENT", "SCHEDULE-STATUS", "SCHEDULE-FORCE-SEND"];

/// The scheduling methods Macro sends.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ItipMethod {
    /// An invitation or update.
    Request,
    /// A cancellation, of the series or one instance.
    Cancel,
    /// An attendee's answer.
    Reply,
}

impl ItipMethod {
    /// The `METHOD` value.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Request => "REQUEST",
            Self::Cancel => "CANCEL",
            Self::Reply => "REPLY",
        }
    }
}

/// One message to send.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItipMessage {
    /// The method, which the calendar object declares too.
    pub method: ItipMethod,
    /// Recipient addresses.
    pub recipients: Vec<String>,
    /// The UID it concerns.
    pub ical_uid: String,
    /// Mail subject.
    pub subject: String,
    /// Plain-text body.
    pub body_text: String,
    /// The calendar object (`METHOD`, one UID, no `VALARM`).
    pub ics: String,
}

/// The messages a change of the account's copy sends. `before` is the
/// resource as read before the write (`None` for a creation); `after` the
/// provider's stored copy after it (`None` for a deletion).
pub fn messages(
    before: Option<&Component>,
    after: Option<&Component>,
    ctx: &NormalizeContext,
) -> Vec<ItipMessage> {
    let Some(current) = after.or(before) else {
        return Vec::new();
    };
    let Some(master) = main_event(current) else {
        return Vec::new();
    };
    let Some(uid) = master.value("UID").map(|uid| uid.trim().to_string()) else {
        return Vec::new();
    };
    let Some(organizer) = master.value("ORGANIZER").and_then(address) else {
        return Vec::new();
    };
    let title = master.text("SUMMARY").unwrap_or_default();
    let when = describe_time(current, ctx);
    let mut out = Vec::new();

    if ctx.is_self(&organizer) {
        let guests_now = after.map(|tree| guests(tree, ctx)).unwrap_or_default();
        let guests_before = before.map(|tree| guests(tree, ctx)).unwrap_or_default();
        let removed: Vec<String> = guests_before
            .iter()
            .filter(|guest| !guests_now.contains(guest))
            .cloned()
            .collect();
        match after {
            None => {
                if !guests_before.is_empty() {
                    out.push(build(
                        ItipMethod::Cancel,
                        guests_before,
                        &uid,
                        cancel_object(current, None),
                        &title,
                        &when,
                    ));
                }
            }
            Some(after) => {
                let changed = before.is_none_or(|before| {
                    sequence(before) != sequence(after) || guests_before != guests_now
                });
                if changed && !guests_now.is_empty() {
                    out.push(build(
                        ItipMethod::Request,
                        guests_now.clone(),
                        &uid,
                        request_object(after),
                        &title,
                        &when,
                    ));
                }
                if !removed.is_empty() {
                    out.push(build(
                        ItipMethod::Cancel,
                        removed,
                        &uid,
                        cancel_object(current, None),
                        &title,
                        &when,
                    ));
                }
                // Instances the write excluded are cancelled for everyone.
                if let Some(before) = before {
                    for excluded in new_exdates(before, after) {
                        if guests_now.is_empty() {
                            break;
                        }
                        out.push(build(
                            ItipMethod::Cancel,
                            guests_now.clone(),
                            &uid,
                            cancel_object(after, Some(&excluded)),
                            &title,
                            &when,
                        ));
                    }
                }
            }
        }
    } else {
        // An attendee answers the organizer: on a deletion a decline, as
        // Google does, otherwise whenever their own answer changed.
        let answer_before = before.and_then(|tree| own_partstat(tree, ctx));
        let answer_now = match after {
            Some(after) => own_partstat(after, ctx),
            None => Some("DECLINED".to_string()),
        };
        if answer_now.is_some() && answer_now != answer_before {
            let reply = reply_object(after.unwrap_or(current), ctx, answer_now.as_deref());
            if let Some(reply) = reply {
                out.push(build(
                    ItipMethod::Reply,
                    vec![organizer],
                    &uid,
                    reply,
                    &title,
                    &when,
                ));
            }
        }
    }
    out
}

fn build(
    method: ItipMethod,
    recipients: Vec<String>,
    uid: &str,
    object: Component,
    title: &str,
    when: &str,
) -> ItipMessage {
    // TODO(i18n): scheduling mail is English only, as event_forward.rs is;
    // a German variant needs the organizer's locale.
    let (subject, lead) = match method {
        ItipMethod::Request => ("Invitation", "You are invited to"),
        ItipMethod::Cancel => ("Canceled event", "This event was canceled:"),
        ItipMethod::Reply => ("Reply", "A guest answered your invitation to"),
    };
    ItipMessage {
        method,
        recipients,
        ical_uid: uid.to_string(),
        subject: format!("{subject}: {title} @ {when}"),
        body_text: format!("{lead}\n\n{title}\n{when}\n"),
        ics: serialize(&object),
    }
}

/// The master, or the earliest override when there is none.
fn main_event(root: &Component) -> Option<&Component> {
    root.children("VEVENT")
        .find(|event| event.property("RECURRENCE-ID").is_none())
        .or_else(|| root.children("VEVENT").next())
}

fn sequence(root: &Component) -> u32 {
    main_event(root)
        .and_then(|event| event.value("SEQUENCE"))
        .and_then(|value| value.trim().parse().ok())
        .unwrap_or(0)
}

/// Guests other than the account, across every component, sorted.
fn guests(root: &Component, ctx: &NormalizeContext) -> Vec<String> {
    let mut guests: Vec<String> = root
        .children("VEVENT")
        .flat_map(|event| event.properties_named("ATTENDEE"))
        .filter_map(|attendee| address(&attendee.value))
        .filter(|email| !ctx.is_self(email))
        .collect();
    guests.sort();
    guests.dedup();
    guests
}

fn own_partstat(root: &Component, ctx: &NormalizeContext) -> Option<String> {
    main_event(root)?
        .properties_named("ATTENDEE")
        .find(|attendee| address(&attendee.value).is_some_and(|email| ctx.is_self(&email)))
        .map(|attendee| {
            attendee
                .param("PARTSTAT")
                .unwrap_or("NEEDS-ACTION")
                .to_ascii_uppercase()
        })
}

/// `EXDATE` lines `after` has that `before` does not, as raw values with
/// their parameters.
fn new_exdates(before: &Component, after: &Component) -> Vec<Property> {
    let Some(old) = main_event(before) else {
        return Vec::new();
    };
    let Some(new) = main_event(after) else {
        return Vec::new();
    };
    let known: Vec<&str> = old
        .properties_named("EXDATE")
        .flat_map(|p| p.value.split(','))
        .collect();
    new.properties_named("EXDATE")
        .flat_map(|p| {
            p.value
                .split(',')
                .filter(|value| !known.contains(value))
                .map(|value| Property::new("RECURRENCE-ID", p.params.clone(), value))
                .collect::<Vec<_>>()
        })
        .collect()
}

/// A mailed calendar object around `events`, with the resource's zones.
fn envelope(root: &Component, method: ItipMethod, events: Vec<Component>) -> Component {
    let mut object = Component::new("VCALENDAR");
    object
        .properties
        .push(Property::new("PRODID", Vec::new(), write::PRODID));
    object
        .properties
        .push(Property::new("VERSION", Vec::new(), "2.0"));
    object
        .properties
        .push(Property::new("METHOD", Vec::new(), method.as_str()));
    object
        .components
        .extend(root.children("VTIMEZONE").cloned());
    object.components.extend(events);
    object
}

/// A mailed copy of an event: no alarms, no CalDAV scheduling parameters.
fn mailed(event: &Component) -> Component {
    let mut event = event.clone();
    event.components.retain(|c| c.name != "VALARM");
    for property in event.properties.iter_mut() {
        if property.name == "ATTENDEE" || property.name == "ORGANIZER" {
            for param in SCHEDULING_PARAMS {
                property.remove_param(param);
            }
        }
    }
    event
}

/// `REQUEST`: the whole event with its overrides.
fn request_object(root: &Component) -> Component {
    envelope(
        root,
        ItipMethod::Request,
        root.children("VEVENT").map(mailed).collect(),
    )
}

/// `CANCEL` of the series, or of one instance when `instance` names its
/// `RECURRENCE-ID`.
fn cancel_object(root: &Component, instance: Option<&Property>) -> Component {
    let mut event = main_event(root)
        .map(mailed)
        .unwrap_or_else(|| Component::new("VEVENT"));
    event.remove("STATUS");
    event
        .properties
        .push(Property::new("STATUS", Vec::new(), "CANCELLED"));
    if let Some(recurrence) = instance {
        for name in ["RRULE", "RDATE", "EXDATE", "RECURRENCE-ID"] {
            event.remove(name);
        }
        event.properties.push(recurrence.clone());
    }
    let sequence: u32 = event
        .value("SEQUENCE")
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0);
    event.set(Property::new(
        "SEQUENCE",
        Vec::new(),
        (sequence + 1).to_string(),
    ));
    envelope(root, ItipMethod::Cancel, vec![event])
}

/// `REPLY`: the event with only the account's own attendee line.
fn reply_object(
    root: &Component,
    ctx: &NormalizeContext,
    partstat: Option<&str>,
) -> Option<Component> {
    let mut event = mailed(main_event(root)?);
    let own = event
        .properties_named("ATTENDEE")
        .find(|attendee| address(&attendee.value).is_some_and(|email| ctx.is_self(&email)))
        .cloned();
    let mut own = own.unwrap_or_else(|| {
        Property::new("ATTENDEE", Vec::new(), format!("mailto:{}", ctx.link_email))
    });
    if let Some(partstat) = partstat {
        own.set_param("PARTSTAT", partstat);
    }
    own.remove_param("RSVP");
    event.remove("ATTENDEE");
    for name in ["RRULE", "RDATE", "EXDATE", "DESCRIPTION", "X-ALT-DESC"] {
        event.remove(name);
    }
    event.properties.push(own);
    Some(envelope(root, ItipMethod::Reply, vec![event]))
}

/// The first instance's time, for subjects and bodies.
fn describe_time(root: &Component, ctx: &NormalizeContext) -> String {
    let Some(event) = main_event(root) else {
        return String::new();
    };
    let resolver = ZoneResolver::new(root, ctx.calendar_time_zone);
    match super::normalize::series_times(event, &resolver, ctx) {
        Ok(times) => {
            let start = super::expand::first_instant(&times.start);
            match (
                &times.start,
                times
                    .time_zone
                    .as_deref()
                    .and_then(|z| z.parse::<chrono_tz::Tz>().ok()),
            ) {
                (super::expand::SeriesStart::AllDay(date), _) => {
                    date.format("%a %b %-d, %Y").to_string()
                }
                (_, Some(zone)) => format!(
                    "{} ({})",
                    start.with_timezone(&zone).format("%a %b %-d, %Y %H:%M"),
                    zone.name()
                ),
                (_, None) => format!("{} (UTC)", start.format("%a %b %-d, %Y %H:%M")),
            }
        }
        Err(_) => String::new(),
    }
}

/// What a received message does to the account's calendar.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InboundOutcome {
    /// PUT this tree over the stored resource (conditional on its ETag).
    Update(Component),
    /// An invitation to a meeting the calendar does not hold; the caller
    /// decides whether to add it (only from teammates, plan §18).
    NewInvitation(Component),
    /// Nothing to do, for the stated reason (never a message's content).
    Ignore(&'static str),
}

/// Apply a received message to the stored resource for its UID (`None`
/// when the calendar holds none). `sender` is the mail's sender address.
pub fn apply_inbound(
    message: &Component,
    stored: Option<&Component>,
    sender: Option<&str>,
    ctx: &WriteContext,
    now: DateTime<Utc>,
) -> InboundOutcome {
    let method = message
        .value("METHOD")
        .map(|m| m.trim().to_ascii_uppercase())
        .unwrap_or_default();
    let Some(incoming) = message.children("VEVENT").next() else {
        return InboundOutcome::Ignore("no event");
    };
    let sender = sender.and_then(address);
    let Some(stored) = stored else {
        return if method == "REQUEST" {
            let mut tree = message.clone();
            tree.remove("METHOD");
            InboundOutcome::NewInvitation(tree)
        } else {
            InboundOutcome::Ignore("unknown meeting")
        };
    };
    let Some(master) = main_event(stored) else {
        return InboundOutcome::Ignore("unreadable stored event");
    };
    let stored_organizer = master.value("ORGANIZER").and_then(address);
    let stored_sequence = sequence(stored);
    let incoming_sequence: u32 = incoming
        .value("SEQUENCE")
        .and_then(|v| v.trim().parse().ok())
        .unwrap_or(0);
    let recurrence = incoming.property("RECURRENCE-ID").cloned();

    match method.as_str() {
        "REPLY" => {
            if !stored_organizer
                .as_deref()
                .is_some_and(|o| ctx.normalize.is_self(o))
            {
                return InboundOutcome::Ignore("not the organizer's copy");
            }
            let Some(attendee) = incoming.property("ATTENDEE") else {
                return InboundOutcome::Ignore("reply without attendee");
            };
            let Some(replier) = address(&attendee.value) else {
                return InboundOutcome::Ignore("reply without attendee");
            };
            // Only the attendee may answer for themselves.
            if sender.as_deref() != Some(replier.as_str()) {
                return InboundOutcome::Ignore("sender is not the replying attendee");
            }
            if incoming_sequence < stored_sequence {
                return InboundOutcome::Ignore("outdated reply");
            }
            let partstat = attendee
                .param("PARTSTAT")
                .unwrap_or("NEEDS-ACTION")
                .to_string();
            let mut tree = stored.clone();
            let mut applied = false;
            for event in tree.components.iter_mut().filter(|c| c.name == "VEVENT") {
                let same_instance = match (&recurrence, event.property("RECURRENCE-ID")) {
                    (None, None) => true,
                    (Some(wanted), Some(have)) => wanted.value.trim() == have.value.trim(),
                    _ => false,
                };
                if !same_instance {
                    continue;
                }
                for property in event.properties.iter_mut() {
                    if property.name == "ATTENDEE"
                        && address(&property.value).as_deref() == Some(replier.as_str())
                    {
                        property.set_param("PARTSTAT", &partstat);
                        property.remove_param("RSVP");
                        applied = true;
                    }
                }
            }
            if applied {
                InboundOutcome::Update(tree)
            } else {
                InboundOutcome::Ignore("replier is not a guest")
            }
        }
        "CANCEL" => {
            if sender.is_none() || sender != stored_organizer {
                return InboundOutcome::Ignore("sender is not the organizer");
            }
            let mut tree = stored.clone();
            match recurrence {
                Some(recurrence) => {
                    let Some(key) = instance_key(&tree, &recurrence, &ctx.normalize) else {
                        return InboundOutcome::Ignore("unknown occurrence");
                    };
                    if write::exclude_instance(&mut tree, &key, ctx).is_err() {
                        return InboundOutcome::Ignore("unknown occurrence");
                    }
                }
                None => {
                    for event in tree.components.iter_mut().filter(|c| c.name == "VEVENT") {
                        event.set(Property::new("STATUS", Vec::new(), "CANCELLED"));
                    }
                }
            }
            InboundOutcome::Update(tree)
        }
        "REQUEST" => {
            if sender.is_none() || sender != stored_organizer {
                return InboundOutcome::Ignore("sender is not the organizer");
            }
            if incoming_sequence < stored_sequence {
                return InboundOutcome::Ignore("outdated update");
            }
            let own = own_partstat(stored, &ctx.normalize);
            let significant = incoming_sequence > stored_sequence;
            let mut tree = message.clone();
            tree.remove("METHOD");
            // Keep the account's own answer unless the organizer changed the
            // meeting significantly, and keep its own alarms.
            if let (Some(own), false) = (own, significant) {
                let _ = write::set_partstat(
                    &mut tree,
                    &PatchScope::Series,
                    super::normalize::response_status(Some(&own)),
                    ctx,
                );
            }
            let alarms: Vec<Component> = master.children("VALARM").cloned().collect();
            if let Some(event) = tree
                .components
                .iter_mut()
                .find(|c| c.name == "VEVENT" && c.property("RECURRENCE-ID").is_none())
            {
                event.components.retain(|c| c.name != "VALARM");
                event.components.extend(alarms);
                event.set(Property::new(
                    "LAST-MODIFIED",
                    Vec::new(),
                    now.format(super::values::UTC_FORMAT).to_string(),
                ));
            }
            InboundOutcome::Update(tree)
        }
        _ => InboundOutcome::Ignore("unsupported method"),
    }
}

/// The occurrence key a `RECURRENCE-ID` names in a stored series.
fn instance_key(root: &Component, recurrence: &Property, ctx: &NormalizeContext) -> Option<String> {
    let master = root
        .children("VEVENT")
        .find(|event| event.property("RECURRENCE-ID").is_none())?;
    let resolver = ZoneResolver::new(root, ctx.calendar_time_zone);
    let times = super::normalize::series_times(master, &resolver, ctx).ok()?;
    let time = super::values::parse_time(recurrence)?;
    let start = match (&times.start, &time) {
        (super::expand::SeriesStart::AllDay(_), super::values::IcalTime::Date(date)) => {
            crate::domain::models::EventStart::AllDay(*date)
        }
        (_, super::values::IcalTime::Utc(instant)) => {
            crate::domain::models::EventStart::Timed(*instant)
        }
        (_, super::values::IcalTime::Local(local, tzid)) => {
            let zone = match tzid {
                Some(tzid) => resolver.resolve(tzid, super::values::year_of(&time))?,
                None => match times.start {
                    super::expand::SeriesStart::Zoned(_, zone) => zone,
                    _ => chrono_tz::Tz::UTC,
                },
            };
            crate::domain::models::EventStart::Timed(super::values::localize(*local, zone))
        }
        _ => return None,
    };
    Some(start.occurrence_key())
}
