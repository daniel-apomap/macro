//! Reuse the project service for the same rename and recursive trash/restore
//! semantics as DSS. Permanent deletion is deliberately not routed here.
use super::*;
use axum::response::{IntoResponse, Response};
use databases::outbound::pg_databases_repo::PgDatabaseFolders;
use entity_access::domain::models::OwnerAccessLevel;
use forms::outbound::pg_forms_repo::PgFormsRepo;
use model::{
    project::{BasicProject, request::PatchProjectRequestV2},
    response::{GenericSuccessResponse, SuccessResponse},
};
use projects::{
    domain::{models::ProjectError, ports::FiledItemsUnfiler},
    inbound::axum_router::delete_project::{ProjectDeleteResponse, ProjectDeleteResponseData},
};
use tracing::Instrument;

pub struct FiledItems {
    databases: PgDatabaseFolders,
    forms: PgFormsRepo,
}
impl FiledItems {
    pub(super) fn new(pool: &PgPool) -> Self {
        Self {
            databases: PgDatabaseFolders::new(pool.clone()),
            forms: PgFormsRepo::new(pool.clone()),
        }
    }
}
impl FiledItemsUnfiler for FiledItems {
    async fn unfile_from_projects(&self, projects: Vec<String>) -> anyhow::Result<()> {
        self.databases.unfile_from_projects(&projects).await?;
        self.forms.unfile_from_projects(&projects).await?;
        Ok(())
    }
}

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
pub(super) async fn trash(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<Json<ProjectDeleteResponse>, Response> {
    let (receipt, row) = app
        .folder_for_mutation::<OwnerAccessLevel>(&member.user, id)
        .await?;
    // The service unfiles databases and forms after the tree commit. Finish
    // those calls even when the browser closes before it receives a response.
    let deleted = tokio::spawn(
        async move {
            app.folders
                .soft_delete_project(receipt, row, member.user.to_string())
                .await
        }
        .in_current_span(),
    )
    .await
    .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())?
    .map_err(IntoResponse::into_response)?;
    Ok(Json(ProjectDeleteResponse {
        error: false,
        data: ProjectDeleteResponseData {
            project_ids: deleted.project_ids,
            document_ids: deleted.document_ids,
            chat_ids: deleted.chat_ids,
        },
    }))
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
