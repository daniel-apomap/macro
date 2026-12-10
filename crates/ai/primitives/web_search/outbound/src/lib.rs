#![deny(missing_docs)]
//! Part of `web_search`: the outbound adapters behind the core's ports: storage, queues and external clients.
//!
//! Vendor adapters.

/// Self-hosted vendor: Mistral's web search connector.
pub mod mistral;
pub mod tavily;
