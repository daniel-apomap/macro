//! This capability is mounted only on the existing private sync listener.

use std::time::Duration;

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use uuid::Uuid;

use super::App;
use crate::api::access_error;

pub(super) fn routes() -> Router<App> {
    Router::new().route("/document/{id}/stage-folder-copy", post(stage))
}

#[tracing::instrument(name = "workspace_sync.stage_copy_request", skip_all, fields(document.id = %source), err)]
async fn stage(
    State(app): State<App>,
    Path(source): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Response, StatusCode> {
    if !app.native_folder_copy_enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let mut values = headers.get_all(header::AUTHORIZATION).iter();
    let permit = values
        .next()
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|value| value.len() <= 2048 && values.next().is_none())
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let ticket = tokio::time::timeout(
        Duration::from_secs(4),
        app.stage_folder_copy(source, permit),
    )
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
    .map_err(access_error)?
    .ok_or(StatusCode::UNPROCESSABLE_ENTITY)?;
    Ok(([(header::CACHE_CONTROL, "no-store")], Json(ticket)).into_response())
}
