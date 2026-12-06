use anyhow::{Context, Result};
use axum::http::{HeaderValue, StatusCode, header, request::Parts};
use macro_auth::credential::{CredentialKind, TokenSource, request_credential};
use reqwest::{Client, Url, redirect::Policy};
use std::time::Duration;
use tokio::time::{Instant, MissedTickBehavior};

#[cfg(test)]
mod test;

const CHECK_PATH: &str = "/_workspace/session/check";
const TOKEN_HEADER: &str = "x-workspace-session-token";
const CHECK_TIMEOUT: Duration = Duration::from_secs(2);
const RECHECK_INTERVAL: Duration = Duration::from_secs(15);

/// Client for the private Better Auth verifier. The verifier owns both
/// identity binding and session revocation; the gateway never caches a pass.
#[derive(Clone)]
pub struct WorkspaceSessions {
    client: Client,
    endpoint: Url,
}

impl WorkspaceSessions {
    /// Build a fail-closed client for the configured workspace-auth endpoint.
    pub fn new(endpoint: &str) -> Result<Self> {
        let endpoint = Url::parse(endpoint).context("invalid workspace session verifier URL")?;
        anyhow::ensure!(
            matches!(endpoint.scheme(), "http" | "https")
                && endpoint.has_host()
                && endpoint.path() == CHECK_PATH
                && endpoint.username().is_empty()
                && endpoint.password().is_none()
                && endpoint.query().is_none()
                && endpoint.fragment().is_none(),
            "workspace session verifier URL must point to {CHECK_PATH}",
        );

        let client = Client::builder()
            .timeout(CHECK_TIMEOUT)
            .redirect(Policy::none())
            .no_proxy()
            .build()?;
        Ok(Self { client, endpoint })
    }

    pub(crate) async fn bind(&self, parts: &mut Parts) -> Result<WorkspaceSession, StatusCode> {
        let credentials = request_credential(parts).map_err(|_| StatusCode::UNAUTHORIZED)?;
        let CredentialKind::UserToken {
            token,
            source: TokenSource::Cookie,
        } = credentials.kind
        else {
            return Err(StatusCode::UNAUTHORIZED);
        };
        if credentials.user_tokens.len() != 1 || token.len() > 4096 {
            return Err(StatusCode::UNAUTHORIZED);
        }

        let mut origins = parts.headers.get_all(header::ORIGIN).iter();
        let origin = origins.next().cloned().ok_or(StatusCode::UNAUTHORIZED)?;
        if origins.next().is_some() {
            return Err(StatusCode::UNAUTHORIZED);
        }

        let mut token = HeaderValue::from_str(&token).map_err(|_| StatusCode::UNAUTHORIZED)?;
        token.set_sensitive(true);
        let session = WorkspaceSession {
            verifier: self.clone(),
            origin,
            token,
        };
        session.check().await?;
        Ok(session)
    }
}

/// The exact credential used to open the socket. Refreshing a cookie never
/// changes the session of an already open socket.
pub(crate) struct WorkspaceSession {
    verifier: WorkspaceSessions,
    origin: HeaderValue,
    token: HeaderValue,
}

impl WorkspaceSession {
    #[tracing::instrument(name = "connection_gateway.workspace_session_check", skip_all, err)]
    async fn check(&self) -> Result<(), StatusCode> {
        let mut trace_headers = reqwest::header::HeaderMap::new();
        macro_tower_layers::inject_trace_headers(&mut trace_headers);
        let response = self
            .verifier
            .client
            .get(self.verifier.endpoint.clone())
            .headers(trace_headers)
            .header(header::ORIGIN, self.origin.clone())
            .header(TOKEN_HEADER, self.token.clone())
            .send()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        match response.status() {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::UNAUTHORIZED => Err(StatusCode::UNAUTHORIZED),
            _ => Err(StatusCode::SERVICE_UNAVAILABLE),
        }
    }

    /// Returns as soon as the session expires, is revoked, or cannot be checked.
    pub(crate) async fn wait_until_invalid(&self) -> StatusCode {
        let mut recheck =
            tokio::time::interval_at(Instant::now() + RECHECK_INTERVAL, RECHECK_INTERVAL);
        recheck.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            recheck.tick().await;
            if let Err(status) = self.check().await {
                return status;
            }
        }
    }
}
