use axum::extract::{Path, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use std::sync::Arc;
use {
    macro_authorization_inbound::MacroAuthorizationExtractor,
    macro_authorization_inbound::UserOrInternal,
};

use crate::api::context::{AppState, AuthorizationService};

#[derive(serde::Deserialize)]
pub struct Params {
    pub file_id: String,
}

#[utoipa::path(
    get,
    path = "/api/file/{file_id}/presigned-url",
    params(
        ("file_id" = String, Path, description = "File ID")
    ),
    responses(
        (status = 200, body=String, description = "Presigned URL for the file"),
        (status = 401, body=String),
        (status = 404, body=String),
        (status = 500, body=String)
    )
)]
#[tracing::instrument(skip(state, user), fields(actor = %user.acting_entity()))]
pub async fn handle_get_presigned_url(
    State(state): State<AppState>,
    user: MacroAuthorizationExtractor<AuthorizationService, UserOrInternal>,
    Path(Params { file_id }): Path<Params>,
) -> Result<Response, Response> {
    // First get metadata to ensure file exists and is uploaded
    let metadata = state
        .read_metadata(&file_id, &user)
        .await
        .map_err(|err| {
            tracing::error!(error=?err, "error getting metadata");
            (StatusCode::INTERNAL_SERVER_ERROR, "internal server error").into_response()
        })?
        .ok_or_else(|| (StatusCode::NOT_FOUND, "file not found").into_response())?;

    // Check if file is uploaded
    if !metadata.is_uploaded {
        return Err((StatusCode::NOT_FOUND, "file not yet uploaded").into_response());
    }

    // A presigned GET would outlive both session and parent authorization.
    // Keep the response shape, but return the same checked URL here.
    if state.same_origin.is_some() {
        let url = format!(
            "{}/file/{file_id}",
            state.public_url.as_ref().as_ref().trim_end_matches('/')
        );
        return Ok((StatusCode::OK, url).into_response());
    }

    let s3_key = s3_key::StaticFileKey::new(&file_id).to_key();
    let presigned_url = state
        .storage_client
        .get_presigned_url(s3_key)
        .await
        .map_err(|err| {
            tracing::error!(error=?err, "error getting presigned URL from S3");
            (
                StatusCode::INTERNAL_SERVER_ERROR,
                "failed to get presigned URL",
            )
                .into_response()
        })?;

    Ok((StatusCode::OK, presigned_url).into_response())
}
