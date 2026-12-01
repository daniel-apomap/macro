//! There is no hosted notification gateway in this service. Task
//! notifications report an error instead of reaching one.
use notification::domain::{
    models::{Notification, NotificationResult, SendNotificationRequest},
    service::{NotificationIngress, SendNotificationError},
};
use serde::Serialize;

pub(crate) struct NoDelivery;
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
