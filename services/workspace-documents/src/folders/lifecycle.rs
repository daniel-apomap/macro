//! Reuse the project service for the same rename and recursive restore
//! semantics as DSS. Trash and permanent deletion go to DSS.
use super::*;
use axum::response::{IntoResponse, Response};
use entity_access::domain::models::OwnerAccessLevel;
use model::{
    project::{BasicProject, request::PatchProjectRequestV2},
    response::{GenericSuccessResponse, SuccessResponse},
};
use projects::domain::models::ProjectError;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Rename {
    name: String,
}

impl Workspace {
    async fn folder_for_mutation<T: RequiredPermission>(
        &self,
        user: &User,
        id: Uuid,
    ) -> Result<(EntityAccessReceipt<T>, BasicProject), Response> {
        let id = id.to_string();
        let receipt = self
            .access
            .generate_entity_access_receipt::<T>(user, None, &id, EntityType::Project)
            .await
            .map_err(|e| access_error(e).into_response())?;
        let row = self
            .folders
            .repo
            .get_basic_project(&id)
            .await
            .map_err(|e| ProjectError::from(e).into_response())?
            .ok_or_else(|| StatusCode::NOT_FOUND.into_response())?;
        Ok((receipt, row))
    }
    async fn restore_folder(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
        row: BasicProject,
    ) -> Result<(), ProjectError> {
        if let Some(parent) = row.parent_id.as_ref()
            && self.folders.repo.get_project_by_id(parent).await?.is_none()
        {
            return Err(ProjectError::Conflict(
                "Restore the parent folder first".into(),
            ));
        }
        self.folders.revert_delete_project(receipt, row).await?;
        Ok(())
    }
}

fn success() -> Json<SuccessResponse> {
    Json(SuccessResponse {
        error: false,
        data: GenericSuccessResponse::default(),
    })
}

#[tracing::instrument(skip_all,fields(project.id=%id))]
pub(super) async fn rename(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Json(body): Json<Rename>,
) -> Result<Json<SuccessResponse>, Response> {
    let (receipt, row) = app
        .folder_for_mutation::<EditAccessLevel>(&member.user, id)
        .await?;
    app.folders
        .edit_project(
            receipt,
            row,
            PatchProjectRequestV2 {
                name: Some(body.name),
                project_parent_id: None,
                share_permission: None,
            },
        )
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(success())
}

#[tracing::instrument(skip_all,fields(project.id=%id))]
pub(super) async fn restore(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<Json<SuccessResponse>, Response> {
    let (receipt, row) = app
        .folder_for_mutation::<OwnerAccessLevel>(&member.user, id)
        .await?;
    app.restore_folder(receipt, row)
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(success())
}
