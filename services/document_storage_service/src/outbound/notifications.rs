//! Notification adapters selected at DSS composition, never as a fallback.
use std::{collections::HashSet, sync::Arc};

use channel_labels_outbound::section_membership::PgChannelSectionMembership;
use entity_access_core::ports::EntityAudienceLookup;
use macro_event_broker_core::MacroEventBroker;
use macro_user_id::user_id::MacroUserIdStr;
use notification::{
    domain::{
        models::{Notification, NotificationResult, SendNotificationRequest},
        service::{
            ChannelNotificationAudience, InAppNotificationIngress, NotificationIngress,
            SendNotificationError, SqsNotificationIngress,
        },
    },
    outbound::{
        fanout_realtime::FanoutRealtimeSender,
        kafka_realtime::KafkaRealtimeSender,
        queue::SqsQueue,
        repository::DbNotificationRepository,
        websocket::{ConnectionGatewayClient, WebSocketGatewayAdapter},
    },
};
use rootcause::Report;
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::api::context::{DssEventBroker, EntityAccessService};

#[cfg(test)]
mod test;

type PrivateIngress<B> = InAppNotificationIngress<
    DbNotificationRepository<PgPool>,
    FanoutRealtimeSender<WebSocketGatewayAdapter<ConnectionGatewayClient>, KafkaRealtimeSender<B>>,
    ActiveChannelMembers,
    PgChannelSectionMembership,
>;

#[derive(Clone)]
pub(crate) enum NotificationIngressAdapter<B = DssEventBroker> {
    Hosted(Arc<SqsNotificationIngress<SqsQueue>>),
    InApp(Arc<PrivateIngress<B>>),
}

impl<B: MacroEventBroker> NotificationIngressAdapter<B> {
    pub(crate) fn in_app(
        db: PgPool,
        internal_key: String,
        gateway_url: String,
        broker: B,
        entity_access: Arc<EntityAccessService>,
    ) -> Self {
        Self::InApp(Arc::new(InAppNotificationIngress::new(
            DbNotificationRepository::new(db.clone()),
            FanoutRealtimeSender::new(
                WebSocketGatewayAdapter {
                    gateway: ConnectionGatewayClient::new(internal_key, gateway_url),
                },
                KafkaRealtimeSender::new(broker),
            ),
            ActiveChannelMembers(entity_access),
            PgChannelSectionMembership(db),
        )))
    }
}

impl<B: MacroEventBroker> NotificationIngress for NotificationIngressAdapter<B> {
    async fn send_notification<
        'a,
        T: Notification + Clone,
        U: Serialize + Send + Sync + 'static,
    >(
        &'a self,
        request: SendNotificationRequest<'a, T, U>,
    ) -> Result<Option<NotificationResult<'a>>, Report<SendNotificationError>> {
        match self {
            Self::Hosted(ingress) => ingress.send_notification(request).await,
            Self::InApp(ingress) => ingress.send_notification(request).await,
        }
    }
}

pub(crate) struct ActiveChannelMembers(Arc<EntityAccessService>);

impl ChannelNotificationAudience for ActiveChannelMembers {
    async fn members(&self, channel_id: Uuid) -> Result<HashSet<MacroUserIdStr<'static>>, Report> {
        Ok(self
            .0
            .get_current_channel_users(&channel_id.to_string())
            .await?
            .into_iter()
            .collect())
    }
}
