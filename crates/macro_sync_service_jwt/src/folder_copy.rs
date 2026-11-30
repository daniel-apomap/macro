//! A purpose-bound permit for staging one private Markdown folder-copy seed.

use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

const ISSUER: &str = "private-folder-copy";
const TTL_SECONDS: u64 = 60;

/// Proof that DSS admitted this exact copy request. It is not an editor grant.
pub struct FolderCopyPermit(crate::DocumentPermissionToken);

impl FolderCopyPermit {
    /// Borrow the permit for the private staging request.
    pub fn as_str(&self) -> &str {
        self.0.as_str()
    }
}

/// IDs must be checked against live metadata by the receiving room service.
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CopyBinding {
    /// Canonical signed-in user's ID.
    pub caller: String,
    /// Source folder tree's root.
    pub root: String,
    /// Source note.
    pub source: String,
    /// Source note's filing destination at admission.
    pub source_folder: String,
    /// New, not-yet-published note.
    pub destination: String,
    /// Server-assigned ID for the enclosing folder copy.
    pub copy: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Claims {
    iss: String,
    exp: u64,
    binding: CopyBinding,
}

fn now() -> Option<u64> {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .map(|d| d.as_secs())
}

/// Mint a short-lived request for the private room listener, never a browser.
pub fn issue(binding: CopyBinding, key: &str) -> Option<FolderCopyPermit> {
    crate::encode(
        &Claims {
            iss: ISSUER.into(),
            exp: now()?.checked_add(TTL_SECONDS)?,
            binding,
        },
        key,
    )
    .ok()
    .map(FolderCopyPermit)
}

/// Return the exact bound IDs and deadline. Do not apply JWT clock leeway.
pub fn verify(token: &str, key: &str) -> Option<(CopyBinding, u64)> {
    let now = now()?;
    let claims = crate::decode::<Claims>(token, key).ok()?;
    (claims.iss == ISSUER && now < claims.exp && claims.exp <= now.checked_add(TTL_SECONDS)?)
        .then_some((claims.binding, claims.exp))
}

#[cfg(test)]
mod test;
