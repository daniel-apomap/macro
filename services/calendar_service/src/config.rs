use anyhow::Context;
use calendar_events::domain::models::GoogleWatchConfig;
use macro_auth::InternalApiKey;
pub use macro_env::Environment;
use macro_env_var::{env_vars, maybe_env_vars};
use secretsmanager_client::LocalOrRemoteSecret;

#[cfg(test)]
mod test;

/// Push notification channels are opened only when both optional watch
/// variables are configured; without them the periodic poll is the sole
/// freshness mechanism.
pub fn calendar_watch_config() -> Option<GoogleWatchConfig> {
    // A variable set to an empty string must count as unset: a blank token
    // would verify blank-header webhook requests.
    let read = |name| {
        macro_env_var::maybe_read_env(name)
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
    };
    let address = read("CALENDAR_WATCH_WEBHOOK_URL")?;
    let token = read("CALENDAR_WATCH_TOKEN")?;
    Some(GoogleWatchConfig { address, token })
}

env_vars! {
    pub struct KafkaBrokers;
    pub struct MacroDbUrl;
    pub struct RedisUri;
    pub struct AuthenticationServiceSecretKey;
}

maybe_env_vars! {
    /// Self-hosted: secret name of the CalDAV credential key file
    /// (`{"current":1,"keys":{"1":"<base64 32 bytes>"}}`), separate from
    /// every other service's key.
    pub struct CalDavCredentialKeys;
    /// Self-hosted: the key DSS checks its internal routes against, when it
    /// is not `INTERNAL_API_KEY`.
    pub struct DocumentStorageServiceAuthKey;
}

/// The key sent to DSS's internal routes. DSS checks its own
/// `DOCUMENT_STORAGE_SERVICE_AUTH_KEY`, which a self-hosted installation keeps
/// apart from the shared internal key; unset or blank means both are one key,
/// as hosted.
pub fn document_storage_key<'a>(dss_key: Option<&'a str>, internal_api_key: &'a str) -> &'a str {
    dss_key
        .filter(|key| !key.trim().is_empty())
        .unwrap_or(internal_api_key)
}

#[derive(macro_config::MacroConfig)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub struct Config {
    /// Outlook sync can be paused without stopping Google Calendar.
    #[macro_config_default(false)]
    pub outlook_sync_enabled: bool,
    /// Reject new Outlook calendar writes while preserving reads and local disconnect.
    #[macro_config_default(false)]
    pub outlook_writes_enabled: bool,

    /// The connection URL for the macrodb instance this application should use.
    /// For deployed applications, this is a secret stored in AWS Secrets Manager.
    pub macro_db_url: MacroDbUrl,

    /// The port to listen for HTTP requests on.
    #[macro_config_default(8080)]
    pub port: usize,

    /// The Redis URI for the Redis this application should use.
    pub redis_uri: RedisUri,

    /// Comma-separated Kafka bootstrap servers for the macro event broker.
    pub kafka_brokers: KafkaBrokers,

    /// The environment we are in
    #[macro_config_default(Environment::new_or_prod())]
    pub environment: Environment,

    /// Master switch for calendar sync. When `false` (the default) the sync
    /// scheduler stays parked, the calendar outbox stops publishing, and
    /// calendar backfill deliveries requeue their outbox rows. Enabling it
    /// later resumes everything without a migration.
    #[macro_config_default(false)]
    pub calendar_sync_enabled: bool,

    /// Enable read-only calendar projections shared with current teammates.
    #[macro_config_default(false)]
    pub calendar_team_sharing_enabled: bool,

    /// Auth service secret key, used for internal access
    pub authentication_service_secret_key: LocalOrRemoteSecret<AuthenticationServiceSecretKey>,

    /// The internal api key
    pub internal_api_key: InternalApiKey,

    /// Fork: the key for calls to DSS (see [`Config::document_storage_key`]).
    pub document_storage_service_auth_key: DocumentStorageServiceAuthKey,

    /// The number of workers we spawn for the calendar backfill queue
    #[macro_config_default(25)]
    pub backfill_queue_workers: i32,

    /// The queue max messages per poll for the calendar backfill queue
    #[macro_config_default(1)]
    pub backfill_queue_max_messages: i32,

    /// The queue max messages per poll
    #[macro_config_default(10)]
    pub queue_max_messages: i32,

    /// The queue wait time seconds
    #[macro_config_default(20)]
    pub queue_wait_time_seconds: i32,

    /// The size of the sliding window we use for Google Calendar rate limiting.
    #[macro_config_default(60)]
    pub redis_rate_limit_window_secs: u32,

    // Fork: self-hosted CalDAV calendars (`crate::selfhost`). Every default
    // keeps the upstream behavior.
    /// Providers this task composes, comma-separated: `google`, `outlook`,
    /// `caldav`.
    #[macro_config_default(String::from("google,outlook"))]
    pub calendar_providers: String,
    /// `sqs` (upstream) or `postgres`: with `postgres` no SQS queue is used,
    /// so Google's backfill workers and outbox scheduler are not run.
    #[macro_config_default(crate::selfhost::QueueBackend::Sqs)]
    pub calendar_queue_backend: crate::selfhost::QueueBackend,
    /// Comma-separated origins CalDAV may reach; empty disables CalDAV.
    #[macro_config_default(String::new())]
    pub caldav_allowed_origins: String,
    /// Seconds between rounds of a writable CalDAV calendar (at least 30).
    #[macro_config_default(120)]
    pub caldav_poll_interval_secs: u32,
    /// CalDAV claim loops per process.
    #[macro_config_default(4)]
    pub caldav_sync_loops: u32,
    /// Per-origin scheduling modes: `https://host=server,https://other=client`;
    /// `auto` or an unlisted origin detects.
    #[macro_config_default(String::new())]
    pub caldav_scheduling_modes: String,
    /// Domain part of the UIDs Macro mints for CalDAV events.
    #[macro_config_default(String::new())]
    pub caldav_uid_domain: String,
    /// Origin booking links use instead of the hosted origins; empty keeps
    /// the upstream choice.
    #[macro_config_default(String::new())]
    pub scheduling_public_origin: String,
    /// The CalDAV credential key file (required when CalDAV is enabled).
    pub caldav_credential_keys:
        secretsmanager_client::OptionalLocalOrRemoteSecret<CalDavCredentialKeys>,
    /// Largest size of the API's PostgreSQL pool; 0 keeps the built-in size
    /// for the environment. Self-hosted databases share few connections.
    #[macro_config_default(0)]
    pub calendar_db_max_connections: u32,
    /// Largest size of the CalDAV workers' own pool, so sync never starves
    /// the API.
    #[macro_config_default(4)]
    pub calendar_worker_db_max_connections: u32,
}

impl Config {
    pub fn from_env() -> anyhow::Result<Self> {
        macro_config::ConfigLoader::load::<Config>().context("failed to load config")
    }

    /// The key outbound calls to DSS's internal routes send; inbound
    /// internal routes keep checking `INTERNAL_API_KEY`.
    pub fn document_storage_key(&self) -> &str {
        document_storage_key(
            self.document_storage_service_auth_key.value(),
            self.internal_api_key.as_ref(),
        )
    }

    /// The Outlook background loops this task runs.
    pub fn outlook_loops(&self) -> OutlookLoops {
        OutlookLoops::new(
            self.calendar_sync_enabled,
            self.outlook_sync_enabled,
            self.outlook_writes_enabled,
        )
    }
}

/// The CalDAV background loops a calendar task runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CalDavLoops {
    /// Discovery and calendar rounds.
    pub sync: bool,
    /// The projection relay, the only path a CalDAV event's changes take to
    /// the calendar topic and to its viewers.
    pub relay: bool,
    /// The scheduling-mail sender and the received-iTIP consumer.
    pub itip: bool,
}

impl CalDavLoops {
    /// The calendar sync switch gates every loop, as for Outlook.
    pub fn new(calendar_sync: bool, caldav: bool) -> Self {
        let on = calendar_sync && caldav;
        Self {
            sync: on,
            relay: on,
            itip: on,
        }
    }
}

impl Config {
    /// The providers this task composes.
    pub fn providers(&self) -> crate::selfhost::CalendarProviderSet {
        crate::selfhost::CalendarProviderSet::parse(&self.calendar_providers)
    }

    /// The CalDAV loops this task runs. CalDAV runs only when it is a
    /// composed provider with at least one allowed origin.
    pub fn caldav_loops(&self) -> CalDavLoops {
        CalDavLoops::new(
            self.calendar_sync_enabled,
            self.providers().caldav && !self.caldav_allowed_origins.trim().is_empty(),
        )
    }
}

/// The Outlook background loops a calendar task runs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct OutlookLoops {
    /// Discovery and delta sync against Microsoft Graph.
    pub sync: bool,
    /// The projection relay, the only path an Outlook event's changes take to
    /// the calendar topic and to its viewers, whether a sync or a Macro write
    /// made them.
    pub relay: bool,
}

impl OutlookLoops {
    /// The calendar sync switch, which also mounts the mutation routes, gates
    /// both. Within it the relay runs whenever an Outlook event can change: a
    /// write queues an outbox row even while sync is paused.
    pub fn new(calendar_sync: bool, outlook_sync: bool, outlook_writes: bool) -> Self {
        Self {
            sync: calendar_sync && outlook_sync,
            relay: calendar_sync && (outlook_sync || outlook_writes),
        }
    }
}
