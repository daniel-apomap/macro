use axum::extract::FromRef;
use macro_authorization::{
    MacroAuthJwtValidator, MacroAuthorizationServiceImpl, MacroAuthorizationState,
};
use sqlx::PgPool;

pub(crate) type AuthorizationService = MacroAuthorizationServiceImpl<MacroAuthJwtValidator>;
pub(crate) type ItemPreferences =
    notification::domain::item_preferences::ItemNotificationPreferenceService<
        notification::outbound::item_preferences::PgItemNotificationPreferenceRepository,
    >;
pub(crate) type SectionSettings =
    notification::domain::section_settings::SectionNotificationSettingsService<
        notification::outbound::section_settings::PgSectionNotificationSettingsRepository,
    >;
pub(crate) type ChannelSettings =
    notification::domain::channel_settings::ChannelNotificationSettingsService<
        notification::outbound::channel_settings::PgChannelNotificationSettingsRepository,
    >;
pub(crate) type AgentSessionSettings =
    notification::domain::agent_session_settings::AgentSessionNotificationSettingsService<
        notification::outbound::agent_session_settings::PgAgentSessionNotificationSettingsRepository,
        crate::ping::outbound::entity_access::EntityAccessLinks<
            entity_access::domain::service::EntityAccessServiceImpl<
                entity_access::outbound::PgAccessRepository,
            >,
        >,
    >;

#[derive(Clone, FromRef)]
pub struct ApiContext {
    /// Signed invocation validation and propagation.
    pub correlation: agent_correlation::inbound::CorrelationState,
    pub item_preferences: ItemPreferences,
    pub channel_settings: ChannelSettings,
    pub section_settings: SectionSettings,
    pub(crate) agent_session_settings: AgentSessionSettings,
    pub db: PgPool,
    pub port: usize,
    pub environment: macro_env::Environment,
    pub authorization_state: MacroAuthorizationState<AuthorizationService>,
}

impl ApiContext {
    pub(crate) fn new(
        db: PgPool,
        port: usize,
        environment: macro_env::Environment,
        jwt_args: macro_auth::middleware::decode_jwt::JwtValidationArgs,
        authorization_state: MacroAuthorizationState<AuthorizationService>,
    ) -> Self {
        Self {
            correlation: agent_correlation::inbound::CorrelationState::new(db.clone(), jwt_args),
            item_preferences: ItemPreferences::new(
                notification::outbound::item_preferences::PgItemNotificationPreferenceRepository(
                    db.clone(),
                ),
            ),
            channel_settings: ChannelSettings::new(
                notification::outbound::channel_settings::PgChannelNotificationSettingsRepository(
                    db.clone(),
                ),
            ),
            section_settings: SectionSettings::new(
                notification::outbound::section_settings::PgSectionNotificationSettingsRepository(
                    db.clone(),
                ),
            ),
            agent_session_settings: AgentSessionSettings::new(
                notification::outbound::agent_session_settings::PgAgentSessionNotificationSettingsRepository(
                    db.clone(),
                ),
                crate::ping::outbound::entity_access::EntityAccessLinks(
                    entity_access::domain::service::EntityAccessServiceImpl::new(
                        entity_access::outbound::PgAccessRepository::new(db.clone()),
                    ),
                ),
            ),
            db,
            port,
            environment,
            authorization_state,
        }
    }
}
