//! DSS's private sync transport. Never merge this into `api::router`.
use std::sync::Arc;

use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, Query, Request, State, WebSocketUpgrade},
    http::{HeaderValue, StatusCode, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
};
use bebop::{Record, SubRecord};
use model::sync_service::{DocumentMetadata, PeerWithUserId, SyncServiceVersionID};
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use sync_service_bebop_schema::InitializeFromSnapshotRequest;
use uuid::Uuid;

use crate::{
    api::{Grant, access_error},
    service::Workspace,
    socket,
    store::{self, management::RoomError, surface::Parent},
};

mod folder_copy;
mod form;
#[cfg(test)]
mod test;

pub(crate) const PORT: u16 = 8081;
const KEY_HEADER: &str = "x-internal-auth-key";
const SEED_ENVELOPE_SIZE: usize = InitializeFromSnapshotRequest::MIN_SERIALIZED_SIZE;
type App = Arc<Workspace>;

pub(crate) fn router(app: App, key: HeaderValue) -> Router {
    Router::new()
        .route(
            "/document/{id}/initialize",
            post(initialize).layer(DefaultBodyLimit::max(
                store::MAX_SNAPSHOT + SEED_ENVELOPE_SIZE,
            )),
        )
        .route("/document/{id}/exists", get(exists))
        .route("/document/{id}/raw", get(raw))
        .route("/document/{id}/metadata", get(metadata))
        .route("/document/{id}/copy", post(copy))
        .route("/document/{id}/delete", delete(delete_room))
        .route("/document/{id}/wakeup", get(wakeup).post(wakeup))
        .merge(folder_copy::routes())
        .merge(form::routes())
        .route_layer(middleware::from_fn_with_state(key, require_key))
        // DSS's sync_router forwards only the scoped token. An internal key
        // alone cannot connect a socket.
        .route("/document/{id}/connect", get(connect))
        .with_state(app)
}

async fn require_key(
    State(expected): State<HeaderValue>,
    request: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let keys = request.headers().get_all(KEY_HEADER);
    let mut keys = keys.iter();
    let provided = keys.next().ok_or(StatusCode::UNAUTHORIZED)?;
    if keys.next().is_some() || !bool::from(provided.as_bytes().ct_eq(expected.as_bytes())) {
        return Err(StatusCode::UNAUTHORIZED);
    }
    Ok(next.run(request).await)
}

impl IntoResponse for RoomError {
    fn into_response(self) -> Response {
        match self {
            Self::NotFound => StatusCode::NOT_FOUND.into_response(),
            Self::Conflict | Self::NotPurged => {
                (StatusCode::CONFLICT, self.to_string()).into_response()
            }
            Self::Retired => StatusCode::GONE.into_response(),
            Self::InvalidSnapshot | Self::InvalidVersion | Self::InvalidTarget => {
                StatusCode::BAD_REQUEST.into_response()
            }
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE.into_response(),
            Self::Storage(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        }
    }
}

async fn initialize(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    body: Bytes,
) -> Result<StatusCode, Response> {
    let request = InitializeFromSnapshotRequest::deserialize(&body)
        .map_err(|_| RoomError::InvalidSnapshot.into_response())?;
    if request.snapshot.len() + SEED_ENVELOPE_SIZE != body.len() {
        return Err(RoomError::InvalidSnapshot.into_response());
    }
    match store::management::initialize(&app.pool, &id.to_string(), &request.snapshot).await {
        Ok(()) => {}
        Err(RoomError::NotFound) => initialize_surface(&app, id, &request.snapshot)
            .await
            .map_err(IntoResponse::into_response)?,
        Err(error) => return Err(error.into_response()),
    }
    Ok(StatusCode::OK)
}

/// A surface's own parent selects its room; DSS never chooses the table.
async fn initialize_surface(
    app: &Workspace,
    id: Uuid,
    snapshot: &[u8],
) -> Result<(), store::surface::Error> {
    match app.enabled_surface_parent(id).await? {
        Some(Parent::Form) => store::form::initialize(&app.pool, id, snapshot).await,
        Some(Parent::Initiative) => store::description::initialize(&app.pool, id, snapshot).await,
        None => Err(store::surface::Error::NotFound),
    }
}

async fn surface_exists(app: &Workspace, id: Uuid) -> Result<bool, store::surface::Error> {
    match app.enabled_surface_parent(id).await? {
        Some(Parent::Form) => store::form::exists(&app.pool, id).await,
        Some(Parent::Initiative) => store::description::exists(&app.pool, id).await,
        None => Ok(false),
    }
}

#[tracing::instrument(skip_all, fields(document.id = %id), err)]
async fn exists(State(app): State<App>, Path(id): Path<Uuid>) -> Result<StatusCode, StatusCode> {
    if store::room_exists(&app.pool, &id.to_string())
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
        || surface_exists(&app, id)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
    {
        return Ok(StatusCode::OK);
    }
    Err(StatusCode::NOT_FOUND)
}

async fn raw(State(app): State<App>, Path(id): Path<Uuid>) -> Result<impl IntoResponse, RoomError> {
    let raw = store::management::raw(&app.pool, &id.to_string()).await?;
    Ok(([(header::CONTENT_TYPE, "application/json")], raw))
}

#[derive(Serialize)]
struct WirePeer {
    #[serde(flatten)]
    peer: PeerWithUserId,
    actor: Option<String>,
}

async fn metadata(
    State(app): State<App>,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, RoomError> {
    let DocumentMetadata {
        id,
        peers,
        version_id,
    } = store::management::metadata(&app.pool, &id.to_string()).await?;
    // The native store has human and system authors only. On the worker wire
    // format the optional agent actor is present as null for these authors.
    let peers: Vec<_> = peers
        .into_iter()
        .map(|peer| WirePeer { peer, actor: None })
        .collect();
    Ok(Json(
        serde_json::json!({ "id": id, "peers": peers, "version_id": version_id }),
    ))
}

#[derive(Deserialize)]
struct CopyRequest {
    target_document_id: Uuid,
    version_id: Option<SyncServiceVersionID>,
}

async fn copy(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    Json(request): Json<CopyRequest>,
) -> Result<StatusCode, RoomError> {
    store::management::copy(
        &app.pool,
        &id.to_string(),
        &request.target_document_id.to_string(),
        request.version_id,
    )
    .await?;
    Ok(StatusCode::OK)
}

async fn delete_room(
    State(app): State<App>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, RoomError> {
    store::management::delete(&app.pool, &id.to_string()).await?;
    Ok(StatusCode::OK)
}

async fn wakeup(
    State(app): State<App>,
    Path(id): Path<Uuid>,
) -> Result<Json<Option<(i32, i32)>>, RoomError> {
    store::management::wakeup(&app.pool, &id.to_string()).await?;
    // There is no previous JavaScript timeout in the native runtime.
    Ok(Json(None))
}

async fn connect(
    State(app): State<App>,
    Path(id): Path<Uuid>,
    query: Result<Query<Grant>, axum::extract::rejection::QueryRejection>,
    upgrade: WebSocketUpgrade,
) -> Result<Response, StatusCode> {
    let Query(query) = query.map_err(|_| StatusCode::UNAUTHORIZED)?;
    let grant = app
        .socket_grant(&query.token, id)
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let access = app
        .proxy_socket_access(id, grant)
        .await
        .map_err(access_error)?;
    Ok(socket::upgrade(upgrade, app, id, access))
}
