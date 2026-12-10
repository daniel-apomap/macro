use crate::api::same_origin::SameOriginFiles;
use crate::config::Config;
use crate::service::metadata::MetadataClient;
use crate::service::s3::client::S3Client;
use aws_sdk_sqs::Client;
use axum::extract::FromRef;
use service_urls::StaticFilePublicUrl;
use std::sync::Arc;
use {
    macro_authorization_core::service::MacroAuthorizationServiceImpl,
    macro_authorization_inbound::MacroAuthorizationState,
    macro_authorization_outbound::MacroAuthJwtValidator,
};

/// Concrete authorization service used by the `MacroAuthorizationExtractor` in handlers.
pub(crate) type AuthorizationService = MacroAuthorizationServiceImpl<MacroAuthJwtValidator>;

#[derive(Clone, FromRef)]
pub struct AppState {
    pub metadata_client: MetadataClient,
    pub storage_client: Arc<S3Client>,
    pub sqs_client: Client,
    pub config: Arc<Config>,
    /// Base that permalinks are stamped with.
    pub public_url: Arc<StaticFilePublicUrl>,
    pub authorization_state: MacroAuthorizationState<AuthorizationService>,
    /// Set with PostgreSQL metadata: uploads and reads go through this
    /// service instead of presigned S3 URLs.
    pub same_origin: Option<Arc<SameOriginFiles>>,
}
