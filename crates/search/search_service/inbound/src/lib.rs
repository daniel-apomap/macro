//! Part of `search_service`: the inbound adapters: HTTP routes, AI tools, workers and listeners that drive the core.

pub mod api;
// Self-hosted PostgreSQL search (selected when the state has no OpenSearch
// client): its use cases and their Postgres reads, private to this crate.
mod domain;
mod outbound;

pub use outbound::postgres::PrivateDriveSearchStore;
