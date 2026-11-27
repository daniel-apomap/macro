//! Private, in-app direct-share notifications. No external delivery adapters.

mod domain;
mod inbound;
mod outbound;

use std::sync::Arc;

use sqlx::PgPool;

use crate::service::Access;
use domain::ShareNotifications;
pub(crate) use inbound::routes;
use outbound::PgShareNotificationRepository;

pub(crate) type WorkspaceNotifications = ShareNotifications<PgShareNotificationRepository, Access>;

pub(crate) fn configured(pool: &PgPool, access: Arc<Access>) -> WorkspaceNotifications {
    ShareNotifications::new(PgShareNotificationRepository(pool.clone()), access)
}
