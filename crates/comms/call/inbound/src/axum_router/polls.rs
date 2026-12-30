//! Live call polls: members connected to the call, guests by their call
//! credential, and results on the call's record page.

use super::*;
use axum::{RequestPartsExt, extract::Path};
use call_core::polls::{CallPollVote, CallPolls, NewCallPoll, PollCaller};
use ip_extractor::ClientIp;
use macro_authorization_inbound::UserOnly;
use rate_limit_inbound::{RateLimitExtractable, RateLimitExtractor};

pub(super) async fn list<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path(call_id): Path<Uuid>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
) -> Result<Json<CallPolls>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    let caller = PollCaller::Member {
        user: caller.authorization.macro_user_id,
        human_session,
    };
    Ok(Json(state.service.call_polls(call_id, caller).await?))
}

pub(super) async fn create<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path(call_id): Path<Uuid>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
    Json(poll): Json<NewCallPoll>,
) -> Result<Json<CallPolls>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    Ok(Json(
        state
            .service
            .create_call_poll(
                call_id,
                caller.authorization.macro_user_id,
                human_session,
                poll,
            )
            .await?,
    ))
}

pub(super) async fn close<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path((call_id, poll_id)): Path<(Uuid, Uuid)>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
) -> Result<Json<CallPolls>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    Ok(Json(
        state
            .service
            .close_call_poll(
                call_id,
                poll_id,
                caller.authorization.macro_user_id,
                human_session,
            )
            .await?,
    ))
}

pub(super) async fn vote<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    Path((call_id, poll_id)): Path<(Uuid, Uuid)>,
    caller: MacroAuthorizationExtractor<Auth, UserOnly>,
    headers: HeaderMap,
    Json(vote): Json<CallPollVote>,
) -> Result<Json<CallPolls>, CallHttpError> {
    let human_session = caller.authorization.is_human_session()
        && !is_program_run(caller.authorization.attribution(), &headers);
    let caller = PollCaller::Member {
        user: caller.authorization.macro_user_id,
        human_session,
    };
    Ok(Json(
        state
            .service
            .vote_in_call_poll(call_id, poll_id, caller, vote)
            .await?,
    ))
}

/// The record page's results; the call's view access comes first.
pub(super) async fn results<
    S: CallService,
    Svc: EntityAccessService,
    Auth: MacroAuthorizationService,
>(
    State(state): State<CallRouterState<S, Svc, Auth>>,
    access: CallAccessLevelExtractor<ViewAccessLevel, Svc, Auth>,
) -> Result<Json<CallPolls>, CallHttpError> {
    Ok(Json(
        state
            .service
            .call_poll_results(access.entity_access_receipt)
            .await?,
    ))
}

pub(super) async fn guest_list<S: CallService>(
    State(state): State<WebhookRouterState<S>>,
    Path(call_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<CallPolls>, CallHttpError> {
    let caller = PollCaller::Guest {
        token: guest_credential(&headers)?,
    };
    Ok(Json(state.service.call_polls(call_id, caller).await?))
}

pub(super) async fn guest_vote<S: CallService>(
    State(state): State<WebhookRouterState<S>>,
    Path((call_id, poll_id)): Path<(Uuid, Uuid)>,
    headers: HeaderMap,
    Json(vote): Json<CallPollVote>,
) -> Result<Json<CallPolls>, CallHttpError> {
    let caller = PollCaller::Guest {
        token: guest_credential(&headers)?,
    };
    Ok(Json(
        state
            .service
            .vote_in_call_poll(call_id, poll_id, caller, vote)
            .await?,
    ))
}

/// A guest presents the RTC token they joined with, as in the guest chat.
fn guest_credential(headers: &HeaderMap) -> Result<String, CallHttpError> {
    headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|token| !token.is_empty())
        .map(str::to_string)
        .ok_or_else(|| CallError::Auth.into())
}

/// Per-IP budget for guests reading polls and voting, apart from joining.
pub(super) struct GuestPollBudget(ClientIp);

impl<T: Send + Sync> RateLimitExtractable<T> for GuestPollBudget {
    fn config() -> RateLimitConfig {
        RateLimitConfig {
            // Guests read polls when one opens or closes and when they vote;
            // leave room for a large community call behind one address.
            max_count: 30_000,
            window: Duration::from_mins(60),
        }
    }

    fn key(&self) -> RateLimitKey {
        RateLimitKey::builder(&"per-ip-guest-call-polls")
            .append(&self.0.origin_ip())
            .finish()
    }
}

impl<T: Send + Sync> FromRequestParts<T> for GuestPollBudget {
    type Rejection = <ClientIp as FromRequestParts<T>>::Rejection;

    async fn from_request_parts(parts: &mut Parts, state: &T) -> Result<Self, Self::Rejection> {
        Ok(Self(parts.extract_with_state(state).await?))
    }
}

pub(super) async fn limit_guests<R: RateLimitService + Clone + Send + Sync + 'static>(
    _permit: RateLimitExtractor<GuestPollBudget, R>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    next.run(req).await
}
