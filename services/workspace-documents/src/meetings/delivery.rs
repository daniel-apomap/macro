//! There is no hosted notification gateway in the private profile. Room and
//! participant updates go over LiveKit; invitations are shared as links.
use connection::domain::{
    models::{ConnectionError, InvalidationEvent},
    ports::ConnectionService,
};
use macro_user_id::user_id::MacroUserIdStr;
use notification::domain::{
    models::{Notification, NotificationResult, SendNotificationRequest},
    service::{NotificationIngress, SendNotificationError},
};
use serde::Serialize;

pub(crate) struct NoDelivery;
impl ConnectionService for NoDelivery {
    async fn send_invalidation_event<'a, T: std::fmt::Debug + Serialize + Send>(
        &self,
        _: InvalidationEvent<'a, T>,
    ) -> Result<(), ConnectionError> {
        Ok(())
    }
    async fn send_channel_message<'a>(
        &self,
        _: &[MacroUserIdStr<'a>],
        _: &str,
        _: serde_json::Value,
    ) -> Result<(), ConnectionError> {
        Ok(())
    }
}
impl NotificationIngress for NoDelivery {
    async fn send_notification<
        'a,
        T: Notification + Clone + 'static,
        U: Serialize + Send + Sync + 'static,
    >(
        &'a self,
        _: SendNotificationRequest<'a, T, U>,
    ) -> Result<Option<NotificationResult<'a>>, rootcause::Report<SendNotificationError>> {
        Err(rootcause::report!(SendNotificationError::Other))
    }
}
