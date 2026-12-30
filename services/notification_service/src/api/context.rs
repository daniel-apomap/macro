use axum::extract::FromRef;
use sqlx::PgPool;
use {
    macro_authorization_core::service::MacroAuthorizationServiceImpl,
    macro_authorization_inbound::MacroAuthorizationState,
    macro_authorization_outbound::MacroAuthJwtValidator,
};

pub(crate) type AuthorizationService = MacroAuthorizationServiceImpl<MacroAuthJwtValidator>;
pub(crate) type ItemPreferences =
    notification_core::item_preferences::ItemNotificationPreferenceService<
        notification_outbound::item_preferences::PgItemNotificationPreferenceRepository,
    >;
pub(crate) type SectionSettings =
    notification_core::section_settings::SectionNotificationSettingsService<
        notification_outbound::section_settings::PgSectionNotificationSettingsRepository,
    >;
pub(crate) type ChannelSettings =
    notification_core::channel_settings::ChannelNotificationSettingsService<
        notification_outbound::channel_settings::PgChannelNotificationSettingsRepository,
    >;
pub(crate) type OptOut =
    notification_core::opt_out::OptOutService<notification_outbound::opt_out::PgOptOutRepository>;
pub(crate) type AgentSessionSettings =
    notification_core::agent_session_settings::AgentSessionNotificationSettingsService<
        notification_outbound::agent_session_settings::PgAgentSessionNotificationSettingsRepository,
        crate::ping::outbound::entity_access::EntityAccessLinks<
            entity_access_core::service::EntityAccessServiceImpl<
                entity_access_outbound::PgAccessRepository,
            >,
        >,
    >;

#[derive(Clone, FromRef)]
pub struct ApiContext {
    /// Signed invocation validation and propagation.
    pub correlation: agent_correlation_inbound::CorrelationState,
    pub item_preferences: ItemPreferences,
    pub channel_settings: ChannelSettings,
    pub section_settings: SectionSettings,
    pub(crate) agent_session_settings: AgentSessionSettings,
    pub(crate) opt_out: OptOut,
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
            correlation: agent_correlation_inbound::CorrelationState::new(
                agent_correlation_outbound::PgCorrelationRepository(db.clone()),
                jwt_args,
            ),
            item_preferences: ItemPreferences::new(
                notification_outbound::item_preferences::PgItemNotificationPreferenceRepository(
                    db.clone(),
                ),
            ),
            channel_settings: ChannelSettings::new(
                notification_outbound::channel_settings::PgChannelNotificationSettingsRepository(
                    db.clone(),
                ),
            ),
            section_settings: SectionSettings::new(
                notification_outbound::section_settings::PgSectionNotificationSettingsRepository(
                    db.clone(),
                ),
            ),
            agent_session_settings: AgentSessionSettings::new(
                notification_outbound::agent_session_settings::PgAgentSessionNotificationSettingsRepository(
                    db.clone(),
                ),
                crate::ping::outbound::entity_access::EntityAccessLinks(
                    entity_access_core::service::EntityAccessServiceImpl::new(
                        entity_access_outbound::PgAccessRepository::new(db.clone()),
                    ),
                ),
            ),
            opt_out: OptOut::new(notification_outbound::opt_out::PgOptOutRepository(db.clone())),
            db,
            port,
            environment,
            authorization_state,
        }
    }
}
