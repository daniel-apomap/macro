//! CalDAV (RFC 4791, 6578, 6638) adapters for administrator-managed calendar
//! accounts. The transport never discovers credentials or picks a calendar on
//! a user's behalf: callers supply the account's origin and credentials.

/// WebDAV transport: origin allowlist, addressing, limits and statuses.
pub mod http;
