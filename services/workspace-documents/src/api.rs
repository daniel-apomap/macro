use crate::{
    service::{EditorSession, User, Workspace},
    socket,
    workspace_session::{BrowserProof, CheckError},
};
use access_requests::domain::models::{SetDirectAccess, ShareEntity, ShareEntityType};
use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequestParts, Path, Query, State, WebSocketUpgrade},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts},
    response::{IntoResponse, Response},
    routing::{get, head, post, put},
};
use documents::domain::{
    content::{DocumentContent, DocumentContentLocation},
    models::CreateMarkdownDocumentRequest,
    ports::DocumentRepo,
    response::LocationResponseV3,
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
        .merge(crate::meetings::routes())
        .merge(crate::notifications::routes())
        .merge(crate::home_saved_views::routes())
        .merge(crate::conversations::routes())
        .merge(crate::folders::routes())
        .merge(crate::history::routes())
        .merge(crate::discussions::routes(app.clone()))
        .merge(crate::tasks::routes())
        .route("/dss/documents/create_markdown", post(create))
        .route("/dss/search", post(crate::search::handle))
        .route("/dss/workspace/inference", post(crate::inference::handle))
        .route("/dss/workspace/documents", get(crate::search::browse))
        .route(
            "/dss/documents/{id}",
            get(metadata).patch(crate::filing::handle),
        )
        .route("/dss/documents/{id}/location_v3", get(location))
        .route("/dss/documents/{id}/cached_snapshot_url", get(seed))
        .route("/dss/documents/permissions_token/{id}", post(token))
        .route("/dss/entities/{kind}/{id}/direct-access", get(direct))
        .route(
            "/dss/entities/{kind}/{id}/direct-access/{recipient}",
            put(set_direct).delete(remove_direct),
        )
        .route(
            "/dss/entities/{kind}/{id}/access-requests",
            get(share_state),
        )
        .route("/dss/collab_surfaces/{id}/token", post(form_token))
        .route("/sync/document/{id}/exists", head(room_exists))
        .route("/sync/document/{id}/connect", get(connect))
        .layer(DefaultBodyLimit::max(1024 * 1024))
        .merge(crate::media::routes())
        .merge(crate::files::routes())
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
async fn create(
    State(app): State<App>,
    member: Member,
    Json(input): Json<CreateMarkdownDocumentRequest>,
) -> Result<impl IntoResponse, StatusCode> {
    app.create(&member.user, input)
        .await
        .map(Json)
        .map_err(|e| {
            if let Some(err) = e.downcast_ref::<AccessError>() {
                return match err {
                    AccessError::Unauthorized | AccessError::UnauthorizedWithMessage(_) => {
                        StatusCode::FORBIDDEN
                    }
                    _ => StatusCode::BAD_REQUEST,
                };
            }
            internal(e)
        })
}
async fn metadata(
    State(app): State<App>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, StatusCode> {
    let receipt = app
        .receipt::<ViewAccessLevel>(&member.user, id)
        .await
        .map_err(access_error)?;
    let data = app.metadata(receipt).await.map_err(internal)?;
    Ok(Json(model::response::TypedSuccessResponse {
        error: false,
        data,
    }))
}
async fn location(
    State(app): State<App>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, StatusCode> {
    let receipt = app
        .receipt::<ViewAccessLevel>(&member.user, id)
        .await
        .map_err(access_error)?;
    let metadata = app
        .repo
        .get_basic_document(&receipt.entity().entity_id)
        .await
        .map_err(internal)?;
    Ok(Json(LocationResponseV3::SyncServiceContent {
        metadata,
        content: DocumentContent::ready(DocumentContentLocation::SyncService),
    }))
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

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum WorkspaceKind {
    Document,
    Project,
}

async fn share_target(
    app: &Workspace,
    user: &User,
    kind: WorkspaceKind,
    id: Uuid,
) -> Result<ShareEntity, StatusCode> {
    let entity_type = match kind {
        WorkspaceKind::Document => {
            app.require_room(&id.to_string())
                .await
                .map_err(access_error)?;
            ShareEntityType::Document
        }
        WorkspaceKind::Project => {
            app.folder_receipt::<ViewAccessLevel>(user, id)
                .await
                .map_err(access_error)?;
            ShareEntityType::Project
        }
    };
    Ok(ShareEntity {
        entity_id: id,
        entity_type,
    })
}
async fn direct(
    State(app): State<App>,
    member: Member,
    Path((kind, id)): Path<(WorkspaceKind, Uuid)>,
) -> Result<Response, StatusCode> {
    let entity = share_target(&app, &member.user, kind, id).await?;
    Ok(app
        .sharing
        .direct_access(member.user, entity)
        .await
        .map(Json)
        .into_response())
}
#[derive(Deserialize, Default)]
struct Page {
    #[serde(default)]
    offset: u32,
}
async fn share_state(
    State(app): State<App>,
    member: Member,
    Path((kind, id)): Path<(WorkspaceKind, Uuid)>,
    Query(page): Query<Page>,
) -> Result<Response, StatusCode> {
    let entity = share_target(&app, &member.user, kind, id).await?;
    Ok(app
        .sharing
        .state(member.user, entity, page.offset)
        .await
        .map(Json)
        .into_response())
}
async fn set_direct(
    State(app): State<App>,
    member: Member,
    Path((kind, id, user)): Path<(WorkspaceKind, Uuid, String)>,
    Json(body): Json<SetDirectAccess>,
) -> Result<Response, StatusCode> {
    let entity = share_target(&app, &member.user, kind, id).await?;
    let Ok(target) = User::try_from(user) else {
        return Err(StatusCode::BAD_REQUEST);
    };
    Ok(app
        .sharing
        .set_direct_access(member.user, entity, target, body.access_level)
        .await
        .map(Json)
        .into_response())
}
async fn remove_direct(
    state: State<App>,
    member: Member,
    path: Path<(WorkspaceKind, Uuid, String)>,
) -> Result<Response, StatusCode> {
    set_direct(
        state,
        member,
        path,
        Json(SetDirectAccess { access_level: None }),
    )
    .await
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

async fn form_token(
    State(app): State<App>,
    EditorMember(session): EditorMember,
    Path(id): Path<Uuid>,
) -> Result<impl IntoResponse, StatusCode> {
    if !app.form_rooms_enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let receipt = app
        .form_receipt(&session.user, id)
        .await
        .map_err(access_error)?;
    Ok(Json(serde_json::json!({
        "token": app.editor_token(&session, &receipt).map_err(internal)?,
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
