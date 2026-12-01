//! Native tasks use ordinary Markdown rooms and the existing Properties
//! service. No private status columns, duplicate task table or cloud workers.
use crate::{
    api::{Member, access_error},
    delivery::NoDelivery,
    service::Workspace,
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use base64::Engine;
use documents::domain::models::{CreateTaskRequest, CreateTaskResponse};
use entity_access::{
    domain::{
        models::{AccessError, EditAccessLevel, OwnerAccessLevel, ViewAccessLevel},
        service::EntityAccessServiceImpl,
    },
    outbound::PgAccessRepository,
};
use models_properties::api::{EntityQueryParams, SetPropertyValue};
use properties::{
    NotificationServiceImpl, PermissionServiceImpl, PropertiesPgRepo, PropertiesService,
    PropertiesServiceImpl,
    inbound::axum_router::{
        entities::{EntityPropertiesResponse, SetEntityPropertyRequest},
        properties_err_status,
    },
};
use sqlx::PgPool;
use std::sync::Arc;
use system_properties::{StatusOption, SystemPropertyKey};
use uuid::Uuid;
type Access = EntityAccessServiceImpl<PgAccessRepository>;
#[derive(Clone, Copy)]
pub(crate) struct TaskSetup {
    pub status: StatusOption,
    pub team: Option<Uuid>,
    pub share: bool,
}
pub type Properties = PropertiesServiceImpl<
    PropertiesPgRepo,
    PermissionServiceImpl<Access>,
    NotificationServiceImpl<NoDelivery>,
>;
pub fn configured(pool: &PgPool, access: Arc<Access>) -> Properties {
    PropertiesServiceImpl::new(
        PropertiesPgRepo::new(pool.clone()),
        Some(PermissionServiceImpl::new(pool.clone(), access)),
        None,
    )
}

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/documents/create_task", post(create))
        .route("/dss/properties/entities/DOCUMENT/{id}", get(values))
        .route(
            "/dss/properties/entities/DOCUMENT/{id}/{property}",
            put(set),
        )
}

#[tracing::instrument(skip_all, err)]
async fn create(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Json(req): Json<CreateTaskRequest>,
) -> Result<Json<CreateTaskResponse>, StatusCode> {
    if let Some(folder) = req.project_id {
        app.folder_receipt::<EditAccessLevel>(&member.user, folder)
            .await
            .map_err(access_error)?;
    }
    let task = app.create_task(member, req).await?;
    Ok(Json(task))
}
impl Workspace {
    async fn create_task(
        &self,
        member: Member,
        req: CreateTaskRequest,
    ) -> Result<CreateTaskResponse, StatusCode> {
        let mut status = StatusOption::NotStarted;
        for property in req.property_values.unwrap_or_default() {
            if property.property_id != SystemPropertyKey::STATUS_UUID.to_string() {
                return Err(StatusCode::UNPROCESSABLE_ENTITY);
            }
            let SetPropertyValue::SelectOption { option_id } = property.value else {
                return Err(StatusCode::BAD_REQUEST);
            };
            status = StatusOption::from_uuid(option_id).ok_or(StatusCode::BAD_REQUEST)?;
        }
        let mut input = serde_json::json!({"markdown":req.markdown.unwrap_or_default()});
        if let Some(pins) = req.pinned_property_definition_ids {
            input["initialPins"] = serde_json::json!(pins);
        }
        let response = self
            .lexical
            .post("/snapshot/markdown", input)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        let seed = response
            .bytes()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        if seed.len() > crate::store::MAX_UPDATE {
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        let initial_snapshot = base64::engine::general_purpose::STANDARD.encode(&seed);
        let (task, numbering) = self
            .create_from_seed(
                &member.user,
                req.task_name,
                req.project_id,
                false,
                seed.to_vec(),
                Some(TaskSetup {
                    status,
                    team: req.team_id,
                    share: req.share_with_team,
                }),
            )
            .await
            .map_err(|e| {
                if matches!(e.downcast_ref(), Some(AccessError::Unauthorized)) {
                    return StatusCode::FORBIDDEN;
                }
                tracing::error!(error=%e,"failed private task creation");
                StatusCode::SERVICE_UNAVAILABLE
            })?;
        Ok(CreateTaskResponse {
            document_id: task.document_id,
            document_metadata: task.document_metadata,
            token: task.token,
            initial_snapshot,
            team_id: numbering.map(|(team, _)| team),
            team_task_id: numbering.map(|(_, number)| number),
        })
    }
}

#[tracing::instrument(skip_all,fields(document.id=%id),err)]
async fn values(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Query(query): Query<EntityQueryParams>,
) -> Result<Json<EntityPropertiesResponse>, StatusCode> {
    let receipt = app
        .receipt::<ViewAccessLevel>(&member.user, id)
        .await
        .map_err(access_error)?;
    let mut properties = app
        .properties
        .get_entity_properties_with_definitions(&receipt)
        .await
        .map_err(|e| properties_err_status(&e))?;
    if query.include_metadata {
        properties.extend(
            app.properties
                .get_entity_metadata_properties(&receipt)
                .await
                .map_err(|e| properties_err_status(&e))?
                .ok_or(StatusCode::NOT_FOUND)?,
        );
    }
    Ok(Json(EntityPropertiesResponse {
        entity_id: id.to_string(),
        properties,
    }))
}
#[tracing::instrument(skip_all,fields(document.id=%id),err)]
async fn set(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path((id, property)): Path<(Uuid, Uuid)>,
    Json(body): Json<SetEntityPropertyRequest>,
) -> Result<StatusCode, StatusCode> {
    let access = app
        .receipt::<EditAccessLevel>(&member.user, id)
        .await
        .map_err(access_error)?;
    // Assignment grants direct edit access. Require the same owner authority
    // as sharing, not merely the editor permission for scalar properties.
    if property == SystemPropertyKey::ASSIGNEES_UUID {
        app.receipt::<OwnerAccessLevel>(&member.user, id)
            .await
            .map_err(access_error)?;
        match &body.value {
            Some(SetPropertyValue::MultiEntityReference { references })
                if references.len() <= 16 =>
            {
                for reference in references {
                    if reference.entity_type != models_properties::shared::EntityType::User {
                        return Err(StatusCode::BAD_REQUEST);
                    }
                    let user = crate::service::User::try_from(reference.entity_id.clone())
                        .map_err(|_| StatusCode::BAD_REQUEST)?;
                    app.require_recipient(&user).await?;
                }
            }
            None => {}
            _ => return Err(StatusCode::BAD_REQUEST),
        }
    }
    if ![
        SystemPropertyKey::ASSIGNEES_UUID,
        SystemPropertyKey::STATUS_UUID,
        SystemPropertyKey::PRIORITY_UUID,
        SystemPropertyKey::DUE_DATE_UUID,
    ]
    .contains(&property)
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    app.properties
        .set_entity_property(&access, property, body.value)
        .await
        .map_err(|e| {
            tracing::warn!(error=%e,"property update rejected");
            properties_err_status(&e)
        })?;
    Ok(StatusCode::NO_CONTENT)
}
