//! Move a private note without an interval in which its old folder still
//! grants access at its new location. Direct document grants stay untouched.
use crate::{
    api::{Member, access_error},
    service::Workspace,
};
use axum::{
    Json,
    extract::{Path, State},
    http::StatusCode,
};
use entity_access_core::models::{EditAccessLevel, EntityAccessReceipt, OwnerAccessLevel};
use shared_types::response::{GenericSuccessResponse, SuccessResponse};
use serde::Deserialize;
use std::sync::Arc;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct MoveNote {
    project_id: String,
}

#[tracing::instrument(skip_all,fields(document.id=%id),err)]
pub(super) async fn handle(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Json(input): Json<MoveNote>,
) -> Result<Json<SuccessResponse>, StatusCode> {
    // The DSS PATCH wire contract explicitly clears the parent with "".
    let parent = if input.project_id.is_empty() {
        None
    } else {
        Some(
            input
                .project_id
                .parse()
                .map_err(|_| StatusCode::BAD_REQUEST)?,
        )
    };
    let owner = app
        .receipt::<OwnerAccessLevel>(&member.user, id)
        .await
        .map_err(access_error)?;
    let destination = match parent {
        Some(id) => Some(
            app.folder_receipt::<EditAccessLevel>(&member.user, id)
                .await
                .map_err(access_error)?,
        ),
        None => None,
    };
    app.move_note(owner, destination).await?;
    Ok(Json(SuccessResponse {
        error: false,
        data: GenericSuccessResponse::default(),
    }))
}

impl Workspace {
    async fn move_note(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
        destination: Option<EntityAccessReceipt<EditAccessLevel>>,
    ) -> Result<(), StatusCode> {
        let actor = receipt.acting_user_id().ok_or(StatusCode::FORBIDDEN)?;
        let id = receipt
            .entity()
            .entity_id
            .parse::<Uuid>()
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        let parent = destination
            .as_ref()
            .map(|r| r.entity().entity_id.parse::<Uuid>())
            .transpose()
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        self.repo
            .move_owned_note(id, actor, parent)
            .await
            .map_err(|e| {
                use documents_core::models::DocumentError;
                match e {
                    DocumentError::Unauthorized => StatusCode::FORBIDDEN,
                    DocumentError::NotFound(_) => StatusCode::NOT_FOUND,
                    _ => {
                        tracing::error!(error=?e,"note filing failed");
                        StatusCode::SERVICE_UNAVAILABLE
                    }
                }
            })
    }
}
