use std::collections::HashSet;

use macro_user_id::user_id::MacroUserIdStr;
use model_entity::EntityType;
use rootcause::{Report, prelude::ResultExt};
use serde::Serialize;
use uuid::Uuid;

use super::{NotificationAdmission, NotificationIngress, Publication, SendNotificationError};
use crate::domain::{
    models::{
        Notification, NotificationResult, SendNotificationRequest,
        queue_message::ConnGatewayNotification,
    },
    ports::{NotificationRepository, RealtimeSender},
    section_settings::ChannelSectionMembershipReader,
};

/// Fresh membership for channel notifications. An explicit mention does not
/// give an outsider access to private workspace channel content.
pub trait ChannelNotificationAudience: Send + Sync + 'static {
    /// Active user participants of this channel, not cached grants.
    fn members(
        &self,
        channel_id: Uuid,
    ) -> impl Future<Output = Result<HashSet<MacroUserIdStr<'static>>, Report>> + Send;
}

/// Persist in-app notifications and send the existing realtime payload.
/// Email-only and device-only requests are not written as in-app notifications.
/// There is no delivery queue, digest state machine, or provider fallback.
pub struct InAppNotificationIngress<N, R, A, M> {
    admission: NotificationAdmission<N, M>,
    realtime: R,
    audience: A,
}

impl<N, R, A, M> InAppNotificationIngress<N, R, A, M> {
    /// Construct the in-app ingress with the same repository and section policy
    /// as hosted ingress. A transport failure leaves the stored notification readable
    /// and returns an error; a retry with the same ID can publish it again.
    pub fn new(repository: N, realtime: R, audience: A, channel_sections: M) -> Self {
        Self {
            admission: NotificationAdmission {
                repository,
                channel_sections,
            },
            realtime,
            audience,
        }
    }
}

impl<N, R, A, M> NotificationIngress for InAppNotificationIngress<N, R, A, M>
where
    N: NotificationRepository + 'static,
    R: RealtimeSender,
    A: ChannelNotificationAudience,
    M: ChannelSectionMembershipReader,
{
    #[tracing::instrument(
        name = "notification.in_app.send",
        skip_all,
        fields(notification_id = %req.uuid_to_write, event_type = req.req.notification.tag.as_ref()),
        err
    )]
    async fn send_notification<
        'a,
        T: Notification + Clone,
        U: Serialize + Send + Sync + 'static,
    >(
        &'a self,
        mut req: SendNotificationRequest<'a, T, U>,
    ) -> Result<Option<NotificationResult<'a>>, Report<SendNotificationError>> {
        if !req.send_conn_gateway {
            return Ok(None);
        }
        req.build_apns = None;
        req.build_email = None;

        let channel_members = if req.req.notification_entity.entity_type == EntityType::Channel {
            let channel_id = req
                .req
                .notification_entity
                .entity_id
                .parse::<Uuid>()
                .context(SendNotificationError::Other)?;
            Some(
                self.audience
                    .members(channel_id)
                    .await
                    .context(SendNotificationError::Other)?,
            )
        } else {
            None
        };

        let notification_id = req.uuid_to_write;
        let (req, publication) = self
            .admission
            .prepare(req, channel_members.as_ref())
            .await
            .context(SendNotificationError::Other)?;
        let rows = match publication {
            Publication::Pending(rows) => rows,
            Publication::Finished(result) => return Ok(result),
        };

        // The withdrawal may have committed after the insert. Keep the same
        // check as queued egress before sending an access-request alert.
        let event_type = req.req.notification.tag.as_ref();
        if matches!(
            event_type,
            "channel_access_requested" | "entity_access_requested"
        ) && self
            .admission
            .repository
            .notification_is_withdrawn(notification_id)
            .await
            .context(SendNotificationError::Other)?
        {
            return Ok(None);
        }

        let mut delivery = ConnGatewayNotification::clone_from_request(notification_id, &req);
        let first = rows
            .first()
            .ok_or_else(|| rootcause::report!("create_notification returned empty Vec"))
            .context(SendNotificationError::Other)?;
        delivery.notif.created_at = first.created_at;
        delivery.notif.updated_at = first.updated_at;
        self.realtime
            .send_notifications(&delivery.recipients, &delivery.notif)
            .await
            .context(SendNotificationError::Other)?;
        self.admission
            .repository
            .complete_notification_publication(notification_id)
            .await
            .context(SendNotificationError::Other)?;

        Ok(Some(NotificationResult {
            notification_id,
            notified_recipients: req.req.recipient_ids,
        }))
    }
}
