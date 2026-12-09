//! Revisioned state and update requests, using upstream's wire format. DSS
//! reads and writes form drafts with its internal key and a user-less service
//! token. The AI editing worker reads and writes document rooms with only the
//! document token DSS minted for its edit.
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use entity_access::domain::models::{EditAccessLevel, ViewAccessLevel};
use forms::domain::collaboration::{MAXIMUM_DOCUMENT_BYTES, MAXIMUM_REVISION_BYTES};
use loro::ExportMode;
use models_permissions::share_permission::access_level::AccessLevel;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{App, Internal, bearer, worker_grant};
use crate::{
    api::access_error,
    service::Workspace,
    store::{
        self, Replica, Writer, form,
        surface::{check_size, decode_revision, encoded_revision},
    },
};

const MAX_UPDATE_BODY: usize =
    4 * (MAXIMUM_DOCUMENT_BYTES.div_ceil(3) + MAXIMUM_REVISION_BYTES.div_ceil(3)) + 1024;

pub(super) fn routes() -> Router<App> {
    Router::new()
        .route("/document/{id}/state", get(state))
        .route(
            "/document/{id}/update",
            post(update).layer(DefaultBodyLimit::max(MAX_UPDATE_BODY)),
        )
}

impl IntoResponse for form::Error {
    fn into_response(self) -> Response {
        use form::Error;
        match self {
            Error::NotFound => StatusCode::NOT_FOUND,
            Error::AlreadyInitialized | Error::Conflict => StatusCode::CONFLICT,
            Error::Invalid => StatusCode::BAD_REQUEST,
            Error::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Error::Storage(_) | Error::Snapshot => StatusCode::SERVICE_UNAVAILABLE,
        }
        .into_response()
    }
}

fn authorize_form(
    app: &Workspace,
    headers: &HeaderMap,
    id: Uuid,
    minimum: AccessLevel,
) -> Result<(), StatusCode> {
    if !app.form_rooms_enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let level = app
        .form_service_level(bearer(headers)?, id)
        .ok_or(StatusCode::UNAUTHORIZED)?;
    if level < minimum {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct StateQuery {
    #[serde(default)]
    shallow: bool,
}

#[derive(Serialize)]
struct StateResponse {
    snapshot: String,
    revision: String,
}

async fn state(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    Query(query): Query<StateQuery>,
    internal: Option<Extension<Internal>>,
    headers: HeaderMap,
) -> Result<Json<StateResponse>, Response> {
    let (snapshot, revision) = if internal.is_some() {
        authorize_form(&app, &headers, id, AccessLevel::View)
            .map_err(IntoResponse::into_response)?;
        let state = form::snapshot(&app.pool, id, query.shallow)
            .await
            .map_err(IntoResponse::into_response)?;
        (state.snapshot, state.revision)
    } else {
        document_state(&app, &headers, id, query.shallow).await?
    };
    Ok(Json(StateResponse {
        snapshot: STANDARD.encode(snapshot),
        revision: STANDARD.encode(revision),
    }))
}

/// Read one consistent revision of a document room into a fresh replica.
/// Returns the snapshot and its encoded oplog version, the revision a
/// subsequent update names.
async fn document_state(
    app: &Workspace,
    headers: &HeaderMap,
    id: Uuid,
    shallow: bool,
) -> Result<(Vec<u8>, Vec<u8>), Response> {
    let grant = worker_grant(app, headers, id).map_err(IntoResponse::into_response)?;
    let receipt = app
        .grant_receipt::<ViewAccessLevel>(id, &grant)
        .await
        .map_err(|error| access_error(error).into_response())?;
    let mut room = Replica::new();
    store::refresh(&app.pool, &receipt, &mut room)
        .await
        .map_err(|error| {
            tracing::warn!(document.id = %id, ?error, "document room read failed");
            StatusCode::SERVICE_UNAVAILABLE.into_response()
        })?;
    let doc = &room.doc;
    let frontiers = doc.state_frontiers();
    let mode = if shallow {
        ExportMode::shallow_snapshot(&frontiers)
    } else {
        ExportMode::Snapshot
    };
    let snapshot = doc
        .export(mode)
        .map_err(|_| form::Error::Snapshot.into_response())?;
    check_size(&snapshot, store::MAX_SNAPSHOT).map_err(IntoResponse::into_response)?;
    let revision = encoded_revision(doc).map_err(IntoResponse::into_response)?;
    Ok((snapshot, revision))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct UpdateRequest {
    expected_revision: String,
    update: String,
}

#[derive(Serialize)]
struct UpdateResponse {
    revision: String,
    applied: bool,
}

async fn update(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    internal: Option<Extension<Internal>>,
    headers: HeaderMap,
    Json(request): Json<UpdateRequest>,
) -> Result<Json<UpdateResponse>, Response> {
    let (revision, applied) = if internal.is_some() {
        authorize_form(&app, &headers, id, AccessLevel::Edit)
            .map_err(IntoResponse::into_response)?;
        let expected = decode(&request.expected_revision, MAXIMUM_REVISION_BYTES)?;
        let delta = decode(&request.update, MAXIMUM_DOCUMENT_BYTES)?;
        let result = form::write_service(&app.pool, id, &expected, &delta)
            .await
            .map_err(IntoResponse::into_response)?;
        (result.revision, result.applied)
    } else {
        document_update(&app, &headers, id, &request).await?
    };
    Ok(Json(UpdateResponse {
        revision: STANDARD.encode(revision),
        applied,
    }))
}

/// Apply one update to a document room if the room is still at `expected`.
/// The writer needs Edit in both the grant and the current ACL, so a
/// commenter has no path to a full edit. Peers are attributed to the grant's
/// human user, like a proxied socket's writes.
async fn document_update(
    app: &Workspace,
    headers: &HeaderMap,
    id: Uuid,
    request: &UpdateRequest,
) -> Result<(Vec<u8>, bool), Response> {
    let grant = worker_grant(app, headers, id).map_err(IntoResponse::into_response)?;
    let receipt = app
        .grant_receipt::<EditAccessLevel>(id, &grant)
        .await
        .map_err(|error| access_error(error).into_response())?;
    let expected = decode(&request.expected_revision, MAXIMUM_REVISION_BYTES)?;
    let expected = decode_revision(&expected).map_err(IntoResponse::into_response)?;
    let delta = decode(&request.update, store::MAX_UPDATE)?;
    let mut room = Replica::new();
    let applied = store::append(
        &app.pool,
        Writer::Full(receipt),
        &mut room,
        &[&delta],
        &app.lexical,
        Some(&expected),
    )
    .await
    .map_err(|error| update_error(id, error))?;
    let revision = encoded_revision(&room.doc).map_err(IntoResponse::into_response)?;
    Ok((revision, applied))
}

/// A stale revision is a conflict and a database failure is retryable. Any
/// other store failure is an update the room refused.
fn update_error(id: Uuid, error: anyhow::Error) -> Response {
    if error.is::<store::Conflict>() {
        return StatusCode::CONFLICT.into_response();
    }
    tracing::warn!(document.id = %id, ?error, "document room update failed");
    if error.is::<sqlx::Error>() {
        StatusCode::SERVICE_UNAVAILABLE
    } else {
        StatusCode::BAD_REQUEST
    }
    .into_response()
}

fn decode(encoded: &str, limit: usize) -> Result<Vec<u8>, Response> {
    if encoded.len() > limit.div_ceil(3) * 4 {
        return Err(StatusCode::PAYLOAD_TOO_LARGE.into_response());
    }
    let bytes = STANDARD
        .decode(encoded)
        .map_err(|_| StatusCode::BAD_REQUEST.into_response())?;
    if bytes.len() > limit {
        return Err(StatusCode::PAYLOAD_TOO_LARGE.into_response());
    }
    Ok(bytes)
}
