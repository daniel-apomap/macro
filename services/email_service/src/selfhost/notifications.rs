//! `EMAIL_NOTIFICATION_INGRESS=in_app`: new-mail and reconnect notifications
//! from the mailbox projection are stored in MacroDB and published to open
//! browsers through the connection gateway, as DSS does with
//! `DSS_IN_APP_NOTIFICATIONS_ENABLED`, instead of the SQS notification queue
//! that no self-hosted service consumes. Recipients are the inbox's owner
//! and viewers the projection names; the notification service's mute,
//! unsubscribe and per-type settings apply. There are no push or email
//! notifications.

use std::{collections::HashSet, sync::Arc};

use channel_labels::outbound::section_membership::PgChannelSectionMembership;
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

use crate::composition::workers::PubSubEventBroker;

type InApp = InAppNotificationIngress<
    DbNotificationRepository<PgPool>,
    FanoutRealtimeSender<
        WebSocketGatewayAdapter<ConnectionGatewayClient>,
        KafkaRealtimeSender<PubSubEventBroker>,
    >,
    NoChannels,
    PgChannelSectionMembership,
>;

/// The notification transport the projection uses.
#[derive(Clone)]
pub enum MailNotifications {
    /// The SQS notification queue (hosted).
    Hosted(Arc<SqsNotificationIngress<SqsQueue>>),
    /// MacroDB and the connection gateway.
    InApp(Arc<InApp>),
}

impl MailNotifications {
    /// Store notifications with `db` and publish them through the gateway
    /// at `gateway_url` and the event broker.
    pub fn in_app(
        db: PgPool,
        internal_key: String,
        gateway_url: String,
        broker: PubSubEventBroker,
    ) -> Self {
        Self::InApp(Arc::new(InAppNotificationIngress::new(
            DbNotificationRepository::new(db.clone()),
            FanoutRealtimeSender::new(
                WebSocketGatewayAdapter {
                    gateway: ConnectionGatewayClient::new(internal_key, gateway_url),
                },
                KafkaRealtimeSender::new(broker),
            ),
            NoChannels,
            PgChannelSectionMembership(db),
        )))
    }
}

impl NotificationIngress for MailNotifications {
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
            // The in-app ingress stores and publishes only gateway
            // deliveries. Hosted mail marks only Focus "signal" mail for the
            // gateway and leaves the rest to the queued notification
            // service, which does not run here, so every new-mail
            // notification goes to the gateway. Muted, unsubscribed and
            // type-disabled recipients are still filtered out on admission.
            Self::InApp(ingress) => ingress.send_notification(request.with_conn_gateway()).await,
        }
    }
}

/// Mail notifications name users and threads, never a channel.
pub struct NoChannels;

impl ChannelNotificationAudience for NoChannels {
    async fn members(&self, _channel_id: Uuid) -> Result<HashSet<MacroUserIdStr<'static>>, Report> {
        Ok(HashSet::new())
    }
}
