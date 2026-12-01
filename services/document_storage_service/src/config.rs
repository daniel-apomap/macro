use anyhow::Context;
pub use dictation::outbound::OpenaiApiKey;
use entity_registry::NonUserOwners;
use macro_auth::InternalApiKey;
pub use macro_env::Environment;
use macro_env_var::{env_vars, maybe_env_vars};
use passwords::{
    domain::ports::SecretProvider,
    outbound::openbao::{OpenBaoProvider, UnavailableProvider},
};
use secretsmanager_client::LocalOrRemoteSecret;
use std::sync::Arc;

#[cfg(test)]
mod test;

pub const DEFAULT_PRESIGNED_URL_EXPIRY_SECONDS: u64 = 900; // 15 minutes
/// Allow long recordings to play and seek without the signed URL expiring mid-session.
pub const CALL_RECORDING_PRESIGNED_URL_EXPIRY_SECONDS: u64 = 6 * 60 * 60;
pub const DEFAULT_PRESIGNED_URL_BROWSER_CACHE_EXPIRY_SECONDS: u64 = 840; // remember that this is just a suggestion to the client browser 

#[derive(Clone, Copy, Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SearchBackend {
    OpenSearch,
    Postgres,
    #[serde(rename = "postgres_with_channel_find")]
    PostgresWithChannelFind,
}

#[derive(Clone, Copy, Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DbPoolProfile {
    Standard,
    Pilot,
}

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum PasswordsRuntime {
    Upstream,
    Selfhost,
}

pub struct OpenSearchConfig<'a> {
    pub url: &'a str,
    pub username: &'a str,
    pub password: &'a str,
}

impl SearchBackend {
    fn opensearch_config<'a>(
        self,
        url: Option<&'a str>,
        username: Option<&'a str>,
        password: Option<&'a str>,
    ) -> anyhow::Result<Option<OpenSearchConfig<'a>>> {
        match self {
            Self::OpenSearch => Ok(Some(OpenSearchConfig {
                url: url.context("missing required value: OPENSEARCH_URL")?,
                username: username.context("missing required value: OPENSEARCH_USERNAME")?,
                password: password.context("missing required value: OPENSEARCH_PASSWORD")?,
            })),
            Self::Postgres | Self::PostgresWithChannelFind => Ok(None),
        }
    }
}

env_vars! {
    /// PostHog project key for backend feature flags.
    pub struct PosthogApiKey;
    pub struct DatabaseUrl;
    pub struct DatabaseUrlReadonly;
    pub struct DocumentStorageBucket;
    pub struct DocxDocumentUploadBucket;
    /// S3 bucket holding pull request patches, shared with agent-harness-service.
    pub struct GithubPullRequestPatchBucket;
    /// Shared CloudFront distribution URL for document content and call recording GET URLs.
    pub struct DocumentStorageServiceCloudfrontDistributionUrl;
    /// Shared CloudFront signer public key ID for document content and call recordings.
    pub struct DocumentStorageServiceCloudfrontSignerPublicKeyId;
    pub struct RedisUri;
    pub struct BulkUploadRequestsTable;
    pub struct UploadStagingBucket;
    pub struct SyncServiceAuthKey;
    /// Existing authentication-service internal credential, also used by email-service.
    pub struct AuthenticationServiceSecretKey;
    pub struct OpensearchUrl;
    pub struct OpensearchUsername;
    pub struct OpensearchPassword;
    pub struct GithubSyncAppUrl;
    pub struct GithubSyncAppClientId;
    pub struct GithubInstallationStateSecret;
    pub struct GithubSyncAppClientSecret;
    /// Comma-separated Kafka bootstrap servers for the macro event broker.
    pub struct KafkaBrokers;
    pub struct LivekitServerUrl;
    pub struct LivekitApiKey;
    pub struct LivekitApiSecret;
    /// Cohere API key used by the task-dedup reranker. Required — injected
    /// as `COHERE_API_KEY`, following the same pattern as `OPENAI_API_KEY`.
    pub struct CohereApiKey;
    pub struct DocumentLimit;
    /// Signed URL lifetime for document content.
    pub struct DocumentStorageServicePresignedUrlExpirySeconds;
    pub struct DocumentStorageServicePresignedUrlBrowserCacheExpirySeconds;
    /// Shared CloudFront signer private key for document content and call recordings.
    pub struct DocumentStorageServiceCloudfrontSignerPrivateKey;
    #[derive(Clone)]
    pub struct DocumentPermissionJwt;
    pub struct GithubWebhookSecretKey;
    pub struct GithubSyncAppPemSecretKey;
    pub struct CalWebhookSecretKey;
    pub struct CalEventTypeContentNamesKey;
    pub struct MetaPixelId;
    pub struct MetaAccessToken;
    #[derive(Clone)]
    pub struct DocumentStorageServiceAuthKey;
}

maybe_env_vars! {
    /// Separate outbound credential when the private Lexical service is installed.
    pub struct LexicalServiceAuthKey;
    /// Dedicated evictable cache for published editor seeds. Unset keeps S3.
    pub struct SnapshotCacheUrl;
    /// Passwords vault endpoint; provision together with issuer and signing key.
    pub struct OpenbaoAddress;
    /// Read-only CA bundle that the self-hosted OpenBao transport exclusively trusts.
    pub struct OpenbaoCaCertFile;
    /// Issuer accepted by the namespace-scoped OpenBao JWT role.
    pub struct PasswordsJwtIssuer;
    /// PEM RSA key minting short-lived team-bound OpenBao service JWTs.
    pub struct PasswordsJwtSigningKey;
    /// Rollout gate for entities owned by bots or teams.
    pub struct EnableNonUserOwners;
    /// Optional name of the LiveKit agent to dispatch for call transcription.
    pub struct LivekitTranscriptionAgentName;
    /// Server URL given to browsers when it differs from `LIVEKIT_SERVER_URL`,
    /// e.g. a self-hosted SFU whose API stays on a private address.
    pub struct LivekitBrowserUrl;
    /// Shared secret for internal call endpoints (e.g. transcript ingestion from the agent).
    pub struct InternalCallSecret;
    /// Public base URL of this service (e.g. `https://gateway.macro.com/dss`),
    /// used to build the ring-status URL included in VoIP push payloads.
    /// When unset, payloads omit the URL and native ring-status polling is off.
    pub struct CallRingStatusBaseUrl;
    /// S3 bucket for call recording egress.
    pub struct CallRecordingS3Bucket;
    /// AWS region for the call recording S3 bucket.
    pub struct CallRecordingS3Region;
    /// AWS access key for call recording S3 uploads.
    pub struct CallRecordingS3AccessKey;
    /// AWS secret key for call recording S3 uploads.
    pub struct CallRecordingS3Secret;
    /// Optional Meta test event code — routes events to Meta's test events
    /// view instead of production tracking.
    pub struct MetaTestEventCode;
    /// PostHog host; defaults to the project's US region.
    pub struct PosthogHost;
}

/// Storage for folder archive request state.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BulkUploadRequestBackend {
    DynamoDb,
    Postgres,
}

/// Transport for the queues DSS both produces and consumes.
#[derive(Clone, Copy, Debug, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum QueueBackend {
    Sqs,
    /// `workspace_queue` in MacroDB, for installations without SQS.
    Postgres,
}

/// Select who can process call transcripts for summaries and titles.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CallSummarizerBackend {
    /// Keep the upstream model routing.
    Upstream,
    /// Do not send transcripts to a model.
    Disabled,
    /// Require the same strict Mistral-only routing as the self-hosted harness.
    Mistral,
}

/// Private file publication and cleanup through the MacroDB outbox.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PrivateFileCleanupMode {
    /// Do not record new object versions or run cleanup.
    Disabled,
    /// Record new versions and drain old work, without accepting new deletes.
    Drain,
    /// Also admit supported deletes on the existing GraphQL mutation.
    Postgres,
}

/// Private folder duplication backend.
#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PrivateFolderDuplication {
    /// Atomically copy folder names and hierarchy only; reject filed content.
    FoldersOnly,
    /// Copy eligible private binaries and run staging cleanup.
    Binary,
    /// Also allow one checked, media-free plain Markdown note in a tree.
    BinaryAndMarkdown,
    /// Keep cleaning abandoned binary copies while admitting folder-only copies.
    BinaryDrain,
}

pub struct StorageBackends<'a> {
    pub opensearch: Option<OpenSearchConfig<'a>>,
    pub dynamodb_table: Option<&'a str>,
}

impl BulkUploadRequestBackend {
    fn dynamodb_table(self, table: Option<&str>) -> anyhow::Result<Option<&str>> {
        match self {
            Self::DynamoDb => Ok(Some(
                table.context("missing required value: BULK_UPLOAD_REQUESTS_TABLE")?,
            )),
            Self::Postgres => Ok(None),
        }
    }
}

/// The configuration parameters for the application.
#[derive(macro_config::MacroConfig)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub struct Config {
    pub snapshot_cache_url: SnapshotCacheUrl,
    pub openbao_address: OpenbaoAddress,
    pub openbao_ca_cert_file: OpenbaoCaCertFile,
    pub passwords_jwt_issuer: PasswordsJwtIssuer,
    pub passwords_jwt_signing_key: PasswordsJwtSigningKey,
    /// Select private OpenBao TLS and a static human vault rollout only on self-hosted DSS.
    #[macro_config_default(PasswordsRuntime::Upstream)]
    pub(crate) dss_passwords_runtime: PasswordsRuntime,
    /// Required PostHog project key for backend feature flags.
    pub posthog_api_key: PosthogApiKey,
    /// PostHog host (optional)
    pub posthog_host: PosthogHost,
    /// Default-off quota admission and prospective usage counting.
    #[macro_config_default(ai_usage::AiUsageEnforcement::Disabled)]
    pub enable_ai_usage_enforcement: ai_usage::AiUsageEnforcement,
    /// The free plan's hard monthly AI cap, in cents at provider cost.
    /// Mandatory; set in Doppler.
    pub ai_usage_free_included_allowance_cents: ai_billing::IncludedAllowanceCents,
    /// In-plan AI allowance per Premium seat per period, in cents at provider
    /// cost. Mandatory; set in Doppler.
    pub ai_usage_included_allowance_cents: ai_billing::IncludedAllowanceCents,
    /// In-plan AI allowance per Business seat per period, in cents at provider
    /// cost. Mandatory; set in Doppler.
    pub ai_usage_business_included_allowance_cents: ai_billing::IncludedAllowanceCents,
    /// In-plan AI allowance per Max seat per period, in cents at provider
    /// cost. Mandatory; set in Doppler.
    pub ai_usage_max_included_allowance_cents: ai_billing::IncludedAllowanceCents,
    /// Markup on paid AI usage past the allowance, as a whole percent of
    /// provider cost. Mandatory; set in Doppler.
    pub ai_usage_overage_markup_percent: ai_billing::OverageMarkupPercent,
    pub database_url: DatabaseUrl,
    pub database_url_readonly: DatabaseUrlReadonly,
    pub document_storage_bucket: DocumentStorageBucket,
    pub docx_document_upload_bucket: DocxDocumentUploadBucket,
    pub github_pull_request_patch_bucket: GithubPullRequestPatchBucket,
    pub document_storage_service_cloudfront_distribution_url:
        DocumentStorageServiceCloudfrontDistributionUrl,
    pub document_storage_service_cloudfront_signer_public_key_id:
        DocumentStorageServiceCloudfrontSignerPublicKeyId,
    pub redis_uri: RedisUri,
    #[macro_config_default(BulkUploadRequestBackend::DynamoDb)]
    pub bulk_upload_request_backend: BulkUploadRequestBackend,
    pub bulk_upload_requests_table: Option<BulkUploadRequestsTable>,
    pub upload_staging_bucket: UploadStagingBucket,
    pub sync_service_auth_key: LocalOrRemoteSecret<SyncServiceAuthKey>,
    /// Credential for resolving the selected inbox's Google grant.
    pub authentication_service_secret_key: LocalOrRemoteSecret<AuthenticationServiceSecretKey>,
    /// Match email-service's undo-send window for GraphQL delivery.
    #[macro_config_default(10)]
    pub sent_undo_delay_secs: u32,
    /// OpenSearch is the default and requires all three connection settings.
    #[macro_config_default(SearchBackend::OpenSearch)]
    pub dss_search_backend: SearchBackend,
    pub opensearch_url: Option<OpensearchUrl>,
    pub opensearch_username: Option<OpensearchUsername>,
    pub opensearch_password: Option<OpensearchPassword>,
    pub github_sync_app_url: GithubSyncAppUrl,
    pub github_sync_app_client_id: GithubSyncAppClientId,
    pub github_installation_state_secret: GithubInstallationStateSecret,
    pub github_sync_app_client_secret: GithubSyncAppClientSecret,
    pub kafka_brokers: KafkaBrokers,
    pub livekit_server_url: LivekitServerUrl,
    pub livekit_api_key: LivekitApiKey,
    pub livekit_api_secret: LivekitApiSecret,
    /// Shared server credential for task embeddings and Whisper, supplied by Doppler.
    pub openai_api_key: OpenaiApiKey,
    pub cohere_api_key: CohereApiKey,
    pub github_webhook_secret_key: LocalOrRemoteSecret<GithubWebhookSecretKey>,
    pub github_sync_app_pem_secret_key: LocalOrRemoteSecret<GithubSyncAppPemSecretKey>,
    pub cal_webhook_secret_key: CalWebhookSecretKey,
    pub cal_event_type_content_names_key: CalEventTypeContentNamesKey,
    pub meta_pixel_id: MetaPixelId,
    pub meta_access_token: MetaAccessToken,
    pub document_storage_service_auth_key: DocumentStorageServiceAuthKey,
    /// The internal api key
    pub internal_api_key: InternalApiKey,
    pub lexical_service_auth_key: LexicalServiceAuthKey,

    /// Resolve group and team memberships on the primary for each authorization check.
    #[macro_config_default(false)]
    pub dss_fresh_access_memberships: bool,

    /// Gate CRM merges on the workspace's Settings → Features value instead of PostHog.
    #[macro_config_default(false)]
    pub dss_workspace_crm_merge: bool,

    /// Use the self-hosted email policy profile, which cannot activate new
    /// contributions or queue count previews without the mailbox workers.
    #[macro_config_default(false)]
    pub dss_workspace_email_policy: bool,

    /// The port to listen for HTTP requests on.
    #[macro_config_default(8080)]
    pub port: usize,

    /// The environment we are in
    #[macro_config_default(Environment::new_or_prod())]
    pub environment: Environment,

    /// Select bounded connection pools for a small private deployment.
    #[macro_config_default(DbPoolProfile::Standard)]
    pub dss_db_pool_profile: DbPoolProfile,

    /// Permit SQS-backed workers and permanent deletion that depends on them.
    #[macro_config_default(true)]
    pub dss_sqs_consumers_enabled: bool,

    /// Reminder, calendar reminder, webhook and document delete queues. With
    /// `postgres` their dispatch and webhook workers run without SQS; the
    /// document delete worker still follows `DSS_SQS_CONSUMERS_ENABLED`.
    #[macro_config_default(QueueBackend::Sqs)]
    pub dss_queue_backend: QueueBackend,

    /// Call transcript completion backend. Independent of RTC, recording and STT.
    #[macro_config_default(CallSummarizerBackend::Upstream)]
    pub dss_call_summarizer: CallSummarizerBackend,

    /// Require explicit per-call consent from a verified initiator or workspace admin.
    #[macro_config_default(false)]
    pub dss_call_organizer_capture: bool,

    /// Persist notifications in MacroDB and publish in-app only, without an SQS producer.
    #[macro_config_default(false)]
    pub dss_in_app_notifications_enabled: bool,

    /// Consume the shared access-request outbox using private in-app notification delivery.
    #[macro_config_default(false)]
    pub dss_in_app_access_request_delivery: bool,

    /// Wait for sync-service to store initial Markdown content before returning.
    #[macro_config_default(false)]
    pub dss_await_markdown_initialization: bool,

    /// Start documents without link sharing unless the creation operation sets it explicitly.
    #[macro_config_default(false)]
    pub dss_default_document_link_share_off: bool,

    /// Deliver ready PDFs on the workspace origin instead of returning S3 URLs.
    #[macro_config_default(false)]
    pub dss_private_pdf_reads: bool,

    /// Private Better Auth verifier endpoint for the self-hosted GraphQL socket.
    /// Unset in hosted deployments, which keep their existing transport.
    pub dss_workspace_graphql_session_check_url: Option<String>,

    /// Select the private Drive upload transport without requiring a converter.
    #[macro_config_default(false)]
    pub dss_private_drive_uploads: bool,

    /// Internal, credential-free converter origin for the private Drive file transport.
    #[macro_config_default(None)]
    pub dss_private_drive_converter_origin: Option<String>,

    /// Extract attachment text on demand through the private Drive converter.
    #[macro_config_default(false)]
    pub dss_private_drive_text_enabled: bool,

    /// Persist bounded PDF and converted DOCX text for private PostgreSQL search.
    #[macro_config_default(false)]
    pub dss_private_drive_search_enabled: bool,

    /// Optional private object version journal and cleanup worker.
    #[macro_config_default(PrivateFileCleanupMode::Disabled)]
    pub dss_private_file_cleanup: PrivateFileCleanupMode,

    /// Optional private folder duplication and copy cleanup backend.
    #[macro_config_default(None)]
    pub dss_private_folder_duplication: Option<PrivateFolderDuplication>,

    /// Whether calendar events participate in search. Off by default so a
    /// deployed environment can carry the code before its calendar index has
    /// been created and backfilled — with this false, calendar events are
    /// dropped from the searched set no matter what a request asks for.
    #[macro_config_default(false)]
    pub calendar_search_enabled: bool,

    /// Enable read-only calendar projections shared with current teammates.
    #[macro_config_default(false)]
    pub calendar_team_sharing_enabled: bool,

    /// Use the backfilled source_items projection for flat Soup listings.
    /// Keep disabled until projection parity and replica catch-up are verified.
    #[macro_config_default(false)]
    pub soup_source_items_enabled: bool,

    /// Enable Slack import creation and uploads. Existing receipts remain
    /// readable, finalizable and cancellable when this switch is off.
    #[macro_config_default(false)]
    pub slack_import_enabled: bool,

    /// Send Gmail label writes as `ModifyMessageLabelsBatch` queue messages.
    /// Enable only after every email-service pubsub worker runs a release that
    /// decodes them; older workers delete the batch form. Off, each message is
    /// its own `ModifyMessageLabels`.
    #[macro_config_default(false)]
    pub gmail_label_write_batches_enabled: bool,

    /// Maximum number of SQS messages to receive per poll for the delete document worker
    #[macro_config_default(10)]
    pub queue_max_messages: i32,
    /// SQS long-poll wait time in seconds for the delete document worker
    #[macro_config_default(4)]
    pub queue_wait_time_seconds: i32,

    /// Maximum number of SQS messages to receive per webhook worker poll
    #[macro_config_default(10)]
    pub webhook_queue_max_messages: i32,
    /// SQS long-poll wait time in seconds for the webhook worker
    #[macro_config_default(20)]
    pub webhook_queue_wait_time_seconds: i32,

    /// The document limit for free users
    #[macro_config_default(20)]
    pub document_limit: u64,

    /// Master switch for calendar event reminder dispatch. When `false`
    /// (the default) the worker drains its queue without delivering, so
    /// synced reminder schedules produce no notifications until enabled.
    #[macro_config_default(false)]
    pub calendar_reminder_dispatch_enabled: bool,

    /// Lets a team-scoped bot with no acting user own the documents it creates.
    pub enable_non_user_owners: EnableNonUserOwners,

    /// The number of seconds a signed document or call recording URL is valid for.
    #[macro_config_default(DEFAULT_PRESIGNED_URL_EXPIRY_SECONDS)]
    pub document_storage_service_presigned_url_expiry_seconds: u64,
    /// The number of seconds a browser cache for a presigned url is valid for
    #[macro_config_default(DEFAULT_PRESIGNED_URL_BROWSER_CACHE_EXPIRY_SECONDS)]
    pub document_storage_service_presigned_url_browser_cache_expiry_seconds: u64,

    /// The CloudFront private key shared by document content and call recording URL signing.
    pub document_storage_service_cloudfront_signer_private_key:
        LocalOrRemoteSecret<DocumentStorageServiceCloudfrontSignerPrivateKey>,

    pub document_permission_jwt: DocumentPermissionJwt,

    pub livekit_transcription_agent_name: LivekitTranscriptionAgentName,
    pub livekit_browser_url: LivekitBrowserUrl,
    pub internal_call_secret: InternalCallSecret,
    pub call_ring_status_base_url: CallRingStatusBaseUrl,
    pub call_recording_s3_bucket: CallRecordingS3Bucket,
    pub call_recording_s3_region: CallRecordingS3Region,
    pub call_recording_s3_access_key: CallRecordingS3AccessKey,
    pub call_recording_s3_secret: CallRecordingS3Secret,
    pub meta_test_event_code: MetaTestEventCode,
}

impl Config {
    pub(crate) fn passwords_provider(&self) -> anyhow::Result<Arc<dyn SecretProvider>> {
        let selfhost = matches!(self.dss_passwords_runtime, PasswordsRuntime::Selfhost);
        let ca_file = self.openbao_ca_cert_file.value();
        if selfhost {
            anyhow::ensure!(
                matches!(self.environment, Environment::Production)
                    && !cfg!(feature = "local_auth"),
                "DSS_PASSWORDS_RUNTIME=selfhost requires production authentication without local_auth"
            );
            anyhow::ensure!(
                ca_file.is_some(),
                "self-hosted Passwords requires OPENBAO_CA_CERT_FILE"
            );
        } else {
            anyhow::ensure!(
                ca_file.is_none(),
                "OPENBAO_CA_CERT_FILE requires DSS_PASSWORDS_RUNTIME=selfhost"
            );
        }

        match (
            self.openbao_address.value(),
            self.passwords_jwt_issuer.value(),
            self.passwords_jwt_signing_key.value(),
        ) {
            (None, None, None) if !selfhost => Ok(Arc::new(UnavailableProvider)),
            (Some(address), Some(issuer), Some(signing_key)) => {
                let provider = if let Some(file) = ca_file {
                    anyhow::ensure!(!issuer.trim().is_empty(), "PASSWORDS_JWT_ISSUER is empty");
                    let ca = std::fs::read(file)
                        .map_err(|_| anyhow::anyhow!("could not read OPENBAO_CA_CERT_FILE"))?;
                    OpenBaoProvider::with_private_ca(address, issuer.to_owned(), signing_key, &ca)
                } else {
                    OpenBaoProvider::new(address.to_owned(), issuer.to_owned(), signing_key)
                }
                .map_err(|_| anyhow::anyhow!("invalid Passwords OpenBao configuration"))?;
                Ok(Arc::new(provider))
            }
            _ => anyhow::bail!(
                "Passwords requires OPENBAO_ADDRESS, PASSWORDS_JWT_ISSUER and PASSWORDS_JWT_SIGNING_KEY together"
            ),
        }
    }

    /// A configured converter also enables uploads for existing full-profile deployments.
    pub fn private_drive_uploads_enabled(&self) -> bool {
        self.dss_private_drive_uploads || self.dss_private_drive_converter_origin.is_some()
    }

    /// Validate either private upload profile before creating its adapters.
    pub fn private_drive_converter_origin(&self) -> anyhow::Result<Option<reqwest::Url>> {
        anyhow::ensure!(
            !self.dss_private_drive_search_enabled
                || (matches!(
                    self.dss_search_backend,
                    SearchBackend::Postgres | SearchBackend::PostgresWithChannelFind
                ) && self.dss_private_drive_converter_origin.is_some()),
            "DSS_PRIVATE_DRIVE_SEARCH_ENABLED requires PostgreSQL search and the private Drive converter"
        );
        anyhow::ensure!(
            !self.private_drive_uploads_enabled()
                || (self.dss_private_pdf_reads && !self.dss_sqs_consumers_enabled),
            "private Drive uploads require private PDF reads and disabled SQS consumers"
        );

        let Some(value) = &self.dss_private_drive_converter_origin else {
            return Ok(None);
        };
        let origin =
            reqwest::Url::parse(value).context("invalid DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN")?;
        anyhow::ensure!(
            matches!(origin.scheme(), "http" | "https")
                && origin.host().is_some()
                && origin.username().is_empty()
                && origin.password().is_none()
                && origin.path() == "/"
                && origin.query().is_none()
                && origin.fragment().is_none(),
            "DSS_PRIVATE_DRIVE_CONVERTER_ORIGIN must be a bare internal HTTP(S) origin"
        );
        Ok(Some(origin))
    }

    /// Refuse private PDF delivery without production auth and a private S3 origin.
    pub fn validate_private_pdf_reads(&self, s3_endpoint: Option<&str>) -> anyhow::Result<()> {
        if !self.dss_private_pdf_reads {
            return Ok(());
        }
        anyhow::ensure!(
            matches!(self.environment, Environment::Production) && !cfg!(feature = "local_auth"),
            "DSS_PRIVATE_PDF_READS requires production authentication without local_auth"
        );
        let endpoint = s3_endpoint
            .and_then(|value| reqwest::Url::parse(value).ok())
            .context("DSS_PRIVATE_PDF_READS requires AWS_ENDPOINT_URL_S3")?;
        anyhow::ensure!(
            endpoint.scheme() == "https"
                && endpoint.host().is_some()
                && endpoint.username().is_empty()
                && endpoint.password().is_none()
                && endpoint.path() == "/"
                && endpoint.query().is_none()
                && endpoint.fragment().is_none(),
            "DSS_PRIVATE_PDF_READS requires a private S3 HTTPS origin"
        );
        Ok(())
    }

    /// The private backends must never replace or run beside hosted cleanup.
    pub fn validate_private_drive_lifecycle(&self) -> anyhow::Result<()> {
        let file_cleanup = !matches!(
            self.dss_private_file_cleanup,
            PrivateFileCleanupMode::Disabled
        );
        if !file_cleanup && self.dss_private_folder_duplication.is_none() {
            return Ok(());
        }
        anyhow::ensure!(
            matches!(self.environment, Environment::Production)
                && !cfg!(feature = "local_auth")
                && !self.dss_sqs_consumers_enabled,
            "private Drive lifecycle requires production authentication and disabled SQS consumers"
        );
        anyhow::ensure!(
            !file_cleanup || self.dss_private_pdf_reads,
            "private Drive cleanup requires the private PDF reads profile"
        );
        anyhow::ensure!(
            !matches!(
                self.dss_private_folder_duplication,
                Some(
                    PrivateFolderDuplication::Binary
                        | PrivateFolderDuplication::BinaryAndMarkdown
                        | PrivateFolderDuplication::BinaryDrain
                )
            ) || file_cleanup,
            "binary folder copy and drain require the private file publication journal"
        );
        anyhow::ensure!(
            !matches!(
                self.dss_private_folder_duplication,
                Some(
                    PrivateFolderDuplication::Binary | PrivateFolderDuplication::BinaryAndMarkdown
                )
            ) || self.private_drive_uploads_enabled(),
            "binary folder copy requires the Drive profile that can open the published files"
        );
        Ok(())
    }

    pub fn storage_backends(&self) -> anyhow::Result<StorageBackends<'_>> {
        Ok(StorageBackends {
            opensearch: self.dss_search_backend.opensearch_config(
                self.opensearch_url.as_deref(),
                self.opensearch_username.as_deref(),
                self.opensearch_password.as_deref(),
            )?,
            dynamodb_table: self
                .bulk_upload_request_backend
                .dynamodb_table(self.bulk_upload_requests_table.as_deref())?,
        })
    }

    /// The AI pricing every billing component is composed with. Every value
    /// is validated when the configuration loads.
    pub fn ai_pricing(&self) -> ai_billing::AiPricing {
        ai_billing::AiPricing::new(
            ai_billing::PlanAllowances {
                free: self.ai_usage_free_included_allowance_cents,
                premium: self.ai_usage_included_allowance_cents,
                business: self.ai_usage_business_included_allowance_cents,
                max: self.ai_usage_max_included_allowance_cents,
            },
            self.ai_usage_overage_markup_percent,
        )
    }

    pub fn from_env() -> anyhow::Result<Self> {
        let enforcement = ai_usage::config::load_ai_usage_enforcement()
            .map_err(|error| anyhow::anyhow!("{error}"))?;
        let mut config =
            macro_config::ConfigLoader::load::<Config>().context("failed to load config")?;
        config.enable_ai_usage_enforcement = enforcement;
        Ok(config)
    }

    pub fn non_user_owners(&self) -> anyhow::Result<NonUserOwners> {
        NonUserOwners::from_config_value(self.enable_non_user_owners.value())
            .context("ENABLE_NON_USER_OWNERS must be `true` or `false`")
    }
}
