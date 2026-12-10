//! The removable provider profile table (plan §6.5). A profile is data only:
//! it may restrict the generic CalDAV path detected at link time, never add
//! a code path. An origin without a profile (such as the local lab) uses the
//! generic path with its detected features.
//!
//! Adding a provider is one entry here plus the provider verification
//! checklist run with a throwaway account. Removing one deletes, together:
//!
//! 1. its entry in [`PROFILES`];
//! 2. its allowlist entry in `services/workspace-auth/employee-connections.mjs`;
//! 3. its hosts in the egress policies;
//! 4. its web `PROVIDERS` entry,
//!
//! and its provider tests. A test asserts every provider id appears in all
//! four places or none.

use reqwest::Url;

use calendar_events_core::caldav::{CalDavServerFeatures, SchedulingMode};

#[cfg(test)]
mod test;

/// One provider's restrictions of the generic CalDAV path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ProviderProfile {
    /// The provider id the administrator chooses.
    pub id: &'static str,
    /// The CalDAV host (`https`, default port).
    pub host: &'static str,
    /// Where discovery starts.
    pub well_known_path: &'static str,
    /// The personal calendar's path under the calendar home, when the
    /// provider has a fixed one.
    pub personal_calendar: Option<&'static str>,
    /// Who delivers invitations, when the provider's behavior is known.
    pub scheduling: Option<SchedulingMode>,
    /// Whether server-side `calendar-query` filters are honored.
    pub trusts_query_filters: bool,
    /// Whether a PUT's href is where the resource is stored.
    pub stable_put_href: bool,
}

impl ProviderProfile {
    /// `features` with this provider's restrictions applied: a profile can
    /// only turn a detected capability off.
    pub fn restrict(&self, features: CalDavServerFeatures) -> CalDavServerFeatures {
        CalDavServerFeatures {
            trusts_query_filters: features.trusts_query_filters && self.trusts_query_filters,
            stable_put_href: features.stable_put_href && self.stable_put_href,
            ..features
        }
    }
}

/// Every supported provider.
pub const PROFILES: &[ProviderProfile] = &[
    // Ignores calendar-query UID filters and stores a PUT under its own
    // href (write tests of 2026-12-07); sends invitations itself.
    ProviderProfile {
        id: "zoho-eu",
        host: "calendar.zoho.eu",
        well_known_path: "/.well-known/caldav",
        personal_calendar: Some("events/"),
        scheduling: Some(SchedulingMode::Server),
        trusts_query_filters: false,
        stable_put_href: false,
    },
    // Stores a PUT under its href; sent no invitation for a CalDAV PUT in
    // the write tests, so Macro delivers them.
    ProviderProfile {
        id: "mailbox-org",
        host: "dav.mailbox.org",
        well_known_path: "/.well-known/caldav",
        personal_calendar: None,
        scheduling: Some(SchedulingMode::Client),
        trusts_query_filters: true,
        stable_put_href: true,
    },
];

/// The profile with `id`.
pub fn profile(id: &str) -> Option<&'static ProviderProfile> {
    PROFILES.iter().find(|profile| profile.id == id)
}

/// The profile for an `https://host` origin; `None` for any other origin.
pub fn profile_for_origin(origin: &str) -> Option<&'static ProviderProfile> {
    let url = Url::parse(origin).ok()?;
    if url.scheme() != "https" || url.port().is_some() {
        return None;
    }
    let host = url.host_str()?;
    PROFILES
        .iter()
        .find(|profile| profile.host.eq_ignore_ascii_case(host))
}
