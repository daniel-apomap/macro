//! Transport for workspace-auth's private exact-session verifier.

use std::time::Duration;

use reqwest::{
    StatusCode, Url,
    header::{HeaderValue, ORIGIN},
};

const CHECK_PATH: &str = "/_workspace/session/check";
const READ_CHECK_PATH: &str = "/_workspace/session/check-read";

/// Origin evidence taken from the actual browser request. Only a same-origin
/// fetch may omit Origin, and only on a read that is not a socket upgrade.
pub(crate) enum BrowserProof {
    Origin(HeaderValue),
    SameOriginRead { mode: HeaderValue },
}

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
            "WORKSPACE_DOCUMENTS_SESSION_CHECK_URL must be a private verifier URL ending in {CHECK_PATH}"
        );
        let client = reqwest::Client::builder()
            .no_proxy()
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .timeout(Duration::from_secs(2))
            .build()?;
        Ok(Self { client, endpoint })
    }

    #[tracing::instrument(name = "workspace_sync.session_check", skip_all, err)]
    pub(crate) async fn check(
        &self,
        proof: &BrowserProof,
        token: &HeaderValue,
    ) -> Result<(), CheckError> {
        let mut endpoint = self.endpoint.clone();
        let request = match proof {
            BrowserProof::Origin(origin) => {
                self.client.get(endpoint).header(ORIGIN, origin.clone())
            }
            BrowserProof::SameOriginRead { mode } => {
                endpoint.set_path(READ_CHECK_PATH);
                self.client
                    .get(endpoint)
                    .header("sec-fetch-site", "same-origin")
                    .header("sec-fetch-mode", mode.clone())
                    .header("sec-fetch-dest", "empty")
            }
        };
        let response = request
            .header("x-workspace-session-token", token.clone())
            .send()
            .await
            .map_err(|_| CheckError::Unavailable)?;
        match response.status() {
            StatusCode::NO_CONTENT => Ok(()),
            StatusCode::UNAUTHORIZED => Err(CheckError::Rejected),
            _ => Err(CheckError::Unavailable),
        }
    }
}
