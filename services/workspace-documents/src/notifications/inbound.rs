use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{delete, get},
};
use serde::Deserialize;
use uuid::Uuid;

use crate::{api::Member, service::Workspace};

use super::domain::ShareNotificationPage;

pub(crate) fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/workspace/notifications", get(list))
        .route("/dss/workspace/notifications/{event_id}", delete(dismiss))
}

#[derive(Deserialize)]
struct Page {
    before: Option<Uuid>,
}

async fn list(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<Page>,
) -> Result<Json<ShareNotificationPage>, StatusCode> {
    app.notifications
        .list(&member.user, page.before)
        .await
        .map(Json)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
}

async fn dismiss(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(event_id): Path<Uuid>,
) -> Result<StatusCode, StatusCode> {
    app.notifications
        .dismiss(&member.user, event_id)
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(StatusCode::NO_CONTENT)
}
