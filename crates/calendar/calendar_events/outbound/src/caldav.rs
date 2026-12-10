//! CalDAV (RFC 4791, 6578, 6638) adapters for administrator-managed calendar
//! accounts. The transport never discovers credentials or picks a calendar on
//! a user's behalf: callers supply the account's origin and credentials.
//!
//! The client is generic CalDAV with capabilities detected at link time
//! ([`discovery`]); provider differences live only in the removable
//! [`profiles`] table, which may restrict that path but never add one.
//! Overwrites and deletes take an [`http::ResourceRef`], which only a
//! UID-matched read builds.

/// Macro's calendar writes and received-iTIP application.
pub mod client;
/// Account discovery: principal, home, collections and capabilities.
pub mod discovery;
/// WebDAV transport: origin allowlist, addressing, limits and statuses.
pub mod http;
/// Per-provider restrictions of the generic path.
pub mod profiles;
/// The sync side's [`calendar_events_core::caldav::CalDavCalendarReader`].
pub mod reader;
/// Request bodies and `multistatus` parsing.
pub mod xml;
