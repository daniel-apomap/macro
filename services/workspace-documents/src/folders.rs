//! Private folders are Macro projects. Do not maintain a second folder tree
//! or a separate sharing model beside the upstream project service.
mod lifecycle;
use crate::{
    api::{Member, access_error},
    service::{User, Workspace},
};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{patch, put},
};
use bots::outbound::pg_bots_repo::PgBotsRepo;
use entity_access::domain::{
    models::{AccessError, EditAccessLevel, EntityAccessReceipt, EntityType, RequiredPermission},
    ports::EntityAccessService,
};
use entity_access_management::{
    domain::service::EntityAccessManagementServiceImpl, outbound::PgRepository,
};
use entity_registry_db_utils::OwnedEntityRegistrar;
use macro_event_broker::NoopMacroEventBroker;
use projects::{
    domain::{
        ports::{
            ProjectRepo, ProjectService, UnavailableBulkUploadRequestPort,
            UnavailableFiledItemsUnfiler, UnavailableProjectSearchIndexer,
            UnavailableProjectUploadUrlPort, UnavailableShaCounterPort,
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
    UnavailableFiledItemsUnfiler,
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
        UnavailableFiledItemsUnfiler,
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
        .route("/dss/projects/{id}", patch(lifecycle::rename))
        .route("/dss/projects/{id}/revert_delete", put(lifecycle::restore))
}
