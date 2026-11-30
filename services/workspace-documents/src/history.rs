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
    extract::{Path, Query, State},
    http::{StatusCode, header},
    response::IntoResponse,
    routing::{get, post},
};
use documents::domain::{
    content::{DocumentContent, DocumentContentLocation},
    models::{CopyDocumentQueryParams, CopyDocumentRequest, CopyDocumentResponse},
    response::{DocumentResponse, DocumentResponseMetadataWithContent},
};
use entity_access::domain::models::{EntityAccessReceipt, ViewAccessLevel};
use loro::{ExportMode, ID};
use model::sync_service::DocumentMetadata;
use std::{borrow::Cow, sync::Arc};
use uuid::Uuid;

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/sync/document/{id}/snapshot", get(snapshot))
        .route("/sync/document/{id}/raw", get(raw))
        .route("/sync/document/{id}/metadata", get(peers))
        .route("/dss/documents/{id}/copy", post(fork))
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
    async fn fork_version(
        &self,
        view: EntityAccessReceipt<ViewAccessLevel>,
        req: CopyDocumentRequest,
    ) -> Result<CopyDocumentResponse, StatusCode> {
        let replica = self.history_replica(&view).await?;
        if !replica.is_markdown() {
            return Err(StatusCode::UNPROCESSABLE_ENTITY);
        }
        let doc = replica.doc;
        let frontiers = if let Some(v) = req.version_id {
            let op = ID::new(
                v.peer.parse().map_err(|_| StatusCode::BAD_REQUEST)?,
                v.counter,
            );
            if op.counter < 0 || !doc.oplog_vv().includes_id(op) {
                return Err(StatusCode::BAD_REQUEST);
            }
            loro::Frontiers::from(op)
        } else {
            doc.state_frontiers()
        };
        // Only the state at the chosen version belongs in the new note. A
        // future recipient of the copy must not receive the source's edit log.
        let selected = doc
            .fork_at(&frontiers)
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        let seed = selected
            .export(ExportMode::ShallowSnapshot(Cow::Owned(
                selected.state_frontiers(),
            )))
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        if seed.len() > store::MAX_UPDATE {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        let (created, _) = self
            .create_from_seed(
                view.acting_user_id().ok_or(StatusCode::FORBIDDEN)?,
                req.document_name,
                None,
                false,
                seed,
                None,
            )
            .await
            .map_err(|e| {
                tracing::warn!(error=%e,"could not fork history");
                StatusCode::SERVICE_UNAVAILABLE
            })?;
        Ok(CopyDocumentResponse {
            error: false,
            data: DocumentResponse {
                document_metadata: DocumentResponseMetadataWithContent::new(
                    created.document_metadata,
                    DocumentContent::ready(DocumentContentLocation::SyncService),
                ),
                presigned_url: None,
            },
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
#[tracing::instrument(skip_all,fields(document.id=%id),err)]
async fn fork(
    State(app): State<Arc<Workspace>>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
    Query(query): Query<CopyDocumentQueryParams>,
    Json(req): Json<CopyDocumentRequest>,
) -> Result<Json<CopyDocumentResponse>, StatusCode> {
    if query.version_id.is_some() {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let view = app
        .receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    app.fork_version(view, req).await.map(Json)
}
