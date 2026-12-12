//! Composition for the private harness. Keep hosted adapters in the absence
//! of the workspace model policy, including when PostHog is unavailable.
use std::{collections::HashSet, sync::Arc, time::Duration};

use agent_harness_core::ports::AgentSessionNotifier;
use agent_harness_outbound::notifications::IngressAgentSessionNotifier;
use anyhow::Context;
use connection_gateway_client::ConnectionGatewayClient;
use feature_flags_core::{FeatureFlags, FlagSnapshot, FlagValue};
use feature_flags_outbound::posthog::PostHogFeatureFlags;
use macro_event_broker_core::MacroEventBroker;
use macro_user_id::user_id::MacroUserIdStr;
use notification_core::service::{
    ChannelNotificationAudience, InAppNotificationIngress, SqsNotificationIngress,
};
use notification_outbound::{
    fanout_realtime::FanoutRealtimeSender, kafka_realtime::KafkaRealtimeSender, queue::SqsQueue,
    repository::DbNotificationRepository, websocket::WebSocketGatewayAdapter,
};
use rootcause::Report;
use sqlx::PgPool;

use crate::{config::HostedBrainKeys, scheduling, workspace_models::PgWorkspaceModels};

pub(super) fn brain_keys() -> anyhow::Result<Option<HostedBrainKeys>> {
    agent_loop::self_hosted::check_model_routing().context("model routing is misconfigured")?;
    if agent_loop::self_hosted::strict_routing() {
        return Ok(None);
    }
    let keys = macro_config::ConfigLoader::load::<HostedBrainKeys>()?;
    keys.validate_captcha_keys()?;
    Ok(Some(keys))
}

pub(super) fn model_access(
    pool: &PgPool,
) -> Arc<dyn agent_inmem_core::model_access::InMemModelAccess> {
    if agent_loop::self_hosted::strict_routing() {
        return Arc::new(PgWorkspaceModels::new(pool.clone()));
    }
    let permissions = roles_and_permissions_outbound::pgpool::MacroDB::new(pool.clone());
    Arc::new(agent_inmem_core::model_access::PermissionModelAccess::new(
        roles_and_permissions_core::service::UserRolesAndPermissionsServiceImpl::new(permissions),
    ))
}

/// Session lifecycle notifications have a session audience, never a channel.
/// Fail closed if a future producer adds a channel to this transport.
struct SessionAudience;

impl ChannelNotificationAudience for SessionAudience {
    async fn members(&self, _: uuid::Uuid) -> Result<HashSet<MacroUserIdStr<'static>>, Report> {
        Ok(HashSet::new())
    }
}

pub(super) fn session_notifier(
    hosted: &Arc<SqsNotificationIngress<SqsQueue>>,
    pool: &PgPool,
    gateway: &ConnectionGatewayClient,
    broker: impl MacroEventBroker + 'static,
) -> Arc<dyn AgentSessionNotifier> {
    if !agent_loop::self_hosted::strict_routing() {
        return Arc::new(IngressAgentSessionNotifier::new(hosted.clone()));
    }
    let ingress = InAppNotificationIngress::new(
        DbNotificationRepository::new(pool.clone()),
        FanoutRealtimeSender::new(
            WebSocketGatewayAdapter {
                gateway: gateway.clone(),
            },
            KafkaRealtimeSender::new(broker),
        ),
        SessionAudience,
        notification_core::section_settings::NoChannelSections,
    );
    Arc::new(IngressAgentSessionNotifier::new(Arc::new(ingress)))
}

#[derive(Clone)]
pub(super) enum RoutineFlags {
    Workspace,
    Hosted(PostHogFeatureFlags),
}

impl FeatureFlags for RoutineFlags {
    async fn load(&self, user: &MacroUserIdStr<'_>) -> Result<FlagSnapshot, Report> {
        match self {
            Self::Hosted(flags) => flags.load(user).await,
            Self::Workspace => Ok(FlagSnapshot::new(
                [
                    scheduled_action_core::event_rollout::EVENT_ROUTINES_FLAG,
                    scheduled_action_core::suggestions::ROUTINE_SUGGESTIONS_FLAG,
                ]
                .map(|key| (key.to_owned(), FlagValue::Boolean(true))),
            )),
        }
    }
}

pub(super) fn routine_flags(
    config: &scheduling::config::Config,
) -> anyhow::Result<Option<RoutineFlags>> {
    if agent_loop::self_hosted::strict_routing() {
        return Ok(Some(RoutineFlags::Workspace));
    }
    config
        .posthog_api_key
        .value()
        .map(|key| {
            PostHogFeatureFlags::new(
                config
                    .posthog_host
                    .value()
                    .unwrap_or("https://us.i.posthog.com"),
                key.to_owned(),
                Duration::from_secs(3),
                config.environment,
            )
            .map(RoutineFlags::Hosted)
        })
        .transpose()
        .map_err(|error| anyhow::anyhow!("invalid routine feature flag configuration: {error}"))
}
