use macro_user_id::user_id::MacroUserIdStr;
use rootcause::Report;
use sqlx::PgPool;
use uuid::Uuid;

use super::domain::{ShareNotificationCandidate, ShareNotificationRepository};

pub(crate) struct PgShareNotificationRepository(pub(super) PgPool);

impl ShareNotificationRepository for PgShareNotificationRepository {
    #[tracing::instrument(name = "workspace.notifications.load_page", skip_all, err)]
    async fn page(
        &self,
        user: &MacroUserIdStr<'_>,
        before: Option<Uuid>,
        limit: i64,
    ) -> Result<Vec<ShareNotificationCandidate>, Report> {
        sqlx::query_file_as!(
            ShareNotificationCandidate,
            "src/notifications/outbound/list.sql",
            user.as_ref(),
            before,
            limit,
        )
        .fetch_all(&self.0)
        .await
        .map_err(|_| rootcause::report!("could not load workspace share notifications"))
    }

    async fn dismiss(&self, user: &MacroUserIdStr<'_>, event_id: Uuid) -> Result<(), Report> {
        sqlx::query!(
            "UPDATE workspace_sync.share_notifications SET dismissed_at = now()
             WHERE user_id = $1 AND event_id = $2 AND dismissed_at IS NULL",
            user.as_ref(),
            event_id
        )
        .execute(&self.0)
        .await
        .map_err(|_| rootcause::report!("could not dismiss workspace share notification"))?;
        Ok(())
    }
}
