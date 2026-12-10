//! Admission for irreversible mutations that depend on background cleanup.

use std::fmt::{self, Display, Formatter};

/// Whether the host can process the cleanup work left by a permanent delete.
#[derive(Clone, Copy, Debug)]
pub enum PermanentDeletionAvailability {
    /// The host has a cleanup backend.
    Available,
    /// The host has no cleanup backend. Do not remove metadata.
    Unavailable,
}

impl PermanentDeletionAvailability {
    /// Refuse the operation before changing any data when cleanup is unavailable.
    pub fn require(self) -> Result<(), PermanentDeletionUnavailable> {
        match self {
            Self::Available => Ok(()),
            Self::Unavailable => Err(PermanentDeletionUnavailable),
        }
    }
}

/// The host cannot take responsibility for permanent cleanup.
#[derive(Debug)]
pub struct PermanentDeletionUnavailable;

impl Display for PermanentDeletionUnavailable {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        f.write_str("permanent deletion is not available on this host")
    }
}

impl std::error::Error for PermanentDeletionUnavailable {}
