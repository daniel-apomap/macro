//! In-app REST settings and notification state. DSS owns notification ingress.

use std::{collections::HashMap, sync::Arc};

use ::notification_core::{
    models::queue_message::{QueueMessage, RawQueueMessage},
    ports::{NotificationQueue, SnsEndpointManager},
    service::{NotificationReaderService, PlatformArnConfig},
};
use ::notification_inbound::{
    http::NotificationRouterState, notification_events_listener::NotificationEventsListener,
};
use ::notification_outbound::{
    fanout_notification_realtime::FanoutNotificationRealtimePublisher,
    kafka_notification_realtime::KafkaNotificationRealtimePublisher,
    notification_events::PgNotificationEventsReceiver,
    repository::DbNotificationRepository,
    websocket::WebSocketGatewayAdapter,
};
use connection_gateway_client::ConnectionGatewayClient;
use anyhow::Context;
use hmac::{Hmac, Mac};
use macro_auth::middleware::decode_jwt::JwtValidationArgs;
use macro_authorization_core::{
    models::InternalAuthConfig,
    ports::{NoBotAuthorizer, NoUserApiKeyAuthorizer},
};
use macro_authorization_inbound::MacroAuthorizationState;
use macro_authorization_outbound::MacroAuthJwtValidator;
use macro_env::Environment;
use macro_event_broker_core::service::MacroEventBrokerService;
use macro_event_broker_outbound::{
    kafka_event_publisher::KafkaEventPublisher, spawner::GlobalSpawner,
};
use service_urls::ConnectionGatewayUrl;
use rootcause::Report;
use secretsmanager_client::SecretManager;
use serde::Serialize;
use sha2::Sha256;
use sqlx::postgres::PgPoolOptions;

use crate::api::{
    context::{ApiContext, AuthorizationService},
    user_notification::BLOCKABLE_NOTIFICATIONS,
};
use crate::{api, config::WorkspaceConfig};

pub(crate) async fn serve(config: WorkspaceConfig) -> anyhow::Result<()> {
    let environment = Environment::new_or_prod();
    anyhow::ensure!(
        matches!(environment, Environment::Production)
            && macro_env_var::maybe_read_env("MACRO_SECRETS_DIRECTORY").is_some(),
        "workspace notifications require production auth and mounted secrets",
    );
    let gateway_url = ConnectionGatewayUrl::new_for_environment(environment)?;
    anyhow::ensure!(
        gateway_url.inner().owned_inner().is_some(),
        "workspace notifications require OVERRIDE_CONNECTION_GATEWAY_URL",
    );

    let db = PgPoolOptions::new()
        .max_connections(8)
        .connect(config.database_url.as_ref())
        .await
        .context("could not connect to workspace MacroDB")?;
    let broker = MacroEventBrokerService::new(
        KafkaEventPublisher::new(config.kafka_brokers.as_ref())
            .context("could not create workspace notification publisher")?,
        GlobalSpawner,
    );
    let gateway =
        ConnectionGatewayClient::new(config.internal_api_key.to_string(), gateway_url.to_string());
    let realtime = || {
        FanoutNotificationRealtimePublisher::new(
            WebSocketGatewayAdapter {
                gateway: gateway.clone(),
            },
            KafkaNotificationRealtimePublisher::new(broker.clone()),
        )
    };

    let aws_config = macro_aws_config::get_macro_aws_config().await;
    let secrets = secretsmanager_client::SecretsManager::new(aws_sdk_secretsmanager::Client::new(
        &aws_config,
    ));
    let jwt_args = JwtValidationArgs::new_with_secret_manager(environment, &secrets).await?;
    let signing_key = secrets.get_secret_value(config.url_signing_hmac).await?;
    let hmac_key = Hmac::<Sha256>::new_from_slice(signing_key.as_bytes())
        .map_err(|_| anyhow::anyhow!("invalid workspace notification signing key"))?;
    let authorization_state = MacroAuthorizationState::new(Arc::new(AuthorizationService::new(
        MacroAuthJwtValidator::new(jwt_args.clone()),
        InternalAuthConfig {
            api_key: config.internal_api_key.to_string(),
            default_user_id: None,
        },
        NoBotAuthorizer,
        NoUserApiKeyAuthorizer,
    )));

    let reader = NotificationReaderService {
        repository: DbNotificationRepository::new(db.clone()),
        queue: DisabledProviders,
        sns_endpoint: DisabledProviders,
        platform_config: PlatformArnConfig::disabled(),
        realtime: realtime(),
    };
    let mut delete_listener =
        NotificationEventsListener::new(PgNotificationEventsReceiver::new(db.clone()), realtime());
    let listener = tokio::spawn(async move { delete_listener.run().await });

    let result = api::setup_and_serve(
        ApiContext::new(
            db,
            config.port,
            environment,
            jwt_args,
            authorization_state.clone(),
        ),
        NotificationRouterState::new(
            reader,
            &BLOCKABLE_NOTIFICATIONS,
            hmac_key,
            authorization_state,
        ),
        None,
    )
    .await;
    listener.abort();
    result
}

// A topology with no queue or devices must not silently accept provider work.
struct DisabledProviders;

impl NotificationQueue for DisabledProviders {
    async fn publish<'a, T: Serialize + Send + Sync, U: Serialize + Send + Sync>(
        &self,
        _: Vec<QueueMessage<'a, T, U>>,
    ) -> Result<(), Report> {
        rootcause::bail!("no workspace notification delivery queue");
    }

    async fn receive_messages(&self) -> Result<Vec<RawQueueMessage>, Report> {
        rootcause::bail!("no workspace notification delivery queue");
    }

    async fn delete_message(&self, _: &str) -> Result<(), Report> {
        rootcause::bail!("no workspace notification delivery queue");
    }
}

impl SnsEndpointManager for DisabledProviders {
    async fn create_platform_endpoint(&self, _: &str, _: &str) -> Result<String, Report> {
        rootcause::bail!("workspace push registration is disabled");
    }

    async fn get_endpoint_attributes(&self, _: &str) -> Result<HashMap<String, String>, Report> {
        rootcause::bail!("workspace push registration is disabled");
    }

    async fn set_endpoint_attributes(
        &self,
        _: &str,
        _: HashMap<String, String>,
    ) -> Result<(), Report> {
        rootcause::bail!("workspace push registration is disabled");
    }

    async fn delete_endpoint(&self, _: &str) -> Result<(), Report> {
        rootcause::bail!("workspace push registration is disabled");
    }
}
