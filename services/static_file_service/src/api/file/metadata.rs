use crate::api::context::{AppState, AuthorizationService};
use crate::model::api::*;
use axum::extract::{Json, Path, State};
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::response::Response;
use {
    macro_authorization_inbound::MacroAuthorizationExtractor,
    macro_authorization_inbound::UserOrInternal,
};

#[derive(serde::Deserialize)]
pub struct Params {
    pub file_id: String,
}

#[utoipa::path(
    get,
    path = "/api/file/metadata/{file_id}",
    params(
    ("file_id" = String, Path, description = "File ID")
    ),
    responses(
    (status = 200, body=GetFileMetadataResponse),
    (status = 401, body=String),
    (status = 404, body=String),
    (status = 500, body=String)
    )
)]
#[tracing::instrument(skip(state, user), fields(actor = %user.acting_entity()))]
pub async fn handle_get_metadata(
    State(state): State<AppState>,
    user: MacroAuthorizationExtractor<AuthorizationService, UserOrInternal>,
    Path(Params { file_id }): Path<Params>,
) -> Result<Response, Response> {
    state
        .read_metadata(&file_id, &user)
        .await
        .map_err(|err| {
            tracing::error!(error=?err, "error getting metadata");
            (StatusCode::INTERNAL_SERVER_ERROR, "internal server error").into_response()
        })?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "could not find metadata by id").into_response())
        .map(|metadata| {
            let response = GetFileMetadataResponse::from(metadata);
            (StatusCode::OK, Json(response)).into_response()
        })
}
