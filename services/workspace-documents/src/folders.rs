//! Private folders are Macro projects. Do not maintain a second folder tree
//! or a separate sharing model beside the upstream project service.
mod lifecycle;
use crate::{
    api::{Member, access_error},
    service::{User, Workspace},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use bots::outbound::pg_bots_repo::PgBotsRepo;
use entity_access::domain::{
    models::{
        AccessError, EditAccessLevel, EntityAccessReceipt, EntityType, RequiredPermission,
        ViewAccessLevel,
    },
    ports::EntityAccessService,
};
use entity_access_management::{
    domain::service::EntityAccessManagementServiceImpl, outbound::PgRepository,
};
use entity_registry_db_utils::OwnedEntityRegistrar;
use macro_event_broker::NoopMacroEventBroker;
use model::project::{
    request::CreateProjectRequest,
    response::{CreateProjectResponse, GetProjectResponse},
};
use model_owner::CreationPrincipal;
use models_permissions::share_permission::{InitialLinkShare, LinkShareState};
use models_search::{
    project::{ProjectMetadata, ProjectSearchResponseItem, ProjectSearchResponseItemWithMetadata},
    unified::{UnifiedSearchResponse, UnifiedSearchResponseItem},
};
use projects::{
    domain::{
        ports::{
            ProjectRepo, ProjectService, UnavailableBulkUploadRequestPort,
            UnavailableProjectSearchIndexer, UnavailableProjectUploadUrlPort,
            UnavailableShaCounterPort,
        },
        service::ProjectServiceImpl,
    },
    outbound::PgProjectRepo,
};
use serde::Deserialize;
use sqlx::PgPool;
use std::sync::Arc;
use uuid::Uuid;

pub type Folders = ProjectServiceImpl<
    PgProjectRepo<PgBotsRepo>,
    UnavailableProjectUploadUrlPort,
    UnavailableBulkUploadRequestPort,
    UnavailableShaCounterPort,
    EntityAccessManagementServiceImpl<PgRepository>,
    UnavailableProjectSearchIndexer,
    lifecycle::FiledItems,
    NoopMacroEventBroker,
>;
pub fn configured(pool: &PgPool, registrar: OwnedEntityRegistrar<PgBotsRepo>) -> Folders {
    Folders::new(
        PgProjectRepo::new(pool.clone(), registrar),
        UnavailableProjectUploadUrlPort,
        UnavailableBulkUploadRequestPort,
        UnavailableShaCounterPort,
        EntityAccessManagementServiceImpl::new(PgRepository::new(pool.clone())),
        UnavailableProjectSearchIndexer,
        lifecycle::FiledItems::new(pool),
        None,
        NoopMacroEventBroker,
    )
}

impl Workspace {
    pub async fn folder_receipt<T: RequiredPermission>(
        &self,
        user: &User,
        id: Uuid,
    ) -> Result<EntityAccessReceipt<T>, AccessError> {
        let id = id.to_string();
        let receipt = self
            .access
            .generate_entity_access_receipt::<T>(user, None, &id, EntityType::Project)
            .await?;
        if self
            .folders
            .repo
            .get_project_by_id(&id)
            .await
            .map_err(|_| AccessError::internal("folder lookup failed"))?
            .is_none()
        {
            return Err(AccessError::NotFound("No live folder"));
        }
        Ok(receipt)
    }
}

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/projects", post(create))
        .route(
            "/dss/projects/{id}",
            get(metadata)
                .patch(lifecycle::rename)
                .delete(lifecycle::trash),
        )
        .route(
            "/dss/projects/{id}/revert_delete",
            axum::routing::put(lifecycle::restore),
        )
        .route("/dss/workspace/folders", get(list))
}
#[tracing::instrument(skip_all)]
async fn create(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Json(req): Json<CreateProjectRequest>,
) -> Result<Json<CreateProjectResponse>, axum::response::Response> {
    use axum::response::IntoResponse;
    if let Some(parent) = req.project_parent_id {
        app.folder_receipt::<EditAccessLevel>(&member.user, parent)
            .await
            .map_err(|e| access_error(e).into_response())?;
    }
    let data = app
        .folders
        .create_project_with_link_share(
            &CreationPrincipal::User(member.user),
            req,
            InitialLinkShare::Exact(LinkShareState::Off),
        )
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(Json(CreateProjectResponse { error: false, data }))
}
async fn metadata(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<Json<GetProjectResponse>, axum::response::Response> {
    use axum::response::IntoResponse;
    let receipt = app
        .folder_receipt::<ViewAccessLevel>(&member.user, id)
        .await
        .map_err(|e| access_error(e).into_response())?;
    let data = app
        .folders
        .get_project(receipt)
        .await
        .map_err(IntoResponse::into_response)?;
    Ok(Json(GetProjectResponse { error: false, data }))
}
#[derive(Deserialize)]
struct Cursor {
    cursor: Option<Uuid>,
    #[serde(default)]
    trash: bool,
}
#[tracing::instrument(skip_all, err)]
async fn list(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<Cursor>,
) -> Result<Json<UnifiedSearchResponse>, StatusCode> {
    app.folder_page(&member.user, page.cursor.unwrap_or_default(), page.trash)
        .await
        .map(Json)
}

impl Workspace {
    pub(crate) async fn folder_page(
        &self,
        user: &User,
        after: Uuid,
        trash: bool,
    ) -> Result<UnifiedSearchResponse, StatusCode> {
        let sources = entity_access::outbound::get_user_source_ids(&self.pool, Some(user))
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
            .0;
        let ids =
            crate::search::granted_page(&self.pool, &sources, EntityType::Project, after).await?;
        let window: Vec<String> = ids
            .iter()
            .take(crate::search::WINDOW)
            .map(ToString::to_string)
            .collect();
        let folders = sqlx::query!(
        r#"SELECT candidate.id::uuid AS "id!",p.name,p."parentId" AS parent_id,p."userId" AS owner,
                  p."createdAt"::timestamptz AS "created!",p."updatedAt"::timestamptz AS "updated!",
                  p."deletedAt"::timestamptz AS deleted
        FROM unnest($1::text[]) candidate(id) JOIN "Project" p ON p.id=candidate.id
        WHERE (p."deletedAt" IS NOT NULL)=$3 AND NOT p."uploadPending"
        AND (NOT $3 OR (p."userId"=$2 AND NOT EXISTS (
            SELECT 1 FROM "Project" parent WHERE parent.id=p."parentId" AND parent."deletedAt" IS NOT NULL)))
        AND EXISTS (
            SELECT 1 FROM entity_access ea WHERE ea.entity_id=candidate.id::uuid
            AND ea.entity_type='project' AND ea.source_id IN (
                SELECT $2::text UNION ALL SELECT team_id::text FROM team_user WHERE user_id=$2
                UNION ALL SELECT channel_id::text FROM comms_channel_participants WHERE user_id=$2 AND left_at IS NULL))
        ORDER BY p.id"#,
        &window,
        user.as_ref(),trash
    )
    .fetch_all(&self.pool)
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        Ok(UnifiedSearchResponse {
            results: folders
                .into_iter()
                .map(|r| {
                    UnifiedSearchResponseItem::Project(ProjectSearchResponseItemWithMetadata {
                        extra: ProjectSearchResponseItem {
                            id: r.id,
                            name: r.name,
                            owner_id: r.owner,
                            updated_at: r.updated,
                            created_at: r.created,
                            project_search_results: vec![],
                        },
                        metadata: Some(ProjectMetadata {
                            created_at: r.created,
                            updated_at: r.updated,
                            viewed_at: None,
                            parent_project_id: r.parent_id,
                            deleted_at: r.deleted,
                        }),
                        properties: None,
                    })
                })
                .collect(),
            next_cursor: (ids.len() > crate::search::WINDOW)
                .then(|| ids[crate::search::WINDOW - 1].to_string()),
            ..Default::default()
        })
    }
}
