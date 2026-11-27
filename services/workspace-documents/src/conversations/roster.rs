//! The private installation exposes owner-managed groups, not public joins
//! or team conversions. Mutations use the upstream roster and channel events.
use super::{Workspace, channel_error};
use crate::api::{Member, access_error};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{patch, post},
};
use channels::{
    domain::{
        models::{
            AddParticipantsRequest, ChannelSender, ChannelType, PatchChannelRequest,
            RemoveParticipantsRequest,
        },
        ports::{ChannelRepo, ChannelService},
    },
    outbound::pg_channels_repo::PgChannelsRepo,
};
use entity_access::domain::{
    models::{EntityAccessReceipt, EntityType, OwnerParticipantRole},
    ports::EntityAccessService,
};
use std::sync::Arc;
use uuid::Uuid;

pub(super) fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/channels/{id}", patch(rename))
        .route("/dss/channels/{id}/participants", post(add).delete(remove))
}

impl Workspace {
    async fn owned_group(
        &self,
        member: &Member,
        id: Uuid,
    ) -> Result<EntityAccessReceipt<OwnerParticipantRole>, StatusCode> {
        let receipt = self
            .access
            .generate_entity_access_receipt::<OwnerParticipantRole>(
                &member.user,
                None,
                &id.to_string(),
                EntityType::Channel,
            )
            .await
            .map_err(access_error)?;
        let info = PgChannelsRepo::new(self.pool.clone())
            .get_channel_info(id)
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        if info.channel_type != ChannelType::Private {
            return Err(StatusCode::BAD_REQUEST);
        }
        Ok(receipt)
    }
}

#[tracing::instrument(skip_all,fields(channel.id=%id),err)]
async fn rename(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Json(mut input): Json<PatchChannelRequest>,
) -> Result<StatusCode, StatusCode> {
    let receipt = app.owned_group(&member, id).await?;
    let name = input.channel_name.as_deref().unwrap_or_default().trim();
    if name.is_empty()
        || name.chars().count() > 120
        || input.auto_join_team.is_some()
        || input.convert_to_team_channel.is_some()
    {
        return Err(StatusCode::BAD_REQUEST);
    }
    input.channel_name = Some(name.to_owned());
    app.channel_service()
        .patch_channel(receipt.try_into_requirement().map_err(access_error)?, input)
        .await
        .map_err(channel_error)?;
    Ok(StatusCode::OK)
}

#[tracing::instrument(skip_all,fields(channel.id=%id),err)]
async fn add(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Json(input): Json<AddParticipantsRequest>,
) -> Result<StatusCode, StatusCode> {
    app.owned_group(&member, id).await?;
    // Only one person's access changes per submit: a validation error or
    // retry cannot leave a half-applied batch.
    if input.participants.len() != 1 {
        return Err(StatusCode::BAD_REQUEST);
    }
    for user in &input.participants {
        app.require_recipient(user).await?;
    }
    app.channel_service()
        .add_participants(ChannelSender::new_from_user(member.user), id, input)
        .await
        .map_err(channel_error)?;
    Ok(StatusCode::OK)
}

#[tracing::instrument(skip_all,fields(channel.id=%id),err)]
async fn remove(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Path(id): Path<Uuid>,
    Json(input): Json<RemoveParticipantsRequest>,
) -> Result<StatusCode, StatusCode> {
    app.owned_group(&member, id).await?;
    if input.participants.len() != 1 {
        return Err(StatusCode::BAD_REQUEST);
    }
    app.channel_service()
        .remove_participants(ChannelSender::new_from_user(member.user), id, input)
        .await
        .map_err(channel_error)?;
    // Wake live discussions across replicas to clear the removed participant's
    // timeline. Authorization on the next HTTP read never depends on NOTIFY.
    sqlx::query!(
        "SELECT pg_notify($1,$2)",
        crate::discussions::CHANGED,
        &id.to_string()
    )
    .execute(&app.pool)
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    Ok(StatusCode::OK)
}
