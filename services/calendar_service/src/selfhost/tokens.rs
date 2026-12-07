//! Credentials for CalDAV requests: the `Authorization` value is minted per
//! request from the sealed password and never cached (plan §5.4).

use std::sync::Arc;

use calendar_events::domain::caldav::{CalDavCredentialRepository, CredentialState};
use calendar_events::domain::models::{CalendarLinkTokenIdentity, CalendarProvider};
use calendar_events::domain::ports::{CalendarAccessTokenProvider, CalendarTokenError};
use calendar_events::outbound::pg::PgCalendarRepository;
use sealed_credentials::SealedCipher;

use super::{CREDENTIAL_PURPOSE, basic_header};
use crate::calendar_tokens::CalendarTokenProviderAdapter;

/// Mints `Basic` values for CalDAV accounts at the binding's credential
/// generation; a replaced or rejected credential needs reauthorization.
#[derive(Clone)]
pub struct CalDavCredentialTokens {
    repository: PgCalendarRepository,
    cipher: Arc<SealedCipher>,
}

impl CalDavCredentialTokens {
    /// Compose the provider.
    pub fn new(repository: PgCalendarRepository, cipher: Arc<SealedCipher>) -> Self {
        Self { repository, cipher }
    }
}

impl CalendarAccessTokenProvider for CalDavCredentialTokens {
    async fn fetch_access_token(
        &self,
        identity: &CalendarLinkTokenIdentity,
    ) -> Result<String, CalendarTokenError> {
        let binding = identity.binding.ok_or_else(|| {
            CalendarTokenError::ReauthRequired("CalDAV binding is missing".into())
        })?;
        let stored = self
            .repository
            .caldav_credential(binding.link_id)
            .await
            .map_err(|_| CalendarTokenError::Transient("CalDAV credential unavailable".into()))?
            .ok_or_else(|| {
                CalendarTokenError::ReauthRequired("CalDAV credential is missing".into())
            })?;
        if stored.generation != binding.grant_generation
            || stored.state == CredentialState::Rejected
        {
            return Err(CalendarTokenError::ReauthRequired(
                "CalDAV credential was replaced or rejected".into(),
            ));
        }
        // A key mismatch is a configuration incident, never one user's
        // damaged credential: retry rather than ask for reauthorization.
        let password = self
            .cipher
            .open(
                CREDENTIAL_PURPOSE,
                binding.link_id,
                &stored.user_id,
                &stored.password_ciphertext,
                stored.key_id,
            )
            .map_err(|_| CalendarTokenError::Transient("CalDAV credential does not open".into()))?;
        let password = std::str::from_utf8(&password)
            .map_err(|_| CalendarTokenError::Transient("CalDAV credential does not open".into()))?;
        Ok(basic_header(&stored.username, password))
    }
}

/// Upstream tokens for Google and Outlook, CalDAV tokens for CalDAV.
#[derive(Clone)]
pub struct SelfHostCalendarTokens {
    caldav: Option<CalDavCredentialTokens>,
    upstream: CalendarTokenProviderAdapter,
}

impl SelfHostCalendarTokens {
    /// Compose; `caldav` is `None` when CalDAV is not configured.
    pub fn new(
        caldav: Option<CalDavCredentialTokens>,
        upstream: CalendarTokenProviderAdapter,
    ) -> Self {
        Self { caldav, upstream }
    }
}

impl CalendarAccessTokenProvider for SelfHostCalendarTokens {
    async fn fetch_access_token(
        &self,
        identity: &CalendarLinkTokenIdentity,
    ) -> Result<String, CalendarTokenError> {
        if identity.provider != CalendarProvider::CalDav {
            return self.upstream.fetch_access_token(identity).await;
        }
        match &self.caldav {
            Some(caldav) => caldav.fetch_access_token(identity).await,
            None => Err(CalendarTokenError::ReauthRequired(
                "CalDAV is not configured".into(),
            )),
        }
    }
}
