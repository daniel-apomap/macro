//! Employee conversations use the existing channel roster and message threads.
//! Only expose human DMs and private groups, not public joins or bot credentials.
mod roster;
use crate::{
    api::{Member, access_error},
    service::{User, Workspace},
};
use axum::{
    Json, Router,
    extract::{Query, State},
    http::StatusCode,
    routing::{get, post},
};
use channels::{
    domain::{
        models::{
            ChannelSender, GetOrCreateChannelResponse, GetOrCreateDmRequest,
            GetOrCreatePrivateRequest,
        },
        ports::{ChannelMutationErr, ChannelService},
        service::ChannelServiceImpl,
    },
    outbound::pg_channels_repo::PgChannelsRepo,
};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use uuid::Uuid;

pub fn routes() -> Router<Arc<Workspace>> {
    Router::new()
        .route("/dss/channels/get_or_create_dm", post(dm))
        .route("/dss/channels/get_or_create_private", post(group))
        .route("/dss/workspace/conversations", get(list))
        .merge(roster::routes())
}

impl Workspace {
    pub(crate) async fn require_recipient(&self, user: &User) -> Result<(), StatusCode> {
        self.active_profile(user)
            .await
            .map_err(access_error)?
            .ok_or(StatusCode::NOT_FOUND)?;
        Ok(())
    }

    fn channel_service(&self) -> impl ChannelService {
        // Roster writes are durable. Message edits publish through discussions
        // after commit. No hosted notification or implicit file sharing.
        ChannelServiceImpl::new(PgChannelsRepo::new(self.pool.clone()))
    }
}

fn channel_error(err: ChannelMutationErr) -> StatusCode {
    match err {
        ChannelMutationErr::BadRequest(_) => StatusCode::BAD_REQUEST,
        ChannelMutationErr::NotFound(_) => StatusCode::NOT_FOUND,
        ChannelMutationErr::Forbidden(_) | ChannelMutationErr::Unauthorized(_) => {
            StatusCode::FORBIDDEN
        }
        _ => {
            tracing::error!(error=?err, "workspace conversation failed");
            StatusCode::SERVICE_UNAVAILABLE
        }
    }
}

#[tracing::instrument(skip_all, err)]
async fn dm(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Json(req): Json<GetOrCreateDmRequest>,
) -> Result<Json<GetOrCreateChannelResponse>, StatusCode> {
    app.require_recipient(req.recipient_id.as_user().ok_or(StatusCode::BAD_REQUEST)?)
        .await?;
    app.channel_service()
        .get_or_create_dm(ChannelSender::new_from_user(member.user), req)
        .await
        .map(Json)
        .map_err(channel_error)
}

#[tracing::instrument(skip_all, err)]
async fn group(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Json(req): Json<GetOrCreatePrivateRequest>,
) -> Result<Json<GetOrCreateChannelResponse>, StatusCode> {
    if req.recipients.len() > 16 {
        return Err(StatusCode::BAD_REQUEST);
    }
    for recipient in &req.recipients {
        app.require_recipient(recipient).await?;
    }
    app.channel_service()
        .get_or_create_private(ChannelSender::new_from_user(member.user), req)
        .await
        .map(Json)
        .map_err(channel_error)
}

#[derive(Deserialize)]
struct Page {
    before: Option<Uuid>,
}

#[derive(Serialize)]
struct Conversation {
    id: Uuid,
    name: Option<String>,
    members: Vec<String>,
    can_manage: bool,
}

#[tracing::instrument(skip_all, err)]
async fn list(
    State(app): State<Arc<Workspace>>,
    member: Member,
    Query(page): Query<Page>,
) -> Result<Json<Vec<Conversation>>, StatusCode> {
    let rows = sqlx::query_as!(
        Conversation,
        r#"SELECT c.id, c.name, (c.channel_type='private' AND p.role='owner') AS "can_manage!", ARRAY(
              SELECT r.user_id FROM comms_channel_participants r WHERE r.channel_id=c.id
                AND r.left_at IS NULL AND r.user_id<>$1 ORDER BY r.user_id LIMIT 16
           ) AS "members!"
           FROM comms_channel_participants p JOIN comms_channels c ON c.id=p.channel_id
           WHERE p.user_id=$1 AND p.left_at IS NULL AND p.channel_id < COALESCE($2, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
           ORDER BY p.channel_id DESC LIMIT 40"#,
        member.user.as_ref(), page.before
    ).fetch_all(&app.pool).await.map_err(|e| {
        tracing::error!(error=?e, "conversation list failed");
        StatusCode::SERVICE_UNAVAILABLE
    })?;
    Ok(Json(rows))
}
