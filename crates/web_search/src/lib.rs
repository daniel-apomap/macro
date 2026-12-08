//! Web search and page fetch for agents and the SDK, behind a vendor port.
//!
//! The domain admits each request against the caller's AI allowance and meters
//! the vendor's credits to them. [`outbound::tavily`] is the upstream vendor;
//! self-hosted deployments use [`outbound::mistral`].
#![deny(missing_docs)]

pub mod domain;
pub mod inbound;
pub mod outbound;
