//! Revisioned service requests for form drafts, using DSS's existing client.
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use forms::domain::collaboration::{MAXIMUM_DOCUMENT_BYTES, MAXIMUM_REVISION_BYTES};
use models_permissions::share_permission::access_level::AccessLevel;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::App;
use crate::{service::Workspace, store::form};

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

fn authorize(
    app: &Workspace,
    headers: &HeaderMap,
    id: Uuid,
    minimum: AccessLevel,
) -> Result<(), StatusCode> {
    if !app.form_rooms_enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let values = headers.get_all(header::AUTHORIZATION);
    let mut values = values.iter();
    let token = values
        .next()
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|_| values.next().is_none())
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let level = app
        .form_service_level(token, id)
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
    headers: HeaderMap,
) -> Result<Json<StateResponse>, Response> {
    authorize(&app, &headers, id, AccessLevel::View).map_err(IntoResponse::into_response)?;
    let state = form::snapshot(&app.pool, id, query.shallow)
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(Json(StateResponse {
        snapshot: STANDARD.encode(state.snapshot),
        revision: STANDARD.encode(state.revision),
    }))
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
    headers: HeaderMap,
    Json(request): Json<UpdateRequest>,
) -> Result<Json<UpdateResponse>, Response> {
    authorize(&app, &headers, id, AccessLevel::Edit).map_err(IntoResponse::into_response)?;
    let expected = decode(&request.expected_revision, MAXIMUM_REVISION_BYTES)?;
    let delta = decode(&request.update, MAXIMUM_DOCUMENT_BYTES)?;
    let result = form::write_service(&app.pool, id, &expected, &delta)
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(Json(UpdateResponse {
        revision: STANDARD.encode(result.revision),
        applied: result.applied,
    }))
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
