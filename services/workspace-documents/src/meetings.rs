//! Wire the ordinary Macro meeting lifecycle to the company's LiveKit server.
//! This profile admits enrolled browsers with an invitation, never guests.
use std::sync::Arc;

use crate::{api::Member, service::Workspace};
use anyhow::{Context, ensure};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode, header},
    routing::{get, post},
};
use call::{
    domain::{
        meetings::{
            ActiveMeetingsResponse, CreateMeetingRequest, Meeting, MeetingParticipants,
            MeetingPreparation, MeetingsResponse,
        },
        models::{CallError, CallTokenResponse, LeaveCallResponse},
        ports::CallService,
        service::CallServiceImpl,
    },
    outbound::{
        livekit_rtc_client::LivekitRtcClient, pg_call_repo::PgCallRepo,
        s3_recording_storage::S3RecordingStorage,
    },
};
use entity_access::{domain::service::EntityAccessServiceImpl, outbound::PgAccessRepository};
use sqlx::PgPool;
use uuid::Uuid;
mod admission;
mod delivery;
pub(crate) use delivery::NoDelivery;

pub(crate) type Calls = CallServiceImpl<
    PgCallRepo,
    LivekitRtcClient,
    NoDelivery,
    EntityAccessServiceImpl<PgAccessRepository>,
    NoDelivery,
    Option<S3RecordingStorage>,
>;
type App = Arc<Workspace>;

pub fn configured(pool: &PgPool, origin: &str) -> anyhow::Result<Option<Arc<Calls>>> {
    let Some(url) = macro_env_var::maybe_read_env("WORKSPACE_LIVEKIT_URL") else {
        return Ok(None);
    };
    let api = url::Url::parse(&url).context("invalid internal LiveKit URL")?;
    ensure!(
        matches!(api.scheme(), "http" | "https")
            && api.host().is_some()
            && api.username().is_empty()
            && api.password().is_none()
            && api.path() == "/"
            && api.query().is_none()
            && api.fragment().is_none(),
        "expected a private LiveKit HTTP(S) origin"
    );
    let key = macro_env_var::read_env("LIVEKIT_API_KEY")?;
    let secret = macro_env_var::read_env("LIVEKIT_API_SECRET")?;
    ensure!(
        !key.trim().is_empty() && secret.len() >= 32,
        "missing LiveKit signing credentials"
    );
    let browser_host = origin
        .strip_prefix("https://")
        .context("meetings require an HTTPS browser origin")?;
    Ok(Some(Arc::new(Calls::new(
        PgCallRepo::new(pool.clone()),
        LivekitRtcClient::new(&url, key, secret, None),
        NoDelivery,
        EntityAccessServiceImpl::new(
            PgAccessRepository::new(pool.clone()).with_fresh_memberships(),
        ),
        NoDelivery,
        None,
        format!("wss://{browser_host}"),
    ))))
}
fn calls(app: &Workspace) -> Result<&Calls, CallError> {
    app.calls
        .as_deref()
        .ok_or_else(|| CallError::NotFound("meetings not enabled".into()))
}
pub fn routes() -> Router<App> {
    Router::new()
        .route("/dss/workspace/capabilities", get(capabilities))
        .route("/dss/call/meetings", post(create).get(list))
        .route("/dss/call/meetings/active", get(active))
        .route("/dss/call/meetings/{id}", axum::routing::delete(cancel))
        .route("/dss/call/meetings/prepare", post(prepare))
        .route(
            "/dss/call/meetings/prepare/{id}",
            axum::routing::delete(cancel_prepare),
        )
        .route("/dss/call/join/{token}", get(metadata))
        .route(
            "/dss/call/meetings/join/{token}/participants",
            get(participants),
        )
        .route("/dss/call/meetings/join/{token}", post(join))
        .route("/dss/call/join/{token}/leave", post(leave))
}
async fn capabilities(State(app): State<App>, _: Member) -> Json<serde_json::Value> {
    let inference = app.inference.as_ref();
    Json(serde_json::json!({
        "meetings": app.calls.is_some(),
        "inference": inference.is_some_and(|model| model.local_enabled()),
        "externalInferenceHost": inference.and_then(|model| model.external_host())
    }))
}
async fn create(
    State(app): State<App>,
    member: Member,
    Json(req): Json<CreateMeetingRequest>,
) -> Result<Json<Meeting>, CallError> {
    calls(&app)?
        .create_meeting(member.user, req)
        .await
        .map(Json)
}
async fn list(State(app): State<App>, member: Member) -> Result<Json<MeetingsResponse>, CallError> {
    Ok(Json(MeetingsResponse {
        meetings: calls(&app)?.list_meetings(member.user).await?,
    }))
}
async fn active(
    State(app): State<App>,
    member: Member,
) -> Result<Json<ActiveMeetingsResponse>, CallError> {
    Ok(Json(ActiveMeetingsResponse {
        meetings: calls(&app)?.list_active_meetings(member.user).await?,
    }))
}
async fn cancel(
    State(app): State<App>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, CallError> {
    calls(&app)?.cancel_meeting(member.user, &id).await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn prepare(
    State(app): State<App>,
    member: Member,
) -> Result<Json<MeetingPreparation>, CallError> {
    calls(&app)?.prepare_meeting(member.user).await.map(Json)
}
async fn cancel_prepare(
    State(app): State<App>,
    member: Member,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, CallError> {
    calls(&app)?
        .cancel_meeting_preparation(member.user, id)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn metadata(
    State(app): State<App>,
    _: Member,
    Path(token): Path<String>,
) -> Result<Json<Meeting>, CallError> {
    admission::resolve(calls(&app)?, token.try_into()?)
        .await
        .map(Json)
}
async fn participants(
    State(app): State<App>,
    member: Member,
    Path(token): Path<String>,
) -> Result<Json<MeetingParticipants>, CallError> {
    let service = calls(&app)?;
    let meeting = admission::resolve(service, token.try_into()?).await?;
    service
        .get_meeting_participants(meeting.share_token, Some(member.user))
        .await
        .map(Json)
}
async fn join(
    State(app): State<App>,
    member: Member,
    Path(token): Path<String>,
) -> Result<Json<CallTokenResponse>, CallError> {
    let service = calls(&app)?;
    let meeting = admission::resolve(service, token.try_into()?).await?;
    service
        .join_meeting(meeting.share_token, member.user)
        .await
        .map(Json)
}
// Leave uses the RTC bearer rather than ambient cookies so closing the
// window can release exactly this participant after browser-session expiry.
async fn leave(
    State(app): State<App>,
    Path(token): Path<String>,
    headers: HeaderMap,
) -> Result<Json<LeaveCallResponse>, CallError> {
    let bearer = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .ok_or(CallError::Auth)?;
    calls(&app)?
        .leave_meeting(token.try_into()?, bearer)
        .await
        .map(Json)
}
