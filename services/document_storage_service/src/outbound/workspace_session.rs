//! Client for the private, Origin-bound Better Auth session verifier.

use std::time::Duration;

use reqwest::{
    StatusCode, Url,
    header::{HeaderValue, ORIGIN},
};

const CHECK_PATH: &str = "/_workspace/session/check";
const CHECK_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Clone)]
pub(crate) struct WorkspaceSessionVerifier {
    client: reqwest::Client,
    endpoint: Url,
}

#[derive(Clone, Copy, Debug, thiserror::Error)]
pub(crate) enum CheckError {
    #[error("workspace session rejected")]
    Rejected,
    #[error("workspace session check unavailable")]
    Unavailable,
}

impl WorkspaceSessionVerifier {
    pub(crate) fn new(endpoint: &str) -> anyhow::Result<Self> {
        let endpoint = Url::parse(endpoint)?;
        anyhow::ensure!(
            matches!(endpoint.scheme(), "http" | "https")
                && endpoint.host().is_some()
                && endpoint.path() == CHECK_PATH
                && endpoint.username().is_empty()
                && endpoint.password().is_none()
                && endpoint.query().is_none()
                && endpoint.fragment().is_none(),
            "DSS_WORKSPACE_GRAPHQL_SESSION_CHECK_URL must be a private verifier URL ending in {CHECK_PATH}"
        );
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(CHECK_TIMEOUT)
            .build()?;
        Ok(Self { client, endpoint })
    }

    #[tracing::instrument(name = "graphql.workspace.session_check", skip_all, err)]
    pub(crate) async fn check(
        &self,
        origin: &HeaderValue,
        token: &HeaderValue,
    ) -> Result<(), CheckError> {
        let mut request = self
            .client
            .get(self.endpoint.clone())
            .header(ORIGIN, origin.clone())
            .header("x-workspace-session-token", token.clone())
            .build()
            .map_err(|_| CheckError::Unavailable)?;
        macro_tower_layers::inject_trace_headers(request.headers_mut());
        let response = self
            .client
            .execute(request)
            .await
            .map_err(|_| CheckError::Unavailable)?;

        match response.status() {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::UNAUTHORIZED => Err(CheckError::Rejected),
            _ => Err(CheckError::Unavailable),
        }
    }
}
