//! CalDAV account routes: internal ones for workspace-auth (internal API key
//! only, never a user token) and the requester's own accounts and failed
//! invitation mail for the web.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{FromRef, Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use calendar_events_core::caldav::{
    CalDavAccountStatus, CalDavCredentialRepository, CalDavItipOutbox, DeliveryFailure,
};
use calendar_events_outbound::pg::PgCalendarRepository;
use macro_authorization_core::ports::MacroAuthorizationService;
use macro_authorization_inbound::{
    InternalOnly, MacroAuthorizationExtractor, MacroAuthorizationState, UserOrInternal,
};
use uuid::Uuid;

use super::{CalDavAccountRequest, CalDavAccounts, RegisterError};

/// Route state.
pub struct CalDavRouterState<A> {
    accounts: Arc<CalDavAccounts>,
    outbox: PgCalendarRepository,
    authorization: MacroAuthorizationState<A>,
}

impl<A> Clone for CalDavRouterState<A> {
    fn clone(&self) -> Self {
        Self {
            accounts: self.accounts.clone(),
            outbox: self.outbox.clone(),
            authorization: self.authorization.clone(),
        }
    }
}

impl<A> FromRef<CalDavRouterState<A>> for MacroAuthorizationState<A> {
    fn from_ref(state: &CalDavRouterState<A>) -> Self {
        state.authorization.clone()
    }
}

impl<A> CalDavRouterState<A> {
    /// Compose the state.
    pub fn new(
        accounts: Arc<CalDavAccounts>,
        outbox: PgCalendarRepository,
        authorization: MacroAuthorizationState<A>,
    ) -> Self {
        Self {
            accounts,
            outbox,
            authorization,
        }
    }
}

/// The routes, mounted at `/` and `/calendar` with the rest of the API.
pub fn router<A: MacroAuthorizationService, T: Send + Sync + 'static>(
    state: CalDavRouterState<A>,
) -> Router<T> {
    Router::new()
        .route(
            "/internal/caldav/accounts/{link_id}",
            put(put_account::<A>)
                .get(get_account::<A>)
                .delete(delete_account::<A>),
        )
        .route("/caldav/accounts", get(list_accounts::<A>))
        .route("/caldav/delivery-failures", get(list_failures::<A>))
        .route(
            "/caldav/delivery-failures/{id}/retry",
            post(retry_failure::<A>),
        )
        .with_state(state)
}

/// A route error with a fixed code; never the provider's or a password's
/// text.
pub(crate) struct ApiError(StatusCode, &'static str);

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({ "code": self.1 }))).into_response()
    }
}

fn internal(error: rootcause::Report) -> ApiError {
    tracing::error!(error = ?error, "CalDAV account route failed");
    ApiError(StatusCode::INTERNAL_SERVER_ERROR, "internal")
}

/// Store or replace an account's calendar login (plan §5.1).
#[utoipa::path(
    put,
    path = "/internal/caldav/accounts/{link_id}",
    request_body = CalDavAccountRequest,
    responses(
        (status = 200, body = super::Registered),
        (status = 409, description = "link_missing"),
        (status = 422, description = "caldav_rejected | caldav_unreachable | caldav_not_writable | caldav_origin | caldav_provider"),
    ),
    tag = "caldav"
)]
pub(crate) async fn put_account<A: MacroAuthorizationService>(
    State(state): State<CalDavRouterState<A>>,
    _internal: MacroAuthorizationExtractor<A, InternalOnly>,
    Path(link_id): Path<Uuid>,
    Json(request): Json<CalDavAccountRequest>,
) -> Result<Json<super::Registered>, ApiError> {
    match state.accounts.register(link_id, request).await {
        Ok(registered) => Ok(Json(registered)),
        Err(RegisterError::Internal(error)) => Err(internal(error)),
        Err(RegisterError::LinkMissing) => Err(ApiError(StatusCode::CONFLICT, "link_missing")),
        Err(RegisterError::Disabled) => {
            Err(ApiError(StatusCode::SERVICE_UNAVAILABLE, "caldav_disabled"))
        }
        Err(
            error @ (RegisterError::Rejected
            | RegisterError::Unreachable
            | RegisterError::NotWritable
            | RegisterError::Origin
            | RegisterError::Provider),
        ) => Err(ApiError(
            StatusCode::UNPROCESSABLE_ENTITY,
            match error {
                RegisterError::Rejected => "caldav_rejected",
                RegisterError::Unreachable => "caldav_unreachable",
                RegisterError::NotWritable => "caldav_not_writable",
                RegisterError::Origin => "caldav_origin",
                _ => "caldav_provider",
            },
        )),
    }
}

/// Forget an account's calendar login; its calendars are disabled.
#[utoipa::path(
    delete,
    path = "/internal/caldav/accounts/{link_id}",
    responses((status = 204), (status = 404)),
    tag = "caldav"
)]
pub(crate) async fn delete_account<A: MacroAuthorizationService>(
    State(state): State<CalDavRouterState<A>>,
    _internal: MacroAuthorizationExtractor<A, InternalOnly>,
    Path(link_id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    if state.accounts.remove(link_id).await.map_err(internal)? {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Ok(StatusCode::NOT_FOUND)
    }
}

/// One account's state for the administrator's dialog.
#[utoipa::path(
    get,
    path = "/internal/caldav/accounts/{link_id}",
    responses((status = 200, body = CalDavAccountStatus), (status = 404)),
    tag = "caldav"
)]
pub(crate) async fn get_account<A: MacroAuthorizationService>(
    State(state): State<CalDavRouterState<A>>,
    _internal: MacroAuthorizationExtractor<A, InternalOnly>,
    Path(link_id): Path<Uuid>,
) -> Result<Response, ApiError> {
    match state
        .accounts
        .repository()
        .caldav_account_status(link_id)
        .await
        .map_err(internal)?
    {
        Some(status) => Ok(Json(status).into_response()),
        None => Ok(ApiError(StatusCode::NOT_FOUND, "not_found").into_response()),
    }
}

/// The requester's CalDAV account, as the web lists it.
#[derive(serde::Serialize, utoipa::ToSchema)]
#[serde(rename_all = "camelCase")]
pub struct CalDavAccount {
    /// The inbox's link.
    pub link_id: Uuid,
    /// The inbox's address.
    pub email_address: String,
    /// `calendar_accounts.sync_status`.
    pub sync_status: String,
    /// `credentials_rejected`, `sync_failed`, or none.
    pub failure: Option<String>,
    /// `server` or `client`.
    pub scheduling_mode: &'static str,
    /// Always true: an administrator manages the login.
    pub managed_by_administrator: bool,
}

/// The requester's own CalDAV accounts.
#[utoipa::path(
    get,
    path = "/caldav/accounts",
    responses((status = 200, body = Vec<CalDavAccount>)),
    tag = "caldav"
)]
pub(crate) async fn list_accounts<A: MacroAuthorizationService>(
    State(state): State<CalDavRouterState<A>>,
    user: MacroAuthorizationExtractor<A, UserOrInternal>,
) -> Result<Json<Vec<CalDavAccount>>, ApiError> {
    let accounts = state
        .accounts
        .repository()
        .caldav_accounts_of(user.authorization.user.macro_user_id.as_ref())
        .await
        .map_err(internal)?
        .into_iter()
        .map(|status| CalDavAccount {
            link_id: status.link_id,
            email_address: status.email_address,
            sync_status: status.sync_status,
            failure: status.failure,
            scheduling_mode: status.scheduling_mode.as_str(),
            managed_by_administrator: true,
        })
        .collect();
    Ok(Json(accounts))
}

/// The requester's invitation mail that could not be delivered.
#[utoipa::path(
    get,
    path = "/caldav/delivery-failures",
    responses((status = 200, body = Vec<DeliveryFailure>)),
    tag = "caldav"
)]
pub(crate) async fn list_failures<A: MacroAuthorizationService>(
    State(state): State<CalDavRouterState<A>>,
    user: MacroAuthorizationExtractor<A, UserOrInternal>,
) -> Result<Json<Vec<DeliveryFailure>>, ApiError> {
    Ok(Json(
        state
            .outbox
            .delivery_failures(user.authorization.user.macro_user_id.as_ref())
            .await
            .map_err(internal)?,
    ))
}

/// Queue one of the requester's failed messages again.
#[utoipa::path(
    post,
    path = "/caldav/delivery-failures/{id}/retry",
    responses((status = 204), (status = 404)),
    tag = "caldav"
)]
pub(crate) async fn retry_failure<A: MacroAuthorizationService>(
    State(state): State<CalDavRouterState<A>>,
    user: MacroAuthorizationExtractor<A, UserOrInternal>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, ApiError> {
    let retried = state
        .outbox
        .retry_delivery_failure(user.authorization.user.macro_user_id.as_ref(), id)
        .await
        .map_err(internal)?;
    Ok(if retried {
        StatusCode::NO_CONTENT
    } else {
        StatusCode::NOT_FOUND
    })
}
