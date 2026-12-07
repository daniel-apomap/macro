//! Fork: calendar_service for self-hosted installations: administrator-
//! managed CalDAV calendars, Postgres instead of SQS, and credentials sealed
//! with a cluster-held key. Every setting defaults to upstream behavior
//! (`crate::config`); this module only adds composition and routes.

use std::collections::HashMap;
use std::sync::Arc;

use calendar_events::domain::caldav::{
    CalDavCredentialRepository, ConfiguredScheduling, NewCredential, SchedulingMode,
    scheduling_mode,
};
use calendar_events::outbound::caldav::{
    discovery::{self, DiscoveryError},
    http::{CalDavAuth, CalDavHttp},
    profiles,
};
use calendar_events::outbound::pg::PgCalendarRepository;
use rootcause::Report;
use sealed_credentials::SealedCipher;
use uuid::Uuid;
use zeroize::Zeroizing;

/// Scheduling mail (I4) and received iTIP (I5).
pub mod itip;
/// Internal and user routes for CalDAV accounts.
pub mod routes;
/// Credential minting for CalDAV requests.
pub mod tokens;

#[cfg(test)]
mod test;

/// Purpose bound into every sealed CalDAV password.
pub const CREDENTIAL_PURPOSE: &str = "caldav-credentials-v1";

/// Transport for the calendar's queues.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QueueBackend {
    /// Amazon SQS (upstream).
    Sqs,
    /// `workspace_queue` in MacroDB; Google's SQS-backed sync is not run.
    Postgres,
}

/// The providers a task composes (`CALENDAR_PROVIDERS`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct CalendarProviderSet {
    /// Google Calendar.
    pub google: bool,
    /// Microsoft Outlook.
    pub outlook: bool,
    /// CalDAV.
    pub caldav: bool,
}

impl CalendarProviderSet {
    /// Parse a comma-separated list; unknown names are ignored.
    pub fn parse(list: &str) -> Self {
        let mut set = Self::default();
        for name in list.split(',').map(|name| name.trim().to_ascii_lowercase()) {
            match name.as_str() {
                "google" => set.google = true,
                "outlook" => set.outlook = true,
                "caldav" => set.caldav = true,
                _ => {}
            }
        }
        set
    }
}

/// Parse `CALDAV_SCHEDULING_MODES` (`https://host=server,https://x=auto`).
pub fn scheduling_overrides(list: &str) -> HashMap<String, ConfiguredScheduling> {
    list.split(',')
        .filter_map(|entry| entry.trim().rsplit_once('='))
        .filter_map(|(origin, mode)| {
            let mode = match mode.trim().to_ascii_lowercase().as_str() {
                "server" => ConfiguredScheduling::Fixed(SchedulingMode::Server),
                "client" => ConfiguredScheduling::Fixed(SchedulingMode::Client),
                "auto" => ConfiguredScheduling::Auto,
                _ => return None,
            };
            Some((origin.trim().trim_end_matches('/').to_string(), mode))
        })
        .collect()
}

/// The administrator's request to store an account's calendar login.
#[derive(Clone, serde::Deserialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalDavAccountRequest {
    /// `macro|<address>`: must own the link.
    pub user_id: String,
    /// The provider profile (`zoho-eu`, `mailbox-org`).
    pub provider: String,
    /// Calendar login.
    pub username: String,
    /// Calendar app password; never logged or echoed.
    pub password: String,
    /// The calendar collection URL the administrator's form resolved.
    pub collection_url: String,
}

impl std::fmt::Debug for CalDavAccountRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("CalDavAccountRequest")
            .field("provider", &self.provider)
            .finish_non_exhaustive()
    }
}

/// Why an account was not stored; each maps to a fixed route code.
#[derive(Debug, thiserror::Error)]
pub enum RegisterError {
    /// The provider refused the login.
    #[error("caldav_rejected")]
    Rejected,
    /// The provider could not be reached.
    #[error("caldav_unreachable")]
    Unreachable,
    /// The collection is not a writable VEVENT collection of the account.
    #[error("caldav_not_writable")]
    NotWritable,
    /// The collection's origin is not allowed.
    #[error("caldav_origin")]
    Origin,
    /// The provider is not one this installation serves.
    #[error("caldav_provider")]
    Provider,
    /// The link is not the user's active IMAP inbox.
    #[error("link_missing")]
    LinkMissing,
    /// CalDAV is not configured in this task.
    #[error("caldav_disabled")]
    Disabled,
    /// Storage or sealing failed.
    #[error("internal")]
    Internal(Report),
}

/// The stored account, as the internal route answers.
#[derive(Debug, serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct Registered {
    /// Credential generation.
    pub generation: i64,
    /// Always `valid` after a store.
    pub state: &'static str,
    /// Resolved scheduling mode (`server` or `client`).
    pub scheduling_mode: &'static str,
}

/// Administrator-managed CalDAV accounts.
pub struct CalDavAccounts {
    http: CalDavHttp,
    repository: PgCalendarRepository,
    cipher: Option<Arc<SealedCipher>>,
    schedulings: HashMap<String, ConfiguredScheduling>,
    /// Allow origins without a provider profile (the local lab only).
    allow_unprofiled: bool,
}

impl CalDavAccounts {
    /// Compose the service.
    pub fn new(
        http: CalDavHttp,
        repository: PgCalendarRepository,
        cipher: Option<Arc<SealedCipher>>,
        schedulings: HashMap<String, ConfiguredScheduling>,
        allow_unprofiled: bool,
    ) -> Self {
        Self {
            http,
            repository,
            cipher,
            schedulings,
            allow_unprofiled,
        }
    }

    /// Verify a login against the provider and store it sealed (plan §5.1).
    pub(crate) async fn register(
        &self,
        link_id: Uuid,
        request: CalDavAccountRequest,
    ) -> Result<Registered, RegisterError> {
        let cipher = self.cipher.as_ref().ok_or(RegisterError::Disabled)?;
        if self.http.origins().is_empty() {
            return Err(RegisterError::Disabled);
        }
        let server = self
            .http
            .origins()
            .server_of(&request.collection_url)
            .map_err(|_| RegisterError::Origin)?;
        let profile = profiles::profile(&request.provider);
        match profile {
            Some(profile) if !server.as_str().ends_with(&format!("//{}", profile.host)) => {
                return Err(RegisterError::Origin);
            }
            None if !self.allow_unprofiled => return Err(RegisterError::Provider),
            _ => {}
        }
        let collection = server
            .path_of(&request.collection_url)
            .map_err(|_| RegisterError::Origin)?;

        let link = self
            .repository
            .managed_link(link_id)
            .await
            .map_err(RegisterError::Internal)?
            .filter(|link| link.active_imap && link.user_id == request.user_id)
            .ok_or(RegisterError::LinkMissing)?;

        let header = Zeroizing::new(basic_header(&request.username, &request.password));
        let auth = CalDavAuth::from_header(&header).map_err(|_| RegisterError::Rejected)?;
        let facts = discovery::discover(&self.http, &server, &auth, &collection)
            .await
            .map_err(|error| match error {
                DiscoveryError::Rejected => RegisterError::Rejected,
                DiscoveryError::Unreachable => RegisterError::Unreachable,
                DiscoveryError::NotWritable => RegisterError::NotWritable,
                DiscoveryError::Refused => RegisterError::Rejected,
            })?;
        let primary = facts
            .collections
            .iter()
            .find(|candidate| {
                candidate.path == collection || collection.starts_with(&candidate.path)
            })
            .map(|candidate| candidate.path.clone())
            .ok_or(RegisterError::NotWritable)?;

        // A re-save of the same login, password and collection changes
        // nothing, so a retried save does not restart the sync.
        let stored = self
            .repository
            .caldav_credential(link_id)
            .await
            .map_err(RegisterError::Internal)?;
        let unchanged = stored.as_ref().is_some_and(|stored| {
            stored.username == request.username
                && stored.primary_collection_path == primary
                && stored.user_id == link.user_id
                && cipher
                    .open(
                        CREDENTIAL_PURPOSE,
                        link_id,
                        &stored.user_id,
                        &stored.password_ciphertext,
                        stored.key_id,
                    )
                    .is_ok_and(|password| password.as_slice() == request.password.as_bytes())
        });

        let configured = self.schedulings.get(server.as_str()).copied().or_else(|| {
            profile
                .and_then(|profile| profile.scheduling)
                .map(ConfiguredScheduling::Fixed)
        });
        let mode = scheduling_mode(configured, &facts.features);
        let sealed = cipher
            .seal(
                CREDENTIAL_PURPOSE,
                link_id,
                &link.user_id,
                request.password.as_bytes(),
            )
            .map_err(|error| RegisterError::Internal(rootcause::report!(error).into()))?;
        let stored = self
            .repository
            .store_caldav_credential(
                NewCredential {
                    link_id,
                    user_id: link.user_id,
                    provider: request.provider,
                    server_origin: server.as_str().to_string(),
                    username: request.username,
                    password_ciphertext: sealed.bytes,
                    key_id: sealed.key_id,
                    facts,
                    primary_collection_path: primary,
                    scheduling_mode: mode,
                },
                unchanged,
            )
            .await
            .map_err(RegisterError::Internal)?
            .ok_or(RegisterError::LinkMissing)?;
        Ok(Registered {
            generation: stored.generation,
            state: "valid",
            scheduling_mode: mode.as_str(),
        })
    }

    /// Forget an account's calendar login (plan §5.1 step 3).
    pub(crate) async fn remove(&self, link_id: Uuid) -> Result<bool, Report> {
        self.repository.remove_caldav_credential(link_id).await
    }

    /// Re-seal every credential sealed with a key other than the current
    /// one (`--reseal-caldav-credentials`). Returns how many were re-sealed.
    pub async fn reseal(&self) -> Result<usize, Report> {
        let Some(cipher) = &self.cipher else {
            return Ok(0);
        };
        let mut resealed = 0;
        for link_id in self
            .repository
            .caldav_credentials_to_reseal(cipher.current_key_id())
            .await?
        {
            let Some(stored) = self.repository.caldav_credential(link_id).await? else {
                continue;
            };
            let password = cipher
                .open(
                    CREDENTIAL_PURPOSE,
                    link_id,
                    &stored.user_id,
                    &stored.password_ciphertext,
                    stored.key_id,
                )
                .map_err(|error| rootcause::report!(error))?;
            let sealed = cipher
                .seal(CREDENTIAL_PURPOSE, link_id, &stored.user_id, &password)
                .map_err(|error| rootcause::report!(error))?;
            if self
                .repository
                .reseal_caldav_credential(link_id, stored.generation, sealed.bytes, sealed.key_id)
                .await?
            {
                resealed += 1;
            }
        }
        Ok(resealed)
    }

    /// The repository, for status reads.
    pub(crate) fn repository(&self) -> &PgCalendarRepository {
        &self.repository
    }
}

/// `Basic base64(user:password)`.
pub fn basic_header(username: &str, password: &str) -> String {
    use base64::Engine;
    let credentials = Zeroizing::new(format!("{username}:{password}"));
    format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(credentials.as_bytes())
    )
}

/// How often the change-log retention runs without the Google outbox loop.
const RETENTION_INTERVAL: std::time::Duration = std::time::Duration::from_secs(3600);
/// How often the CalDAV sync logs its queue depth.
const QUEUE_DEPTH_INTERVAL: std::time::Duration = std::time::Duration::from_secs(60);

/// The change-log retention alone, for tasks without the Google outbox loop
/// (which otherwise runs it).
pub fn run_retention<P>(
    retention: calendar_events::domain::changes::CalendarChangeLogRetention<P>,
    cancellation: tokio_util::sync::CancellationToken,
) -> impl Future<Output = ()>
where
    P: calendar_events::domain::changes::CalendarChangeLogPruner,
{
    async move {
        let mut tick = tokio::time::interval(RETENTION_INTERVAL);
        loop {
            tokio::select! {
                _ = cancellation.cancelled() => return,
                _ = tick.tick() => {}
            }
            if let Err(error) = retention.run_once(chrono::Utc::now()).await {
                tracing::warn!(error = ?error, "calendar change-log retention will retry");
            }
        }
    }
}

/// The CalDAV mutation adapter type the API composes.
pub type CalDavMutations = calendar_events::outbound::caldav::client::CalDavClient<
    PgCalendarRepository,
    PgCalendarRepository,
>;

/// What the self-hosted composition adds to the task.
pub struct SelfHostCalDav {
    /// Which CalDAV loops run.
    pub loops: crate::config::CalDavLoops,
    /// CalDAV credential minting for the API, when CalDAV is configured.
    pub tokens: Option<tokens::CalDavCredentialTokens>,
    http: CalDavHttp,
    api_repository: PgCalendarRepository,
    worker_db: Option<sqlx::PgPool>,
    cipher: Option<Arc<SealedCipher>>,
    accounts: Option<Arc<CalDavAccounts>>,
    uid_domain: String,
    sync_loops: u32,
    poll_interval: std::time::Duration,
    email_service_url: String,
    internal_api_key: String,
}

/// Build the CalDAV composition from the configuration. Startup fails when
/// CalDAV is enabled without its key file or UID domain.
pub fn compose<'a>(
    config: &'a crate::config::Config,
    db: &'a sqlx::PgPool,
) -> impl Future<Output = anyhow::Result<SelfHostCalDav>> + 'a {
    compose_inner(config, db)
}

async fn compose_inner(
    config: &crate::config::Config,
    db: &sqlx::PgPool,
) -> anyhow::Result<SelfHostCalDav> {
    use anyhow::Context;

    let loops = config.caldav_loops();
    let enabled = config.providers().caldav && !config.caldav_allowed_origins.trim().is_empty();
    // http origins are for the local lab only.
    let allow_http = matches!(config.environment, crate::config::Environment::Local);
    let origins = if enabled {
        calendar_events::outbound::caldav::http::AllowedOrigins::parse(
            &config.caldav_allowed_origins,
            allow_http,
        )
        .map_err(|_| anyhow::anyhow!("CALDAV_ALLOWED_ORIGINS holds an invalid origin"))?
    } else {
        calendar_events::outbound::caldav::http::AllowedOrigins::default()
    };
    let http = CalDavHttp::new(origins).map_err(|_| anyhow::anyhow!("CalDAV client failed"))?;
    let api_repository = PgCalendarRepository::new(db.clone());

    let cipher = if enabled {
        let keys = config.caldav_credential_keys.as_str().ok_or_else(|| {
            anyhow::anyhow!("CALENDAR_PROVIDERS=caldav needs CALDAV_CREDENTIAL_KEYS")
        })?;
        if config.caldav_uid_domain.trim().is_empty() {
            anyhow::bail!("CALENDAR_PROVIDERS=caldav needs CALDAV_UID_DOMAIN");
        }
        Some(Arc::new(
            SealedCipher::from_secret_file(keys).context("invalid CalDAV credential key file")?,
        ))
    } else {
        None
    };

    let worker_db = if loops.sync || loops.itip {
        Some(
            sqlx::postgres::PgPoolOptions::new()
                .min_connections(0)
                .max_connections(config.calendar_worker_db_max_connections.max(1))
                .connect(&config.macro_db_url)
                .await
                .context("could not connect the CalDAV workers to the db")?,
        )
    } else {
        None
    };

    let accounts = cipher.as_ref().map(|cipher| {
        Arc::new(CalDavAccounts::new(
            http.clone(),
            api_repository.clone(),
            Some(cipher.clone()),
            scheduling_overrides(&config.caldav_scheduling_modes),
            allow_http,
        ))
    });
    let tokens = cipher
        .as_ref()
        .map(|cipher| tokens::CalDavCredentialTokens::new(api_repository.clone(), cipher.clone()));
    let email_service_url = if loops.itip {
        macro_service_urls::EmailServiceUrl::new()?.to_string()
    } else {
        String::new()
    };
    Ok(SelfHostCalDav {
        loops,
        tokens,
        http,
        api_repository,
        worker_db,
        cipher,
        accounts,
        uid_domain: config.caldav_uid_domain.trim().to_string(),
        sync_loops: config.caldav_sync_loops.max(1),
        poll_interval: std::time::Duration::from_secs(u64::from(
            config.caldav_poll_interval_secs.max(30),
        )),
        email_service_url,
        internal_api_key: config.internal_api_key.to_string(),
    })
}

impl SelfHostCalDav {
    /// The CalDAV mutation adapter; with CalDAV off every call is refused.
    pub fn client(&self) -> CalDavMutations {
        CalDavMutations::new(
            self.http.clone(),
            self.api_repository.clone(),
            self.api_repository.clone(),
            self.uid_domain.clone(),
        )
    }

    /// Re-seal credentials sealed with an older key.
    pub async fn reseal(&self) -> Result<usize, Report> {
        match &self.accounts {
            Some(accounts) => accounts.reseal().await,
            None => Ok(0),
        }
    }

    /// The account routes, when CalDAV is configured.
    pub fn routes<A>(
        &self,
        authorization: macro_authorization::MacroAuthorizationState<A>,
    ) -> Option<routes::CalDavRouterState<A>> {
        self.accounts.clone().map(|accounts| {
            routes::CalDavRouterState::new(accounts, self.api_repository.clone(), authorization)
        })
    }

    /// Spawn the sync loops, the queue-depth log, the scheduling-mail sender
    /// and the received-iTIP consumer.
    pub fn spawn_loops<N>(
        &self,
        tracker: &tokio_util::task::TaskTracker,
        cancellation: &tokio_util::sync::CancellationToken,
        notifier: N,
    ) -> anyhow::Result<()>
    where
        N: calendar_events::domain::ports::CalendarRefreshNotifier + Clone,
    {
        let (Some(worker_db), Some(cipher)) = (&self.worker_db, &self.cipher) else {
            return Ok(());
        };
        let worker_repository = PgCalendarRepository::new(worker_db.clone())
            .with_caldav_poll_interval(self.poll_interval);
        let worker_tokens =
            tokens::CalDavCredentialTokens::new(worker_repository.clone(), cipher.clone());

        if self.loops.sync {
            let sync = Arc::new(
                calendar_events::domain::caldav::sync::CalDavCalendarSync::new(
                    worker_repository.clone(),
                    calendar_events::outbound::caldav::reader::CalDavReader::new(self.http.clone()),
                    worker_tokens.clone(),
                    notifier,
                ),
            );
            for _ in 0..self.sync_loops {
                let sync = Arc::clone(&sync);
                let cancellation = cancellation.clone();
                tracker.spawn(async move {
                    loop {
                        let result = tokio::select! {
                            _ = cancellation.cancelled() => break,
                            result = sync.run_once() => result,
                        };
                        match result {
                            Ok(true) => continue,
                            Ok(false) => {}
                            Err(error) => {
                                tracing::warn!(error = ?error, "CalDAV calendar synchronization will retry");
                            }
                        }
                        tokio::select! {
                            _ = cancellation.cancelled() => break,
                            _ = tokio::time::sleep(std::time::Duration::from_secs(2)) => {}
                        }
                    }
                });
            }
            let cancellation = cancellation.clone();
            tracker.spawn(async move {
                let mut tick = tokio::time::interval(QUEUE_DEPTH_INTERVAL);
                loop {
                    tokio::select! {
                        _ = cancellation.cancelled() => break,
                        _ = tick.tick() => {}
                    }
                    // The report logs its own failure on its span.
                    let _ = sync.report_queue_depth().await;
                }
            });
        }

        if self.loops.itip {
            let sender = itip::HttpSchedulingMail::new(
                self.email_service_url.clone(),
                self.internal_api_key.clone(),
            )?;
            tracker.spawn(itip::run_sender(
                worker_repository.clone(),
                sender,
                cancellation.clone(),
            ));
            let client = Arc::new(CalDavMutations::new(
                self.http.clone(),
                worker_repository.clone(),
                worker_repository.clone(),
                self.uid_domain.clone(),
            ));
            tracker.spawn(itip::run_consumer(
                pg_queue::PgQueue::new(
                    worker_db.clone(),
                    itip::ITIP_QUEUE,
                    itip::ITIP_QUEUE_SETTINGS,
                ),
                worker_repository,
                client,
                worker_tokens,
                cancellation.clone(),
            ));
        }
        Ok(())
    }
}
