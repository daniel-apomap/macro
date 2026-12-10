//! REST adapter for saved-view definitions, with the same contract as the
//! GraphQL one: consumer kinds, revision-guarded writes, team sharing, and the
//! viewer's own order. API clients such as the SDK use it; the legacy personal
//! routes beside it are unchanged.

#[cfg(test)]
mod test;

use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::extract::{FromRef, Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, put};
pub use saved_views_core::rest::{
    CreateSavedViewDefinitionRequest, ReorderSavedViewDefinitionsRequest, SavedViewDefinition,
    SavedViewDefinitionPage, SavedViewSharingRequest, UpdateSavedViewDefinitionRequest,
};
use saved_views_core::rest::{DeleteSavedViewDefinitionParams, ListSavedViewDefinitionsParams};
use serde::Deserialize;
use shared_types::response::ErrorResponse;
use uuid::Uuid;
use {
    macro_authorization_inbound::MacroAuthorizationExtractor,
    macro_authorization_inbound::MacroAuthorizationState,
    macro_authorization_inbound::UserOrInternal,
};
use {
    saved_views_core::Cursor, saved_views_core::Error, saved_views_core::SavedViewApi,
    saved_views_core::ShareChange, saved_views_core::Update,
};

use crate::api::context::AuthorizationService;

/// The saved-view domain service these routes act through.
#[derive(Clone)]
pub struct SavedViewDefinitionsState(pub Arc<dyn SavedViewApi>);

/// Routes nested under `/saved_views/definitions`.
pub fn router<S>() -> Router<S>
where
    S: Clone + Send + Sync + 'static,
    SavedViewDefinitionsState: FromRef<S>,
    MacroAuthorizationState<AuthorizationService>: FromRef<S>,
{
    Router::new()
        .route("/", get(list_handler).post(create_handler))
        .route("/order", put(reorder_handler))
        .route("/{saved_view_id}/appearance", put(appearance_handler))
        .route(
            "/{saved_view_id}",
            get(get_handler)
                .patch(update_handler)
                .delete(delete_handler),
        )
}

type Viewer = MacroAuthorizationExtractor<AuthorizationService, UserOrInternal>;

#[derive(Deserialize)]
pub struct SavedViewDefinitionPath {
    saved_view_id: Uuid,
}

/// Domain failures as stable statuses; another owner's view reads as missing.
#[derive(Debug, thiserror::Error)]
pub enum SavedViewDefinitionErr {
    /// The saved view domain refused or failed.
    #[error(transparent)]
    Domain(#[from] Error),
    /// A share from a session whose scope shares nothing.
    #[error(transparent)]
    SharingRefused(#[from] agent_attribution::context::SharingRefused),
}

impl IntoResponse for SavedViewDefinitionErr {
    fn into_response(self) -> Response {
        let status = match &self {
            Self::Domain(Error::NotFound | Error::NotOwner) => StatusCode::NOT_FOUND,
            Self::Domain(Error::Conflict) => StatusCode::CONFLICT,
            Self::Domain(Error::Invalid) => StatusCode::BAD_REQUEST,
            Self::Domain(Error::NotMember) | Self::SharingRefused(_) => StatusCode::FORBIDDEN,
            Self::Domain(Error::Internal(error)) => {
                tracing::error!(error = ?error, "saved view failure");
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        let message = match self {
            Self::Domain(Error::NotOwner) => Error::NotFound.to_string(),
            other => other.to_string(),
        };
        (
            status,
            Json(ErrorResponse {
                message: message.into(),
            }),
        )
            .into_response()
    }
}

#[utoipa::path(
    tag = "saved_views",
    get,
    path = "/saved_views/definitions",
    operation_id = "list_saved_view_definitions",
    params(ListSavedViewDefinitionsParams),
    responses(
        (status = 200, body = SavedViewDefinitionPage),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(kind = params.kind.as_deref()), err)]
pub async fn list_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Query(params): Query<ListSavedViewDefinitionsParams>,
) -> Result<Json<SavedViewDefinitionPage>, SavedViewDefinitionErr> {
    let (first, after) = params.paging()?;
    let page = service
        .list(
            user.authorization.user.macro_user_id.as_ref(),
            params.kind.as_deref(),
            after,
            first,
        )
        .await?;
    Ok(Json(page.try_into()?))
}

#[utoipa::path(
    tag = "saved_views",
    get,
    path = "/saved_views/definitions/{saved_view_id}",
    operation_id = "get_saved_view_definition",
    params(("saved_view_id" = Uuid, Path, description = "The saved view to read")),
    responses(
        (status = 200, body = SavedViewDefinition),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(saved_view_id = %path.saved_view_id), err)]
pub async fn get_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Path(path): Path<SavedViewDefinitionPath>,
) -> Result<Json<SavedViewDefinition>, SavedViewDefinitionErr> {
    let view = service
        .get(
            user.authorization.user.macro_user_id.as_ref(),
            path.saved_view_id,
        )
        .await?;
    Ok(Json(view.into()))
}

#[utoipa::path(
    tag = "saved_views",
    post,
    path = "/saved_views/definitions",
    operation_id = "create_saved_view_definition",
    request_body = CreateSavedViewDefinitionRequest,
    responses(
        (status = 201, body = SavedViewDefinition),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 409, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, err)]
pub async fn create_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Json(request): Json<CreateSavedViewDefinitionRequest>,
) -> Result<(StatusCode, Json<SavedViewDefinition>), SavedViewDefinitionErr> {
    // A saved view's team share is its own column, which the grant
    // writers never see.
    agent_attribution::context::refuse_sharing(request.shared_team_id.is_some())?;
    let view = service
        .create(
            user.authorization.user.macro_user_id.as_ref(),
            request.id.unwrap_or_else(Uuid::now_v7),
            request.name,
            request.config,
            request.shared_team_id,
            request.appearance,
        )
        .await?;
    Ok((StatusCode::CREATED, Json(view.into())))
}

#[utoipa::path(
    tag = "saved_views",
    patch,
    path = "/saved_views/definitions/{saved_view_id}",
    operation_id = "update_saved_view_definition",
    params(("saved_view_id" = Uuid, Path, description = "The saved view to update")),
    request_body = UpdateSavedViewDefinitionRequest,
    responses(
        (status = 200, body = SavedViewDefinition),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 403, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(saved_view_id = %path.saved_view_id), err)]
pub async fn update_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Path(path): Path<SavedViewDefinitionPath>,
    Json(request): Json<UpdateSavedViewDefinitionRequest>,
) -> Result<Json<SavedViewDefinition>, SavedViewDefinitionErr> {
    // A scoped session shares nothing; this route's path can't say whether
    // its body does.
    agent_attribution::context::refuse_sharing(request.sharing.is_some())?;
    let share = match request.sharing {
        None => ShareChange::Unchanged,
        Some(SavedViewSharingRequest { team_id: None }) => ShareChange::Private,
        Some(SavedViewSharingRequest {
            team_id: Some(team),
        }) => ShareChange::Team(team),
    };
    let view = service
        .update(
            user.authorization.user.macro_user_id.as_ref(),
            path.saved_view_id,
            request.expected_revision,
            Update {
                name: request.name,
                config: request.config,
                share,
            },
        )
        .await?;
    Ok(Json(view.into()))
}

#[utoipa::path(
    tag = "saved_views",
    put,
    path = "/saved_views/definitions/{saved_view_id}/appearance",
    operation_id = "set_saved_view_appearance",
    params(("saved_view_id" = Uuid, Path, description = "The saved view to edit")),
    request_body = entity_kind::EntityAppearance,
    responses(
        (status = 200, body = SavedViewDefinition),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(saved_view_id = %path.saved_view_id), err)]
pub async fn appearance_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Path(path): Path<SavedViewDefinitionPath>,
    Json(appearance): Json<entity_kind::EntityAppearance>,
) -> Result<Json<SavedViewDefinition>, SavedViewDefinitionErr> {
    let view = service
        .set_appearance(
            user.authorization.user.macro_user_id.as_ref(),
            path.saved_view_id,
            appearance,
        )
        .await?;
    Ok(Json(view.into()))
}

#[utoipa::path(
    tag = "saved_views",
    delete,
    path = "/saved_views/definitions/{saved_view_id}",
    operation_id = "delete_saved_view_definition",
    params(
        ("saved_view_id" = Uuid, Path, description = "The saved view to delete"),
        DeleteSavedViewDefinitionParams
    ),
    responses(
        (status = 204),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 409, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(saved_view_id = %path.saved_view_id), err)]
pub async fn delete_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Path(path): Path<SavedViewDefinitionPath>,
    Query(params): Query<DeleteSavedViewDefinitionParams>,
) -> Result<StatusCode, SavedViewDefinitionErr> {
    service
        .delete(
            user.authorization.user.macro_user_id.as_ref(),
            path.saved_view_id,
            params.expected_revision,
        )
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(
    tag = "saved_views",
    put,
    path = "/saved_views/definitions/order",
    operation_id = "reorder_saved_view_definitions",
    request_body = ReorderSavedViewDefinitionsRequest,
    responses(
        (status = 200, body = Vec<SavedViewDefinition>),
        (status = 400, body = ErrorResponse),
        (status = 401, body = ErrorResponse),
        (status = 404, body = ErrorResponse),
        (status = 500, body = ErrorResponse),
    )
)]
#[tracing::instrument(skip_all, fields(kind = %request.kind, count = request.ids.len()), err)]
pub async fn reorder_handler(
    State(SavedViewDefinitionsState(service)): State<SavedViewDefinitionsState>,
    user: Viewer,
    Json(request): Json<ReorderSavedViewDefinitionsRequest>,
) -> Result<Json<Vec<SavedViewDefinition>>, SavedViewDefinitionErr> {
    let views = service
        .reorder(
            user.authorization.user.macro_user_id.as_ref(),
            &request.kind,
            request.ids,
        )
        .await?;
    Ok(Json(views.into_iter().map(Into::into).collect()))
}
