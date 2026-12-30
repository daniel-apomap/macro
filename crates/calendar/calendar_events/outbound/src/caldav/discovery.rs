//! Account discovery (plan §6.2): the principal, calendar home, addresses,
//! VEVENT collections and server capabilities, read without writing
//! anything.

use std::collections::HashSet;

use super::http::{CalDavAuth, CalDavError, CalDavHttp, MAX_DISCOVERY_BYTES, ServerOrigin};
use super::profiles;
use super::xml::{
    MultiStatus, PROPFIND_COLLECTIONS, PROPFIND_PRINCIPAL, PROPFIND_PRINCIPAL_DETAILS, Props,
};
use calendar_events_core::caldav::{
    CalDavAccountFacts, CalDavCollectionFacts, CalDavServerFeatures,
};
use calendar_events_core::calendar_color::CalendarColor;

#[cfg(test)]
mod test;

/// Where discovery starts on an origin without a profile.
const WELL_KNOWN_PATH: &str = "/.well-known/caldav";
const MAILTO: &str = "mailto:";

/// Why discovery failed, as the internal account route reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum DiscoveryError {
    /// The provider rejected the credentials (401).
    #[error("CalDAV credentials rejected")]
    Rejected,
    /// The provider timed out, throttled, failed or could not be reached.
    #[error("CalDAV server unreachable")]
    Unreachable,
    /// The configured collection is not among the account's writable
    /// VEVENT collections.
    #[error("CalDAV collection not writable")]
    NotWritable,
    /// The provider refused (403 or another client error), redirected
    /// elsewhere, or answered something discovery cannot read.
    #[error("CalDAV discovery refused")]
    Refused,
}

impl DiscoveryError {
    /// The internal route's `422` code. A refusal reads as rejected
    /// credentials: both mean the administrator must check the account.
    pub fn code(self) -> &'static str {
        match self {
            Self::Rejected | Self::Refused => "caldav_rejected",
            Self::Unreachable => "caldav_unreachable",
            Self::NotWritable => "caldav_not_writable",
        }
    }
}

impl From<CalDavError> for DiscoveryError {
    fn from(error: CalDavError) -> Self {
        match error {
            CalDavError::Unauthorized => Self::Rejected,
            CalDavError::Transient | CalDavError::Throttled(_) => Self::Unreachable,
            CalDavError::Address
            | CalDavError::Forbidden
            | CalDavError::CollectionGone
            | CalDavError::Missing
            | CalDavError::Conflict
            | CalDavError::SyncTokenExpired
            | CalDavError::Redirect(_)
            | CalDavError::Unsupported
            | CalDavError::Refused => Self::Refused,
        }
    }
}

/// Discover the account on `server` whose administrator chose
/// `configured_collection` (a URL on `server` or a path).
pub async fn discover(
    http: &CalDavHttp,
    server: &ServerOrigin,
    auth: &CalDavAuth,
    configured_collection: &str,
) -> Result<CalDavAccountFacts, DiscoveryError> {
    let primary = directory(server, configured_collection).map_err(|_| DiscoveryError::Refused)?;
    let profile = profiles::profile_for_origin(server.as_str());
    let well_known = profile.map_or(WELL_KNOWN_PATH, |profile| profile.well_known_path);

    // Principal: home, addresses and schedule boxes.
    let principal = find_principal(http, server, auth, well_known, &primary).await?;
    let listing = http
        .propfind(
            server,
            auth,
            &principal,
            "0",
            PROPFIND_PRINCIPAL_DETAILS.as_bytes().to_vec(),
            MAX_DISCOVERY_BYTES,
        )
        .await?;
    let principal_props = own_props(listing, server, &principal);
    let home = principal_props
        .calendar_home_set
        .as_deref()
        .and_then(|href| directory(server, href).ok())
        .ok_or(DiscoveryError::Refused)?;
    let addresses = addresses(&principal_props.addresses);
    let schedule_boxes: Vec<String> = [
        principal_props.schedule_inbox.as_deref(),
        principal_props.schedule_outbox.as_deref(),
    ]
    .into_iter()
    .flatten()
    .filter_map(|href| directory(server, href).ok())
    .collect();
    let schedule_outbox = principal_props
        .schedule_outbox
        .as_deref()
        .is_some_and(|href| directory(server, href).is_ok());

    // The home's VEVENT collections.
    let listing = http
        .propfind(
            server,
            auth,
            &home,
            "1",
            PROPFIND_COLLECTIONS.as_bytes().to_vec(),
            MAX_DISCOVERY_BYTES,
        )
        .await?;
    let mut collections: Vec<CalDavCollectionFacts> = Vec::new();
    let mut primary_reports: Option<Vec<String>> = None;
    for response in listing.responses {
        let Ok(path) = directory(server, &response.href) else {
            continue;
        };
        if path == home || collections.iter().any(|known| known.path == path) {
            continue;
        }
        let Some(facts) = collection_facts(&path, &response.props, &home, &schedule_boxes) else {
            continue;
        };
        if path == primary {
            primary_reports = Some(response.props.reports.clone());
        }
        collections.push(facts);
    }

    // A collection outside the home (such as a group calendar) is read on
    // its own; a missing one is not writable.
    if primary_reports.is_none() {
        let listing = match http
            .propfind(
                server,
                auth,
                &primary,
                "0",
                PROPFIND_COLLECTIONS.as_bytes().to_vec(),
                MAX_DISCOVERY_BYTES,
            )
            .await
        {
            Ok(listing) => listing,
            Err(CalDavError::CollectionGone) => return Err(DiscoveryError::NotWritable),
            Err(error) => return Err(error.into()),
        };
        let props = own_props(listing, server, &primary);
        if let Some(facts) = collection_facts(&primary, &props, &home, &schedule_boxes) {
            primary_reports = Some(props.reports);
            collections.push(facts);
        }
    }

    let Some(primary_facts) = collections
        .iter()
        .find(|collection| collection.path == primary && collection.writable)
    else {
        return Err(DiscoveryError::NotWritable);
    };
    let primary_has_ctag = primary_facts.ctag.is_some();

    // A server that does not answer OPTIONS advertises nothing.
    let compliance = match http.options(server, auth, &primary).await {
        Ok(tokens) => tokens,
        Err(CalDavError::Refused | CalDavError::Forbidden) => Vec::new(),
        Err(error) => return Err(error.into()),
    };

    let reports = primary_reports.unwrap_or_default();
    let detected = CalDavServerFeatures {
        sync_collection: reports.iter().any(|report| report == "sync-collection"),
        multiget: reports.iter().any(|report| report == "calendar-multiget"),
        ctag: primary_has_ctag,
        auto_schedule: compliance
            .iter()
            .any(|token| token == "calendar-auto-schedule"),
        schedule_outbox,
        trusts_query_filters: true,
        stable_put_href: true,
    };
    let features = match profile {
        Some(profile) => profile.restrict(detected),
        None => detected,
    };

    Ok(CalDavAccountFacts {
        principal_path: principal,
        calendar_home_path: home,
        addresses,
        collections,
        features,
    })
}

/// The principal from the well-known address (following one same-origin
/// redirect), else from the configured collection.
async fn find_principal(
    http: &CalDavHttp,
    server: &ServerOrigin,
    auth: &CalDavAuth,
    well_known: &str,
    primary: &str,
) -> Result<String, DiscoveryError> {
    let mut path = well_known.to_owned();
    let mut redirected = false;
    loop {
        let answer = http
            .propfind(
                server,
                auth,
                &path,
                "0",
                PROPFIND_PRINCIPAL.as_bytes().to_vec(),
                MAX_DISCOVERY_BYTES,
            )
            .await;
        match answer {
            Ok(listing) => {
                if let Some(principal) = principal_in(&listing, server) {
                    return Ok(principal);
                }
                break;
            }
            // Only a same-origin location is followed, and only once; a
            // second redirect is refused below.
            Err(CalDavError::Redirect(Some(location))) if !redirected => {
                path = server
                    .path_of(&location)
                    .map_err(|_| DiscoveryError::Refused)?;
                redirected = true;
            }
            // No well-known support: the collection names its principal.
            Err(CalDavError::CollectionGone | CalDavError::Refused) => break,
            Err(error) => return Err(error.into()),
        }
    }

    let listing = http
        .propfind(
            server,
            auth,
            primary,
            "0",
            PROPFIND_PRINCIPAL.as_bytes().to_vec(),
            MAX_DISCOVERY_BYTES,
        )
        .await?;
    principal_in(&listing, server).ok_or(DiscoveryError::Refused)
}

fn principal_in(listing: &MultiStatus, server: &ServerOrigin) -> Option<String> {
    listing
        .responses
        .iter()
        .find_map(|response| response.props.current_user_principal.as_deref())
        .and_then(|href| server.path_of(href).ok())
}

/// The properties of the response for `path`, or of the only response.
fn own_props(listing: MultiStatus, server: &ServerOrigin, path: &str) -> Props {
    let wanted = slashed(path);
    let mut responses = listing.responses;
    let position = responses
        .iter()
        .position(|response| directory(server, &response.href).is_ok_and(|found| found == wanted));
    match position {
        Some(index) => responses
            .into_iter()
            .nth(index)
            .map(|response| response.props)
            .unwrap_or_default(),
        None if responses.len() == 1 => responses
            .pop()
            .map(|response| response.props)
            .unwrap_or_default(),
        None => Props::default(),
    }
}

/// A calendar collection's facts, or `None` when it is not a VEVENT
/// calendar (a schedule box, a task list, or not a calendar at all).
fn collection_facts(
    path: &str,
    props: &Props,
    home: &str,
    schedule_boxes: &[String],
) -> Option<CalDavCollectionFacts> {
    let kind = props.resource_type;
    let schedule_box = kind.schedule_inbox
        || kind.schedule_outbox
        || schedule_boxes.iter().any(|schedule| schedule == path);
    if !kind.calendar || schedule_box {
        return None;
    }
    let has_events = props.components.is_empty()
        || props
            .components
            .iter()
            .any(|component| component == "VEVENT");
    if !has_events {
        return None;
    }

    Some(CalDavCollectionFacts {
        path: path.to_owned(),
        name: props
            .display_name
            .clone()
            .unwrap_or_else(|| last_segment(path)),
        description: props.description.clone(),
        color: props.color.as_deref().and_then(color),
        time_zone: props.time_zone.clone(),
        writable: props.writable,
        in_home: path.starts_with(home) && path != home,
        subscription: kind.subscribed,
        ctag: props.ctag.clone(),
        sync_token: props.sync_token.clone(),
    })
}

/// A path on `server` ending in `/`, from an href or path.
fn directory(server: &ServerOrigin, href: &str) -> Result<String, CalDavError> {
    Ok(slashed(&server.path_of(href)?))
}

fn slashed(path: &str) -> String {
    if path.ends_with('/') {
        path.to_owned()
    } else {
        format!("{path}/")
    }
}

fn last_segment(path: &str) -> String {
    path.trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default()
        .to_owned()
}

/// Apple `calendar-color` (`#rrggbb` or `#rrggbbaa`) as lowercase `#rrggbb`.
fn color(value: &str) -> Option<String> {
    let value = value.trim();
    let alpha = value.get(7..)?;
    let alpha_ok = alpha.is_empty()
        || (alpha.len() == 2 && alpha.bytes().all(|byte| byte.is_ascii_hexdigit()));
    if !alpha_ok {
        return None;
    }
    let color = CalendarColor::parse(value.get(..7)?).ok()?;
    Some(color.as_str().to_owned())
}

/// `calendar-user-address-set` mail addresses: `mailto:` stripped,
/// lower-cased, deduplicated, other URIs dropped.
fn addresses(hrefs: &[String]) -> Vec<String> {
    let mut seen = HashSet::new();
    let mut addresses = Vec::new();
    for href in hrefs {
        let href = href.trim();
        let is_mailto = href
            .get(..MAILTO.len())
            .is_some_and(|scheme| scheme.eq_ignore_ascii_case(MAILTO));
        let Some(address) = href.get(MAILTO.len()..).filter(|_| is_mailto) else {
            continue;
        };
        let address = address.trim().to_lowercase();
        if address.contains('@') && seen.insert(address.clone()) {
            addresses.push(address);
        }
    }
    addresses
}
