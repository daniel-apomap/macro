//! The canonical saved-view definition API, limited to private Home filters.

use std::{collections::HashSet, convert::Infallible, sync::Arc};

use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use model::response::ErrorResponse;
use saved_views::{
    PgViewStorage,
    domain::{
        ChangeNotifier, Error, MembershipPort, SavedViewService, ShareChange, Update, ViewsChanged,
    },
    rest::{
        CreateSavedViewDefinitionRequest, DeleteSavedViewDefinitionParams,
        ListSavedViewDefinitionsParams, SavedViewDefinition, SavedViewDefinitionPage,
        UpdateSavedViewDefinitionRequest,
    },
};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{api::Member, service::Workspace};

const KIND: &str = "workspace-home";

// This host neither exposes team shares nor depends on the hosted gateway.
// The domain service interprets empty membership evidence as owner-only access.
pub(crate) struct PersonalHome;

impl MembershipPort for PersonalHome {
    type Err = Infallible;

    async fn viewer_teams(&self, _: &str) -> Result<Vec<Uuid>, Self::Err> {
        Ok(Vec::new())
    }

    async fn denied_view_kinds(
        &self,
        _: &str,
        _: &HashSet<String>,
    ) -> Result<HashSet<String>, Self::Err> {
        Ok(HashSet::new())
    }

    async fn team_members(&self, _: Uuid) -> Result<HashSet<String>, Self::Err> {
        Ok(HashSet::new())
    }
}

impl ChangeNotifier for PersonalHome {
    async fn views_changed(&self, _: ViewsChanged) {}
}

pub(crate) type Service = SavedViewService<PgViewStorage, PersonalHome, PersonalHome>;

pub(crate) fn configured(pool: &PgPool) -> Service {
    SavedViewService::new(PgViewStorage::new(pool.clone()), PersonalHome, PersonalHome)
        .with_kind_scope(KIND)
}

pub(crate) fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/saved_views/definitions", get(list).post(create))
        .route(
            "/dss/saved_views/definitions/{id}",
            get(detail).patch(rename).delete(remove),
        )
}

async fn list(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(params): Query<ListSavedViewDefinitionsParams>,
) -> Result<Json<SavedViewDefinitionPage>, ApiError> {
    let (first, after) = params.paging()?;
    let page = app
        .saved_views
        .list(member.user.as_ref(), params.kind.as_deref(), after, first)
        .await?;
    Ok(Json(page.try_into()?))
}

async fn detail(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<Json<SavedViewDefinition>, ApiError> {
    let view = app.saved_views.get(member.user.as_ref(), id).await?;
    Ok(Json(view.into()))
}

async fn create(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Json(request): Json<CreateSavedViewDefinitionRequest>,
) -> Result<(StatusCode, Json<SavedViewDefinition>), ApiError> {
    if request.shared_team_id.is_some() {
        return Err(Error::NotMember.into());
    }
    if request.appearance.is_some() {
        return Err(Error::Invalid.into());
    }
    let view = app
        .saved_views
        .create(
            member.user.as_ref(),
            request.id.unwrap_or_else(Uuid::now_v7),
            request.name,
            request.config,
            None,
            None,
        )
        .await?;
    Ok((StatusCode::CREATED, Json(view.into())))
}

async fn rename(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Json(request): Json<UpdateSavedViewDefinitionRequest>,
) -> Result<Json<SavedViewDefinition>, ApiError> {
    if request.sharing.is_some() {
        return Err(Error::NotMember.into());
    }
    if request.config.is_some() || request.name.is_none() {
        return Err(Error::Invalid.into());
    }
    let view = app
        .saved_views
        .update(
            member.user.as_ref(),
            id,
            request.expected_revision,
            Update {
                name: request.name,
                config: None,
                share: ShareChange::Unchanged,
            },
        )
        .await?;
    Ok(Json(view.into()))
}

async fn remove(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Query(params): Query<DeleteSavedViewDefinitionParams>,
) -> Result<StatusCode, ApiError> {
    app.saved_views
        .delete(member.user.as_ref(), id, params.expected_revision)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Debug, thiserror::Error)]
#[error(transparent)]
struct ApiError(#[from] Error);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let status = match &self.0 {
            Error::NotFound | Error::NotOwner => StatusCode::NOT_FOUND,
            Error::Invalid => StatusCode::BAD_REQUEST,
            Error::Conflict => StatusCode::CONFLICT,
            Error::NotMember => StatusCode::FORBIDDEN,
            Error::Internal(error) => {
                tracing::error!(?error, "private saved view operation failed");
                StatusCode::INTERNAL_SERVER_ERROR
            }
        };
        let message = match self.0 {
            Error::NotOwner => Error::NotFound.to_string(),
            Error::NotMember => "private saved views cannot be shared".to_owned(),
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
