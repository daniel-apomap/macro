//! WebDAV request bodies and a namespace-aware `multistatus` reader.
//!
//! The reader rejects a DOCTYPE, resolves only the five predefined entities
//! and character references (never a declared entity), and requires the
//! document element to be `DAV:multistatus`, so an unrelated document never
//! reads as an empty listing.

use chrono::{Datelike, Utc};
use quick_xml::{
    NsReader,
    escape::escape,
    events::{BytesRef, BytesStart, Event},
    name::ResolveResult,
};

use super::http::{CalDavError, ServerOrigin};
use calendar_events_core::caldav::{ical, values::ZoneResolver};
use calendar_events_core::models::OccurrenceRange;

#[cfg(test)]
mod test;

/// Deepest element nesting accepted.
const MAX_DEPTH: usize = 32;

const DAV: &[u8] = b"DAV:";
const CALDAV: &[u8] = b"urn:ietf:params:xml:ns:caldav";
const CALENDARSERVER: &[u8] = b"http://calendarserver.org/ns/";
const APPLE: &[u8] = b"http://apple.com/ns/ical/";

/// The status RFC 6578 sends on the request-URI when a listing is truncated.
const INSUFFICIENT_STORAGE: u16 = 507;

/// `PROPFIND` body for the well-known address: the principal only.
pub const PROPFIND_PRINCIPAL: &str = concat!(
    r#"<?xml version="1.0" encoding="utf-8"?>"#,
    r#"<d:propfind xmlns:d="DAV:"><d:prop><d:current-user-principal/></d:prop></d:propfind>"#,
);

/// `PROPFIND` body for the principal: home, addresses and schedule boxes.
pub const PROPFIND_PRINCIPAL_DETAILS: &str = concat!(
    r#"<?xml version="1.0" encoding="utf-8"?>"#,
    r#"<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><d:prop>"#,
    r#"<c:calendar-home-set/><c:calendar-user-address-set/>"#,
    r#"<c:schedule-inbox-URL/><c:schedule-outbox-URL/><d:displayname/>"#,
    r#"</d:prop></d:propfind>"#,
);

/// `PROPFIND` body for calendar collections.
pub const PROPFIND_COLLECTIONS: &str = concat!(
    r#"<?xml version="1.0" encoding="utf-8"?>"#,
    r#"<d:propfind xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" "#,
    r#"xmlns:cs="http://calendarserver.org/ns/" xmlns:a="http://apple.com/ns/ical/"><d:prop>"#,
    r#"<d:resourcetype/><d:displayname/><d:current-user-privilege-set/>"#,
    r#"<c:supported-calendar-component-set/><cs:getctag/><d:sync-token/>"#,
    r#"<d:supported-report-set/><a:calendar-color/><c:calendar-timezone/>"#,
    r#"<c:calendar-description/><cs:source/>"#,
    r#"</d:prop></d:propfind>"#,
);

/// `PROPFIND` body for a collection's change markers.
pub const PROPFIND_STATE: &str = concat!(
    r#"<?xml version="1.0" encoding="utf-8"?>"#,
    r#"<d:propfind xmlns:d="DAV:" xmlns:cs="http://calendarserver.org/ns/"><d:prop>"#,
    r#"<cs:getctag/><d:sync-token/>"#,
    r#"</d:prop></d:propfind>"#,
);

/// RFC 6578 `sync-collection` asking for ETags; no token lists everything.
pub fn sync_collection(token: Option<&str>) -> Vec<u8> {
    let token = escape(token.unwrap_or_default());
    format!(
        concat!(
            r#"<?xml version="1.0" encoding="utf-8"?>"#,
            r#"<d:sync-collection xmlns:d="DAV:"><d:sync-token>{token}</d:sync-token>"#,
            r#"<d:sync-level>1</d:sync-level><d:prop><d:getetag/></d:prop></d:sync-collection>"#,
        ),
        token = token,
    )
    .into_bytes()
}

/// RFC 4791 `calendar-query` for events with an instance in `range`,
/// asking for ETags only.
pub fn calendar_query(range: &OccurrenceRange) -> Vec<u8> {
    const FORMAT: &str = "%Y%m%dT%H%M%SZ";
    format!(
        concat!(
            r#"<?xml version="1.0" encoding="utf-8"?>"#,
            r#"<c:calendar-query xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">"#,
            r#"<d:prop><d:getetag/></d:prop><c:filter><c:comp-filter name="VCALENDAR">"#,
            r#"<c:comp-filter name="VEVENT"><c:time-range start="{start}" end="{end}"/>"#,
            r#"</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>"#,
        ),
        start = range.starts_at.format(FORMAT),
        end = range.ends_at.format(FORMAT),
    )
    .into_bytes()
}

/// RFC 4791 `calendar-multiget` for `hrefs` (validated paths), asking for
/// the ETag and the calendar data.
pub fn calendar_multiget(hrefs: &[String]) -> Vec<u8> {
    let mut body = String::from(concat!(
        r#"<?xml version="1.0" encoding="utf-8"?>"#,
        r#"<c:calendar-multiget xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">"#,
        r#"<d:prop><d:getetag/><c:calendar-data/></d:prop>"#,
    ));
    for href in hrefs {
        body.push_str("<d:href>");
        body.push_str(&escape(href.as_str()));
        body.push_str("</d:href>");
    }
    body.push_str("</c:calendar-multiget>");
    body.into_bytes()
}

/// A parsed `DAV:multistatus` answer.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MultiStatus {
    /// Every `DAV:response`, in document order.
    pub responses: Vec<DavResponse>,
    /// The top-level RFC 6578 `sync-token`.
    pub sync_token: Option<String>,
}

impl MultiStatus {
    /// Whether the server truncated the listing: RFC 6578 answers 507 on the
    /// request-URI's own response.
    pub fn truncated(&self, server: &ServerOrigin, request_path: &str) -> bool {
        self.responses.iter().any(|response| {
            response.status == Some(INSUFFICIENT_STORAGE)
                && server
                    .path_of(&response.href)
                    .is_ok_and(|path| path == request_path)
        })
    }
}

/// One `DAV:response`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct DavResponse {
    /// The first `href`, as sent (unvalidated; resolve with
    /// [`ServerOrigin::path_of`] before use).
    pub href: String,
    /// The response-level status (404 for a removed member in a
    /// `sync-collection` answer, 507 for truncation).
    pub status: Option<u16>,
    /// Properties from every propstat answered 2xx, merged.
    pub props: Props,
}

/// `DAV:resourcetype` markers discovery reads.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ResourceType {
    /// `DAV:collection`.
    pub collection: bool,
    /// CalDAV `calendar`.
    pub calendar: bool,
    /// CalendarServer `subscribed`.
    pub subscribed: bool,
    /// CalDAV `schedule-inbox`.
    pub schedule_inbox: bool,
    /// CalDAV `schedule-outbox`.
    pub schedule_outbox: bool,
}

/// The properties the CalDAV adapter reads. Text values are trimmed; an
/// empty value is absent.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Props {
    /// `resourcetype`.
    pub resource_type: ResourceType,
    /// `displayname`.
    pub display_name: Option<String>,
    /// `current-user-privilege-set` holds `write`, `write-content` or `all`.
    pub writable: bool,
    /// `supported-calendar-component-set` component names, upper-cased.
    pub components: Vec<String>,
    /// CalendarServer `getctag`.
    pub ctag: Option<String>,
    /// The collection's RFC 6578 `sync-token` property.
    pub sync_token: Option<String>,
    /// `supported-report-set` report names, lower-cased local names.
    pub reports: Vec<String>,
    /// Apple `calendar-color` as sent.
    pub color: Option<String>,
    /// `calendar-timezone`'s zone, resolved to an IANA name.
    pub time_zone: Option<String>,
    /// `calendar-description`.
    pub description: Option<String>,
    /// `current-user-principal` href.
    pub current_user_principal: Option<String>,
    /// `calendar-home-set` href (the first).
    pub calendar_home_set: Option<String>,
    /// `calendar-user-address-set` hrefs as sent.
    pub addresses: Vec<String>,
    /// `schedule-inbox-URL` href.
    pub schedule_inbox: Option<String>,
    /// `schedule-outbox-URL` href.
    pub schedule_outbox: Option<String>,
    /// `getetag` as sent, strong or not.
    pub etag: Option<String>,
    /// `calendar-data`.
    pub calendar_data: Option<String>,
}

impl Props {
    /// Merge a later 2xx propstat's properties: values already set win.
    fn absorb(&mut self, other: Props) {
        let kind = &mut self.resource_type;
        kind.collection |= other.resource_type.collection;
        kind.calendar |= other.resource_type.calendar;
        kind.subscribed |= other.resource_type.subscribed;
        kind.schedule_inbox |= other.resource_type.schedule_inbox;
        kind.schedule_outbox |= other.resource_type.schedule_outbox;
        self.writable |= other.writable;
        self.components.extend(other.components);
        self.reports.extend(other.reports);
        self.addresses.extend(other.addresses);

        let keep = |mine: &mut Option<String>, theirs: Option<String>| {
            if mine.is_none() {
                *mine = theirs;
            }
        };
        keep(&mut self.display_name, other.display_name);
        keep(&mut self.ctag, other.ctag);
        keep(&mut self.sync_token, other.sync_token);
        keep(&mut self.color, other.color);
        keep(&mut self.time_zone, other.time_zone);
        keep(&mut self.description, other.description);
        keep(
            &mut self.current_user_principal,
            other.current_user_principal,
        );
        keep(&mut self.calendar_home_set, other.calendar_home_set);
        keep(&mut self.schedule_inbox, other.schedule_inbox);
        keep(&mut self.schedule_outbox, other.schedule_outbox);
        keep(&mut self.etag, other.etag);
        keep(&mut self.calendar_data, other.calendar_data);
    }
}

/// Parse a `DAV:multistatus` document.
pub fn parse_multistatus(body: &[u8]) -> Result<MultiStatus, CalDavError> {
    let mut reader = NsReader::from_reader(body);
    let mut parser = Parser::default();
    loop {
        let (resolved, event) = reader
            .read_resolved_event()
            .map_err(|_| CalDavError::Unsupported)?;
        let namespace = Ns::of(&resolved);
        match event {
            Event::Start(start) => parser.open(namespace, &start)?,
            Event::Empty(start) => {
                parser.open(namespace, &start)?;
                parser.close()?;
            }
            Event::End(_) => parser.close()?,
            Event::Text(text) => {
                let text = text.decode().map_err(|_| CalDavError::Unsupported)?;
                parser.text(&text);
            }
            Event::CData(data) => {
                let data = data.into_inner();
                let text = std::str::from_utf8(&data).map_err(|_| CalDavError::Unsupported)?;
                parser.text(text);
            }
            Event::GeneralRef(reference) => {
                let resolved = resolve_reference(&reference)?;
                parser.text(&resolved);
            }
            // A DOCTYPE can declare entities; no CalDAV answer needs one.
            Event::DocType(_) => return Err(CalDavError::Unsupported),
            Event::Eof => break,
            _ => {}
        }
    }
    parser.finish()
}

/// A predefined entity or a character reference; anything else (a declared
/// entity) is refused, never expanded.
fn resolve_reference(reference: &BytesRef<'_>) -> Result<String, CalDavError> {
    let name = reference.decode().map_err(|_| CalDavError::Unsupported)?;
    let predefined = match &*name {
        "amp" => Some('&'),
        "lt" => Some('<'),
        "gt" => Some('>'),
        "quot" => Some('"'),
        "apos" => Some('\''),
        _ => None,
    };
    if let Some(character) = predefined {
        return Ok(character.to_string());
    }

    let code = match name.strip_prefix('#') {
        Some(number) => match number.strip_prefix(['x', 'X']) {
            Some(hex) => u32::from_str_radix(hex, 16).ok(),
            None => number.parse::<u32>().ok(),
        },
        None => None,
    };
    code.and_then(char::from_u32)
        .map(|character| character.to_string())
        .ok_or(CalDavError::Unsupported)
}

/// The namespaces the reader tells apart.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Ns {
    Dav,
    CalDav,
    CalendarServer,
    Apple,
    Other,
}

impl Ns {
    fn of(resolved: &ResolveResult<'_>) -> Self {
        let ResolveResult::Bound(namespace) = resolved else {
            return Self::Other;
        };
        let name: &[u8] = namespace.as_ref();
        if name == DAV {
            Self::Dav
        } else if name == CALDAV {
            Self::CalDav
        } else if name == CALENDARSERVER {
            Self::CalendarServer
        } else if name == APPLE {
            Self::Apple
        } else {
            Self::Other
        }
    }
}

/// The elements the reader acts on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tag {
    Multistatus,
    Response,
    Href,
    Status,
    Propstat,
    Prop,
    SyncToken,
    ResourceType,
    Collection,
    Calendar,
    Subscribed,
    ScheduleInbox,
    ScheduleOutbox,
    DisplayName,
    PrivilegeSet,
    Privilege,
    Write,
    WriteContent,
    All,
    ComponentSet,
    Comp,
    Ctag,
    ReportSet,
    SupportedReport,
    Report,
    Color,
    TimeZone,
    Description,
    Principal,
    HomeSet,
    AddressSet,
    InboxUrl,
    OutboxUrl,
    Etag,
    CalendarData,
    Other,
}

impl Tag {
    fn of(namespace: Ns, local: &[u8]) -> Self {
        match (namespace, local) {
            (Ns::Dav, b"multistatus") => Self::Multistatus,
            (Ns::Dav, b"response") => Self::Response,
            (Ns::Dav, b"href") => Self::Href,
            (Ns::Dav, b"status") => Self::Status,
            (Ns::Dav, b"propstat") => Self::Propstat,
            (Ns::Dav, b"prop") => Self::Prop,
            (Ns::Dav, b"sync-token") => Self::SyncToken,
            (Ns::Dav, b"resourcetype") => Self::ResourceType,
            (Ns::Dav, b"collection") => Self::Collection,
            (Ns::CalDav, b"calendar") => Self::Calendar,
            (Ns::CalendarServer, b"subscribed") => Self::Subscribed,
            (Ns::CalDav, b"schedule-inbox") => Self::ScheduleInbox,
            (Ns::CalDav, b"schedule-outbox") => Self::ScheduleOutbox,
            (Ns::Dav, b"displayname") => Self::DisplayName,
            (Ns::Dav, b"current-user-privilege-set") => Self::PrivilegeSet,
            (Ns::Dav, b"privilege") => Self::Privilege,
            (Ns::Dav, b"write") => Self::Write,
            (Ns::Dav, b"write-content") => Self::WriteContent,
            (Ns::Dav, b"all") => Self::All,
            (Ns::CalDav, b"supported-calendar-component-set") => Self::ComponentSet,
            (Ns::CalDav, b"comp") => Self::Comp,
            (Ns::CalendarServer, b"getctag") => Self::Ctag,
            (Ns::Dav, b"supported-report-set") => Self::ReportSet,
            (Ns::Dav, b"supported-report") => Self::SupportedReport,
            (Ns::Dav, b"report") => Self::Report,
            (Ns::Apple, b"calendar-color") => Self::Color,
            (Ns::CalDav, b"calendar-timezone") => Self::TimeZone,
            (Ns::CalDav, b"calendar-description") => Self::Description,
            (Ns::Dav, b"current-user-principal") => Self::Principal,
            (Ns::CalDav, b"calendar-home-set") => Self::HomeSet,
            (Ns::CalDav, b"calendar-user-address-set") => Self::AddressSet,
            (Ns::CalDav, b"schedule-inbox-URL") => Self::InboxUrl,
            (Ns::CalDav, b"schedule-outbox-URL") => Self::OutboxUrl,
            (Ns::Dav, b"getetag") => Self::Etag,
            (Ns::CalDav, b"calendar-data") => Self::CalendarData,
            _ => Self::Other,
        }
    }
}

/// Reader state: the open elements, the text of the innermost one, and the
/// response and propstat being read.
#[derive(Default)]
struct Parser {
    path: Vec<Tag>,
    seen_root: bool,
    text: String,
    document: MultiStatus,
    response: Option<DavResponse>,
    props: Props,
    propstat_status: Option<u16>,
}

impl Parser {
    fn open(&mut self, namespace: Ns, start: &BytesStart<'_>) -> Result<(), CalDavError> {
        if self.path.len() >= MAX_DEPTH {
            return Err(CalDavError::Unsupported);
        }
        let local = start.local_name();
        let tag = Tag::of(namespace, local.as_ref());
        let parent = self.path.last().copied();

        // Exactly one document element, and it must be DAV:multistatus.
        if parent.is_none() {
            if self.seen_root || tag != Tag::Multistatus {
                return Err(CalDavError::Unsupported);
            }
            self.seen_root = true;
        }

        match (tag, parent) {
            (Tag::Response, Some(Tag::Multistatus)) => {
                self.response = Some(DavResponse::default());
            }
            (Tag::Propstat, Some(Tag::Response)) => {
                self.props = Props::default();
                self.propstat_status = None;
            }
            (Tag::Collection, Some(Tag::ResourceType)) => {
                self.props.resource_type.collection = true;
            }
            (Tag::Calendar, Some(Tag::ResourceType)) => {
                self.props.resource_type.calendar = true;
            }
            (Tag::Subscribed, Some(Tag::ResourceType)) => {
                self.props.resource_type.subscribed = true;
            }
            (Tag::ScheduleInbox, Some(Tag::ResourceType)) => {
                self.props.resource_type.schedule_inbox = true;
            }
            (Tag::ScheduleOutbox, Some(Tag::ResourceType)) => {
                self.props.resource_type.schedule_outbox = true;
            }
            (Tag::Write | Tag::WriteContent | Tag::All, Some(Tag::Privilege)) => {
                self.props.writable = true;
            }
            (Tag::Comp, Some(Tag::ComponentSet)) => {
                for attribute in start.attributes() {
                    let attribute = attribute.map_err(|_| CalDavError::Unsupported)?;
                    if attribute.key.as_ref() == b"name" {
                        let name = std::str::from_utf8(&attribute.value)
                            .map_err(|_| CalDavError::Unsupported)?;
                        self.props.components.push(name.trim().to_ascii_uppercase());
                    }
                }
            }
            // A report element names its report by its one child.
            (_, Some(Tag::Report)) => {
                let name = String::from_utf8_lossy(local.as_ref()).to_ascii_lowercase();
                self.props.reports.push(name);
            }
            _ => {}
        }

        self.path.push(tag);
        self.text.clear();
        Ok(())
    }

    fn text(&mut self, text: &str) {
        if !self.path.is_empty() {
            self.text.push_str(text);
        }
    }

    fn close(&mut self) -> Result<(), CalDavError> {
        let tag = self.path.pop().ok_or(CalDavError::Unsupported)?;
        let parent = self.path.last().copied();
        let text = std::mem::take(&mut self.text);
        let value = non_empty(&text);

        match (tag, parent) {
            (Tag::Href, Some(Tag::Response)) => {
                if let Some(response) = self.response.as_mut()
                    && response.href.is_empty()
                {
                    response.href = value.unwrap_or_default();
                }
            }
            (Tag::Href, Some(Tag::Principal)) => self.props.current_user_principal = value,
            (Tag::Href, Some(Tag::HomeSet)) => {
                if self.props.calendar_home_set.is_none() {
                    self.props.calendar_home_set = value;
                }
            }
            (Tag::Href, Some(Tag::AddressSet)) => self.props.addresses.extend(value),
            (Tag::Href, Some(Tag::InboxUrl)) => self.props.schedule_inbox = value,
            (Tag::Href, Some(Tag::OutboxUrl)) => self.props.schedule_outbox = value,
            (Tag::Status, Some(Tag::Propstat)) => self.propstat_status = status_code(&text),
            (Tag::Status, Some(Tag::Response)) => {
                if let Some(response) = self.response.as_mut() {
                    response.status = status_code(&text);
                }
            }
            (Tag::SyncToken, Some(Tag::Multistatus)) => self.document.sync_token = value,
            (Tag::SyncToken, Some(Tag::Prop)) => self.props.sync_token = value,
            (Tag::DisplayName, Some(Tag::Prop)) => self.props.display_name = value,
            (Tag::Ctag, Some(Tag::Prop)) => self.props.ctag = value,
            (Tag::Color, Some(Tag::Prop)) => self.props.color = value,
            (Tag::TimeZone, Some(Tag::Prop)) => self.props.time_zone = time_zone_name(&text),
            (Tag::Description, Some(Tag::Prop)) => self.props.description = value,
            (Tag::Etag, Some(Tag::Prop)) => self.props.etag = value,
            // Indentation around the VCALENDAR would read as folded lines:
            // drop it and end the object with CRLF, as a GET returns it.
            (Tag::CalendarData, Some(Tag::Prop)) => {
                self.props.calendar_data = value.map(|data| data + "\r\n");
            }
            (Tag::Propstat, Some(Tag::Response)) => {
                let props = std::mem::take(&mut self.props);
                let found = self
                    .propstat_status
                    .is_some_and(|status| (200..300).contains(&status));
                if found && let Some(response) = self.response.as_mut() {
                    response.props.absorb(props);
                }
            }
            (Tag::Response, Some(Tag::Multistatus)) => {
                // A response without an href names nothing and is dropped.
                if let Some(response) = self.response.take()
                    && !response.href.is_empty()
                {
                    self.document.responses.push(response);
                }
            }
            _ => {}
        }
        Ok(())
    }

    fn finish(self) -> Result<MultiStatus, CalDavError> {
        if !self.seen_root || !self.path.is_empty() {
            return Err(CalDavError::Unsupported);
        }
        Ok(self.document)
    }
}

fn non_empty(text: &str) -> Option<String> {
    let trimmed = text.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// The code of an HTTP status line (`HTTP/1.1 200 OK`).
fn status_code(line: &str) -> Option<u16> {
    line.split_ascii_whitespace().nth(1)?.parse().ok()
}

/// The IANA zone a `calendar-timezone` VCALENDAR's first VTIMEZONE names.
fn time_zone_name(text: &str) -> Option<String> {
    let root = ical::parse(text.trim().as_bytes()).ok()?;
    let timezone = root.children("VTIMEZONE").next()?;
    let tzid = timezone.value("TZID")?;
    let zone = ZoneResolver::new(&root, None).resolve(tzid, Utc::now().year())?;
    Some(zone.name().to_owned())
}
