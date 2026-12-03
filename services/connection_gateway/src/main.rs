#![recursion_limit = "256"]
mod api;
mod config;
mod constants;
mod context;
mod model;
mod service;
use std::{sync::Arc, time::Duration};

use crate::{
    api::router,
    context::{AppState, AuthorizationService},
};
use anyhow::{Context, Result};
use axum::http::{
    Method,
    header::{AUTHORIZATION, CONTENT_TYPE},
};
use config::{Config, ConnectionRegistry};
use constants::ORIGINS;
use entity_access::{domain::service::EntityAccessServiceImpl, outbound::PgAccessRepository};
use frecency::{
    domain::services::{EventIngestorImpl, PullAggregatorImpl},
    inbound::polling_aggregator::FrecencyAggregatorWorkerHandle,
    outbound::{
        postgres::{FrecencyPgProcessor, FrecencyPgStorage},
        time::DefaultTime,
    },
};
use last_online_tracker::{
    domain::services::LastOnlineService,
    inbound::LastOnlineWorker,
    outbound::{redis::RedisLastOnlineRepo, time::DefaultTime as LastOnlineDefaultTime},
};
use macro_auth::middleware::decode_jwt::JwtValidationArgs;
use macro_authorization::{
    InternalAuthConfig, MacroAuthJwtValidator, MacroAuthorizationState,
    PgUserApiKeyAuthorizationRepo, PgUserApiKeyAuthorizer,
};
use macro_entrypoint::MacroEntrypoint;
use macro_tower_layers::MacroRequestIdAndTracingLayer;
use service::{
    connection::ConnectionManager, dynamodb::create_dynamo_db_connection_manager,
    redis::poll_messages, redis_registry::RedisConnectionRepo,
    workspace_sessions::WorkspaceSessions,
};
use sqlx::postgres::PgPoolOptions;
use stream::outbound::redis_pg::{RedisPostgresStreamManager, RedisPostgresStreamRepo};
use tokio_util::{sync::CancellationToken, task::TaskTracker};
use tower_http::cors::CorsLayer;

#[tokio::main]
#[tracing::instrument(ret, err)]
async fn main() -> Result<()> {
    // Redis builds a rustls client directly for rediss:// URLs. The
    // workspace enables both crypto providers, so select one at startup.
    let _ = rustls::crypto::aws_lc_rs::default_provider().install_default();
    MacroEntrypoint::default().init();

    let config = Config::from_env()?;
    let workspace_sessions = config
        .workspace_session_verifier_url
        .as_deref()
        .map(WorkspaceSessions::new)
        .transpose()?;
    if workspace_sessions.is_some() {
        anyhow::ensure!(
            matches!(config.environment, config::Environment::Production)
                && matches!(config.connection_registry, ConnectionRegistry::Redis)
                && macro_env_var::maybe_read_env("MACRO_SECRETS_DIRECTORY").is_some()
                && !cfg!(feature = "local_auth"),
            "workspace sessions require production auth, mounted secrets, and the Redis registry",
        );
    }

    let aws_config = macro_aws_config::get_macro_aws_config().await;

    let secretsmanager_client = secretsmanager_client::SecretsManager::new(
        aws_sdk_secretsmanager::Client::new(&aws_config),
    );

    let environment = config.environment;
    let config = config
        .resolve_remote_secrets(environment, &secretsmanager_client)
        .await?;

    let jwt_args =
        JwtValidationArgs::new_with_secret_manager(config.environment, &secretsmanager_client)
            .await?;

    // allow requests from any origin
    let cors = CorsLayer::new()
        .allow_credentials(true)
        .allow_headers(vec![AUTHORIZATION, CONTENT_TYPE])
        .allow_methods(vec![
            Method::GET,
            Method::POST,
            Method::PUT,
            Method::PATCH,
            Method::DELETE,
            Method::OPTIONS,
        ])
        .allow_origin(ORIGINS);

    let dynamodb_client = aws_sdk_dynamodb::Client::new(&aws_config);

    let redis_client = Arc::new(
        redis::Client::open(config.redis_host.as_ref())
            .inspect(|client| {
                client
                    .get_connection()
                    .map(|_| tracing::trace!("initialized redis connection"))
                    .inspect_err(|e| {
                        tracing::error!(error=?e, "failed to connect to redis");
                    })
                    .ok();
            })
            .context("failed to connect to redis")?,
    );

    // A connection manager reconnects after a Redis restart, which the Redis
    // registry's leases need.
    let redis_connection = redis_client
        .get_connection_manager()
        .await
        .context("failed to create shared redis connection")?;

    let connection_manager = match config.connection_registry {
        ConnectionRegistry::DynamoDb => {
            create_dynamo_db_connection_manager(dynamodb_client.clone()).await?
        }
        ConnectionRegistry::Redis => {
            ConnectionManager::new(RedisConnectionRepo::new(redis_connection.clone()))
        }
    };

    let last_online_connection = redis_client
        .get_multiplexed_async_connection()
        .await
        .context("failed to create shared redis connection")?;
    let last_online_worker = Arc::new(LastOnlineWorker::new(LastOnlineService::new(
        LastOnlineDefaultTime,
        RedisLastOnlineRepo::new(last_online_connection),
    )));
    let pgpool = PgPoolOptions::new()
        .min_connections(3)
        .max_connections(20)
        .connect(config.macro_db_url.as_ref())
        .await?;

    let stream_service = RedisPostgresStreamRepo::new((*redis_client).clone(), pgpool.clone());
    let stream_manager = RedisPostgresStreamManager::new(stream_service.obj());

    let background = TaskTracker::new();
    let shutdown = CancellationToken::new();
    let seen_recorder = service::seen::SeenRecorder::start(
        activity::outbound::pg_activity_repo::PgActivityRepo::new(pgpool.clone()),
        &background,
        shutdown.clone(),
    );

    let fanout_gateway_id: Arc<str> = Arc::from(uuid::Uuid::new_v4().to_string());
    let access_repo = PgAccessRepository::new(pgpool.clone());
    let access_repo = if workspace_sessions.is_some() {
        access_repo.with_fresh_memberships()
    } else {
        access_repo
    };
    let context = context::ApiContext {
        connection_manager,
        entity_access: Arc::new(EntityAccessServiceImpl::new(access_repo)),
        workspace_sessions,
        fanout_gateway_id: Arc::clone(&fanout_gateway_id),
        redis_client: Arc::clone(&redis_client),
        redis_connection,
        frecency_ingestor_service: EventIngestorImpl::new(FrecencyPgStorage::new(pgpool.clone())),
        stream_manager,
        last_online_worker,
        seen_recorder,
    };

    tokio::spawn(poll_messages(context.clone()));
    tokio::spawn(service::fanout::poll_outbound(context.clone()));
    tokio::spawn(service::fanout::heartbeat_loop(
        context.redis_connection.clone(),
        fanout_gateway_id,
    ));

    let config = Arc::new(config);
    let authorization_state = MacroAuthorizationState::new(Arc::new(AuthorizationService::new(
        MacroAuthJwtValidator::new(jwt_args.clone()),
        InternalAuthConfig {
            api_key: config.internal_api_key.to_string(),
            default_user_id: None,
        },
        macro_authorization::NoBotAuthorizer,
        PgUserApiKeyAuthorizer::new(PgUserApiKeyAuthorizationRepo::new(pgpool.clone())),
    )));

    let correlation = agent_correlation::inbound::CorrelationState::new(pgpool.clone(), jwt_args);
    let app = router(AppState {
        context,
        config: Arc::clone(&config),
        authorization_state,
        frecency_worker: Arc::new(FrecencyAggregatorWorkerHandle::new_worker(
            PullAggregatorImpl::new(FrecencyPgProcessor::new(pgpool), DefaultTime),
            Duration::from_secs(60),
        )),
    })
    .layer(MacroRequestIdAndTracingLayer::new(Duration::from_millis(200)).into_inner())
    .layer(cors)
    .layer(axum::middleware::from_fn_with_state(
        correlation,
        agent_correlation::inbound::propagate,
    ));

    tracing::info!(
        "connection gateway is up and running with environment {:?} on port {}",
        config.environment,
        config.port
    );

    let listener = tokio::net::TcpListener::bind(format!("0.0.0.0:{}", config.port))
        .await
        .context("failed to bind to port")?;

    let served = axum::serve(listener, app.into_make_service())
        .await
        .context("failed to serve");

    // Reached only when serving fails: there is no graceful shutdown, so a
    // stopped instance exits without this and its last round of seen marks
    // (at most `FLUSH_EVERY`) is never written. Its clients reconnect to
    // another instance, which marks them again on connect.
    shutdown.cancel();
    background.close();
    background.wait().await;

    served
}
