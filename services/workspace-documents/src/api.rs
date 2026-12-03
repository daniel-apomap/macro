use crate::{
    service::{EditorSession, User, Workspace},
    socket,
    workspace_session::{BrowserProof, CheckError},
};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Path, Query, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, head, patch, post},
};
use entity_access::domain::models::{AccessError, ViewAccessLevel};
use macro_auth::credential::{CredentialKind, TokenSource, request_credential};
use serde::Deserialize;
use std::sync::Arc;
use uuid::Uuid;

type App = Arc<Workspace>;
pub struct Member {
    pub user: User,
    pub exp: usize,
    pub subject: Uuid,
}
impl FromRequestParts<App> for Member {
    type Rejection = StatusCode;
    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Self::Rejection> {
        browser_origin(parts, &app.origin)?;
        let jwt = browser_token(parts)?;
        let (user, exp, subject) = app.session(&jwt).ok_or(StatusCode::UNAUTHORIZED)?;
        app.require_member(&user, subject)
            .await
            .map_err(access_error)?;
        Ok(Self { user, exp, subject })
    }
}

/// All browser sync admission and content reads use an exact live session.
/// Other workspace APIs and internal room management have their own auth.
pub(crate) struct EditorMember(pub(crate) EditorSession);

impl FromRequestParts<App> for EditorMember {
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, app: &App) -> Result<Self, Self::Rejection> {
        let proof = match browser_origin(parts, &app.origin)? {
            Some(origin) => BrowserProof::Origin(origin),
            None => {
                let site = single_header(&parts.headers, "sec-fetch-site")?;
                let mode = single_header(&parts.headers, "sec-fetch-mode")?;
                let dest = single_header(&parts.headers, "sec-fetch-dest")?;
                let Some(mode) = mode.filter(|mode| *mode == "same-origin" || *mode == "cors")
                else {
                    return Err(StatusCode::FORBIDDEN);
                };
                if site.is_none_or(|site| site != "same-origin")
                    || dest.is_none_or(|dest| dest != "empty")
                {
                    return Err(StatusCode::FORBIDDEN);
                }
                BrowserProof::SameOriginRead { mode: mode.clone() }
            }
        };
        let jwt = browser_token(parts)?;
        app.editor_session(&jwt, proof)
            .await
            .map(Self)
            .map_err(|error| match error {
                CheckError::Rejected => StatusCode::UNAUTHORIZED,
                CheckError::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
            })
    }
}

fn browser_token(parts: &mut Parts) -> Result<String, StatusCode> {
    // Do not discard a narrower credential and run with the ambient cookie.
    if parts.headers.contains_key("x-macro-code-execution") {
        return Err(StatusCode::FORBIDDEN);
    }
    let credential = request_credential(parts).map_err(|_| StatusCode::FORBIDDEN)?;
    match credential.kind {
        CredentialKind::UserToken {
            token,
            source: TokenSource::Cookie,
        } if credential.user_tokens.len() == 1 => Ok(token),
        CredentialKind::None => Err(StatusCode::UNAUTHORIZED),
        _ => Err(StatusCode::FORBIDDEN),
    }
}

fn browser_origin(parts: &Parts, expected: &str) -> Result<Option<HeaderValue>, StatusCode> {
    let origin = single_header(&parts.headers, header::ORIGIN)?;
    match origin {
        Some(origin) if origin == expected => Ok(Some(origin.clone())),
        None if matches!(parts.method, Method::GET | Method::HEAD)
            && !parts.headers.contains_key(header::UPGRADE) =>
        {
            Ok(None)
        }
        _ => Err(StatusCode::FORBIDDEN),
    }
}

fn single_header(
    headers: &HeaderMap,
    name: impl header::AsHeaderName,
) -> Result<Option<&HeaderValue>, StatusCode> {
    let values = headers.get_all(name);
    let mut values = values.iter();
    let value = values.next();
    if values.next().is_some() {
        return Err(StatusCode::FORBIDDEN);
    }
    Ok(value)
}

pub(crate) fn access_error(e: AccessError) -> StatusCode {
    match e {
        AccessError::Unauthorized | AccessError::UnauthorizedWithMessage(_) => {
            StatusCode::FORBIDDEN
        }
        AccessError::NotFound(_) => StatusCode::NOT_FOUND,
        AccessError::BadRequest(_) => StatusCode::BAD_REQUEST,
        _ => StatusCode::SERVICE_UNAVAILABLE,
    }
}
fn internal(e: impl std::fmt::Display) -> StatusCode {
    tracing::error!(error=%e,"workspace document operation failed");
    StatusCode::SERVICE_UNAVAILABLE
}
pub fn router(app: App) -> Router {
    Router::new()
        .route("/health", get(|| async { StatusCode::OK }))
        .merge(crate::folders::routes())
        .merge(crate::history::routes())
        .merge(crate::discussions::routes(app.clone()))
        .route("/dss/documents/{id}", patch(crate::filing::handle))
        .route("/dss/documents/{id}/cached_snapshot_url", get(seed))
        .route("/dss/documents/permissions_token/{id}", post(token))
        .route("/dss/collab_surfaces/{id}/token", post(surface_token))
        .route("/sync/document/{id}/exists", head(room_exists))
        .route("/sync/document/{id}/connect", get(connect))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .merge(crate::media::routes())
        .layer(axum::middleware::map_response(
            |mut res: Response| async move {
                res.headers_mut().insert(
                    header::CACHE_CONTROL,
                    HeaderValue::from_static("private, no-store"),
                );
                res
            },
        ))
        .with_state(app)
}
async fn token(
    State(app): State<App>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, StatusCode> {
    let receipt = app
        .receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    Ok(Json(serde_json::json!({
        "token": app.editor_token(&session, &receipt).map_err(internal)?,
    })))
}

async fn seed(
    State(app): State<App>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<Response, StatusCode> {
    let receipt = app
        .receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    let cache = app.seeds.as_ref().ok_or(StatusCode::NOT_FOUND)?;
    let head = sqlx::query_scalar!(
        "SELECT head FROM workspace_sync.rooms WHERE document_id=$1",
        &receipt.entity().entity_id
    )
    .fetch_one(&app.pool)
    .await
    .map_err(internal)?;
    let bytes = cache
        .read(&format!("private:{id}:{head}"))
        .await
        .map_err(internal)?
        .ok_or(StatusCode::NOT_FOUND)?;
    Ok(([(header::CONTENT_TYPE, "application/octet-stream")], bytes).into_response())
}

async fn room_exists(
    State(app): State<App>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, StatusCode> {
    app.receipt::<ViewAccessLevel>(&session.user, id)
        .await
        .map_err(access_error)?;
    Ok(StatusCode::OK)
}

#[derive(Deserialize)]
pub(crate) struct Grant {
    pub(crate) token: String,
}

async fn surface_token(
    State(app): State<App>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, StatusCode> {
    let token = app
        .surface_editor_token(&session, id)
        .await
        .map_err(access_error)?;
    Ok(Json(serde_json::json!({
        "token": token,
    })))
}

async fn connect(
    State(app): State<App>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
    Query(query): Query<Grant>,
    upgrade: WebSocketUpgrade,
) -> Result<Response, StatusCode> {
    let access = app
        .browser_socket_access(id, &query.token, session)
        .await
        .map_err(access_error)?;
    Ok(socket::upgrade(upgrade, app, id, access))
}
