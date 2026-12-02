//! Admission and lifetime of the self-hosted browser's GraphQL socket.

use std::{
    sync::Arc,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use async_graphql::{
    Data, Executor, Request, Response, ServerError,
    parser::types::{DocumentOperations, OperationType, Selection},
};
use axum::http::{HeaderValue, StatusCode, header, request::Parts};
use futures::{StreamExt, future, stream::BoxStream};
use macro_auth::{
    credential::{CredentialKind, TokenSource, request_credential},
    middleware::decode_jwt::{JwtValidationArgs, validate_macro_access_token},
};
use tokio::time::{Instant, sleep_until, timeout_at};
use tungstenite_signal::protocol::CloseFrame;

use crate::outbound::workspace_session::{CheckError, WorkspaceSessionVerifier};

#[cfg(test)]
mod test;

const RECHECK_INTERVAL: Duration = Duration::from_secs(10);

pub(in crate::api::graphql_soup) struct WorkspaceSocketSession {
    verifier: WorkspaceSessionVerifier,
    origin: HeaderValue,
    token: HeaderValue,
    expires_at: Instant,
    recheck_at: Instant,
}

#[derive(Clone, Copy, Debug)]
pub(in crate::api::graphql_soup) enum SessionEnd {
    Expired,
    Rejected,
    Unavailable,
}

impl SessionEnd {
    pub(in crate::api::graphql_soup) fn status(self) -> StatusCode {
        match self {
            Self::Expired | Self::Rejected => StatusCode::UNAUTHORIZED,
            Self::Unavailable => StatusCode::SERVICE_UNAVAILABLE,
        }
    }

    pub(super) fn close(self) -> CloseFrame {
        let (code, reason) = match self {
            // The existing browser client refreshes its cookie and resubscribes
            // after Going Away or Try Again Later, not after Forbidden.
            Self::Expired => (1001, "Workspace access expired"),
            Self::Rejected => (4403, "Workspace session rejected"),
            Self::Unavailable => (1013, "Workspace session check unavailable"),
        };
        CloseFrame {
            code: code.into(),
            reason: reason.into(),
        }
    }
}

impl WorkspaceSocketSession {
    pub(in crate::api::graphql_soup) async fn admit(
        verifier: WorkspaceSessionVerifier,
        parts: &mut Parts,
        jwt: &JwtValidationArgs,
    ) -> Result<Self, SessionEnd> {
        if parts.uri.query().is_some() {
            return Err(SessionEnd::Rejected);
        }

        // Recheck the exact credential DSS selected for this request, never
        // a forwarded identity, a second cookie or a client-supplied verdict.
        let Ok(credential) = request_credential(parts) else {
            return Err(SessionEnd::Rejected);
        };
        let CredentialKind::UserToken {
            token,
            source: TokenSource::Cookie,
        } = credential.kind
        else {
            return Err(SessionEnd::Rejected);
        };
        let mut origins = parts.headers.get_all(header::ORIGIN).into_iter();
        let (Some(origin), None) = (origins.next(), origins.next()) else {
            return Err(SessionEnd::Rejected);
        };
        let claims = validate_macro_access_token(&token, jwt).map_err(|_| SessionEnd::Rejected)?;

        // Convert the signed expiry once. The access cookie does not renew an
        // already upgraded connection, even if the session is refreshed elsewhere.
        let now = Instant::now();
        let exp = u64::try_from(claims.exp).map_err(|_| SessionEnd::Rejected)?;
        let expires_at = UNIX_EPOCH
            .checked_add(Duration::from_secs(exp))
            .and_then(|expiry| expiry.duration_since(SystemTime::now()).ok())
            .and_then(|remaining| now.checked_add(remaining))
            .ok_or(SessionEnd::Expired)?;
        let mut token = HeaderValue::from_str(&token).map_err(|_| SessionEnd::Rejected)?;
        token.set_sensitive(true);

        let mut session = Self {
            verifier,
            origin: origin.clone(),
            token,
            expires_at,
            recheck_at: now,
        };
        session.check().await?;
        Ok(session)
    }

    pub(super) async fn check(&mut self) -> Result<(), SessionEnd> {
        let started = Instant::now();
        if started >= self.expires_at {
            return Err(SessionEnd::Expired);
        }
        let checked = timeout_at(
            self.expires_at,
            self.verifier.check(&self.origin, &self.token),
        )
        .await;
        if Instant::now() >= self.expires_at {
            return Err(SessionEnd::Expired);
        }
        match checked {
            Ok(Ok(())) => {
                self.recheck_at = started + RECHECK_INTERVAL;
                Ok(())
            }
            Ok(Err(CheckError::Rejected)) => Err(SessionEnd::Rejected),
            Ok(Err(CheckError::Unavailable)) => Err(SessionEnd::Unavailable),
            Err(_) => Err(SessionEnd::Expired),
        }
    }

    pub(super) fn check_at(&self) -> Instant {
        self.recheck_at.min(self.expires_at)
    }
}

pub(super) async fn wait_for_check(at: Option<Instant>) {
    match at {
        Some(at) => sleep_until(at).await,
        None => future::pending().await,
    }
}

/// The same upstream schema, limited in the workspace transport to the
/// browser's list, shell and agent transcript subscriptions. Queries and mutations use POST.
#[derive(Clone)]
pub(super) struct SocketExecutor<E> {
    pub(super) schema: E,
    pub(super) workspace: bool,
}

impl<E: Executor> Executor for SocketExecutor<E> {
    async fn execute(&self, request: Request) -> Response {
        if self.workspace {
            return workspace_operation_denied();
        }
        self.schema.execute(request).await
    }

    fn execute_stream(
        &self,
        mut request: Request,
        data: Option<Arc<Data>>,
    ) -> BoxStream<'static, Response> {
        if self.workspace {
            if !workspace_subscription(&mut request) {
                return futures::stream::once(future::ready(workspace_operation_denied())).boxed();
            }
            request = request.data(complete_graph::RequireCurrentAgentSessionLogAccess);
        }
        self.schema.execute_stream(request, data)
    }
}

fn workspace_operation_denied() -> Response {
    Response::from_errors(vec![ServerError::new(
        "This operation is not available on the workspace GraphQL socket",
        None,
    )])
}

fn workspace_subscription(request: &mut Request) -> bool {
    let name = request.operation_name.clone();
    let Ok(document) = request.parsed_query() else {
        return false;
    };
    let operation = match (&document.operations, name.as_deref()) {
        (DocumentOperations::Single(operation), None) => Some(operation),
        (DocumentOperations::Multiple(operations), Some(name)) => operations.get(name),
        (DocumentOperations::Multiple(operations), None) if operations.len() == 1 => {
            operations.values().next()
        }
        _ => None,
    };
    let Some(operation) = operation.filter(|op| op.node.ty == OperationType::Subscription) else {
        return false;
    };
    // The current browser documents select one named field directly at the
    // root. Nested fragments and aliases still go through schema validation.
    let [selection] = operation.node.selection_set.node.items.as_slice() else {
        return false;
    };
    let Selection::Field(field) = &selection.node else {
        return false;
    };
    matches!(
        field.node.name.node.as_str(),
        "activityUpdates"
            | "soupUpdates"
            | "workFeedUpdates"
            | "notificationUpdates"
            | "notificationInboxUpdates"
            | "notificationInboxUnreadUpdates"
            | "registeredWorkUpdates"
            | "agentSessionLogAppended"
    )
}
