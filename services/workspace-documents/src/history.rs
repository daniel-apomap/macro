//! The standard Markdown history UI checks out versions locally. Give it the
//! full durable Loro snapshot, never the disposable shallow cache entry.
use crate::{
    api::{EditorMember, access_error},
    service::Workspace,
    store::{self, Replica},
};
use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, State},
    http::{StatusCode, header},
    response::IntoResponse,
    routing::get,
};
use entity_access_core::models::{EntityAccessReceipt, ViewAccessLevel};
use loro::ExportMode;
use shared_types::sync_service::DocumentMetadata;
use std::sync::Arc;
use uuid::Uuid;

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/sync/document/{id}/snapshot", get(snapshot))
        .route("/sync/document/{id}/raw", get(raw))
        .route("/sync/document/{id}/metadata", get(peers))
}

impl Workspace {
    async fn history_replica(
        &self,
        view: &EntityAccessReceipt<ViewAccessLevel>,
    ) -> Result<Replica, StatusCode> {
        let mut replica = Replica::new();
        store::refresh(&self.pool, view, &mut replica)
            .await
            .map_err(|e| {
                tracing::warn!(error=%e,"could not load document history");
                StatusCode::SERVICE_UNAVAILABLE
            })?;
        Ok(replica)
    }
    async fn history_metadata(
        &self,
        view: &EntityAccessReceipt<ViewAccessLevel>,
    ) -> Result<DocumentMetadata, StatusCode> {
        store::metadata(&self.pool, view)
            .await
            .map_err(|e| match e {
                store::management::RoomError::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
                _ => StatusCode::SERVICE_UNAVAILABLE,
            })
    }
}

#[tracing::instrument(skip_all,fields(document.id=%id),err)]
async fn raw(
    State(app): State<Arc<Workspace>>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, StatusCode> {
    let view = app
        .receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    let state = app
        .history_replica(&view)
        .await?
        .editor_state()
        .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY)?;
    Ok(Json(state))
}

#[tracing::instrument(skip_all,fields(document.id=%id),err)]
async fn snapshot(
    State(app): State<Arc<Workspace>>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, StatusCode> {
    let view = app
        .receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    let bytes = app
        .history_replica(&view)
        .await?
        .doc
        .export(ExportMode::Snapshot)
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    Ok((
        [(header::CONTENT_TYPE, "application/octet-stream")],
        Bytes::from(bytes),
    ))
}
#[tracing::instrument(skip_all,fields(document.id=%id),err)]
async fn peers(
    State(app): State<Arc<Workspace>>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<Json<DocumentMetadata>, StatusCode> {
    let view = app
        .receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    app.history_metadata(&view).await.map(Json)
}
