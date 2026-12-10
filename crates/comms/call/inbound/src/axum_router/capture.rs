//! Installation-private controls and disclosure for organizer capture.

use super::*;
use call_core::{
    capture::{CaptureSelection, CaptureStatus, TranscriberStatus},
    meetings::MeetingToken,
};
use axum::{RequestPartsExt, extract::Path, http::HeaderMap};
use ip_extractor::ClientIp;
use macro_authorization_inbound::UserOnly;
use rate_limit_core::{RateLimitConfig, RateLimitKey, ports::RateLimitService};
use rate_limit_inbound::{RateLimitExtractable, RateLimitExtractor};
use uuid::Uuid;

pub(super) async fn status<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path(id): Path<Uuid>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
) -> Result<Json<CaptureStatus>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    Ok(Json(
        state
            .service
            .call_capture_status(id, caller.authorization.macro_user_id, human_session)
            .await?,
    ))
}

pub(super) async fn start<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path(id): Path<Uuid>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
    Json(selection): Json<CaptureSelection>,
) -> Result<Json<CaptureStatus>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    Ok(Json(
        state
            .service
            .start_call_capture(
                id,
                caller.authorization.macro_user_id,
                human_session,
                selection,
            )
            .await?,
    ))
}

pub(super) async fn stop<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path(id): Path<Uuid>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
) -> Result<Json<CaptureStatus>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    Ok(Json(
        state
            .service
            .stop_call_capture(id, caller.authorization.macro_user_id, human_session)
            .await?,
    ))
}

pub(super) async fn member_preview<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path(token): Path<String>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
) -> Result<Json<CaptureStatus>, CallHttpError> {
    Ok(Json(
        state
            .service
            .invitation_capture_status(
                MeetingToken::try_from(token)?,
                Some(caller.authorization.macro_user_id),
            )
            .await?,
    ))
}

pub(super) async fn guest_preview<S: CallService>(
    State(state): State<WebhookRouterState<S>>,
    Path(token): Path<String>,
) -> Result<Json<CaptureStatus>, CallHttpError> {
    Ok(Json(
        state
            .service
            .invitation_capture_status(MeetingToken::try_from(token)?, None)
            .await?,
    ))
}

pub(super) async fn worker_status<S: CallService>(
    State(state): State<InternalCallRouterState<S>>,
    _access: InternalCallAccessExtractor,
    Path(room): Path<Uuid>,
    Json(status): Json<TranscriberStatus>,
) -> Result<StatusCode, CallHttpError> {
    state.service.acknowledge_transcriber(room, status).await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) struct GuestCaptureBudget(ClientIp);

impl<T: Send + Sync> RateLimitExtractable<T> for GuestCaptureBudget {
    fn config() -> RateLimitConfig {
        RateLimitConfig {
            max_count: 60_000,
            window: Duration::from_mins(60),
        }
    }

    fn key(&self) -> RateLimitKey {
        RateLimitKey::builder(&"per-ip-guest-call-capture")
            .append(&self.0.origin_ip())
            .finish()
    }
}

impl<T: Send + Sync> FromRequestParts<T> for GuestCaptureBudget {
    type Rejection = <ClientIp as FromRequestParts<T>>::Rejection;

    async fn from_request_parts(parts: &mut Parts, state: &T) -> Result<Self, Self::Rejection> {
        Ok(Self(parts.extract_with_state(state).await?))
    }
}

pub(super) async fn limit_guest_status<R: RateLimitService + Clone + Send + Sync + 'static>(
    _permit: RateLimitExtractor<GuestCaptureBudget, R>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    next.run(req).await
}
