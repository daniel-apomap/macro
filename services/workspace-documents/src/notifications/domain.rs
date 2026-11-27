use std::{future::Future, sync::Arc};

use entity_access::domain::ports::EntityAccessService;
use macro_user_id::user_id::MacroUserIdStr;
use rootcause::Report;
use serde::Serialize;
use uuid::Uuid;

const PAGE_SIZE: u16 = 20;

pub(crate) struct ShareNotificationCandidate {
    pub(super) event_id: Uuid,
    pub(super) document_id: String,
    pub(super) document_name: Option<String>,
}

pub(crate) trait ShareNotificationRepository: Send + Sync {
    fn page(
        &self,
        user: &MacroUserIdStr<'_>,
        before: Option<Uuid>,
        limit: i64,
    ) -> impl Future<Output = Result<Vec<ShareNotificationCandidate>, Report>> + Send;

    fn dismiss(
        &self,
        user: &MacroUserIdStr<'_>,
        event_id: Uuid,
    ) -> impl Future<Output = Result<(), Report>> + Send;
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct ShareNotificationPage {
    items: Vec<ShareNotification>,
    next_cursor: Option<Uuid>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ShareNotification {
    event_id: Uuid,
    document_id: Uuid,
    document_name: String,
}

pub(crate) struct ShareNotifications<R, A> {
    repo: R,
    access: Arc<A>,
}

impl<R: ShareNotificationRepository, A: EntityAccessService> ShareNotifications<R, A> {
    pub(super) fn new(repo: R, access: Arc<A>) -> Self {
        Self { repo, access }
    }

    #[tracing::instrument(name = "workspace.notifications.list", skip_all, err)]
    pub(super) async fn list(
        &self,
        user: &MacroUserIdStr<'_>,
        before: Option<Uuid>,
    ) -> Result<ShareNotificationPage, Report> {
        let mut rows = self
            .repo
            .page(user, before, i64::from(PAGE_SIZE) + 1)
            .await?;
        // Page over the recipient's stored rows, not just the visible ones.
        // A full page of trashed documents must not hide later results.
        let next_cursor = if rows.len() > usize::from(PAGE_SIZE) {
            rows.truncate(usize::from(PAGE_SIZE));
            rows.last().map(|row| row.event_id)
        } else {
            None
        };

        let live_ids: Vec<_> = rows
            .iter()
            .filter(|row| row.document_name.is_some())
            .map(|row| row.document_id.clone())
            .collect();
        let receipts = self
            .access
            .generate_document_view_access_receipts(user, &live_ids)
            .await
            .map_err(|_| rootcause::report!("could not check share notification access"))?;

        let items = rows
            .into_iter()
            .filter(|row| receipts.contains_key(&row.document_id))
            .filter_map(|row| {
                Some(ShareNotification {
                    event_id: row.event_id,
                    document_id: row.document_id.parse().ok()?,
                    document_name: row.document_name?,
                })
            })
            .collect();
        Ok(ShareNotificationPage { items, next_cursor })
    }

    #[tracing::instrument(name = "workspace.notifications.dismiss", skip_all, fields(%event_id), err)]
    pub(super) async fn dismiss(
        &self,
        user: &MacroUserIdStr<'_>,
        event_id: Uuid,
    ) -> Result<(), Report> {
        self.repo.dismiss(user, event_id).await
    }
}
