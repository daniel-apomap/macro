//! Employee-submitted, single-turn text. Each request selects exactly one
//! operator-configured destination, or fails without sending the question.
mod egress;
#[cfg(test)]
mod test;

use crate::{api::Member, service::Workspace};
use anyhow::{Context, ensure};
use axum::{Json, extract::State, http::StatusCode};
use reqwest::header::{AUTHORIZATION, HeaderValue};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;
use url::Url;

const LOCAL_ENDPOINT: &str = "http://workspace-inference:8080/v1/chat/completions";
const EXTERNAL_CA_BUNDLE: &str = "/external-inference-trust/ca.crt";
const MAX_PROMPT_BYTES: usize = 8192;
const MAX_RESPONSE_BYTES: usize = 65_536;
const BEARER_PREFIX: &str = "Bearer ";

macro_env_var::maybe_env_vars! {
    struct WorkspaceLocalInference;
    struct WorkspaceExternalInference;
}

pub(crate) struct Inference {
    local: Option<Provider>,
    external: Option<Provider>,
}

impl Inference {
    pub fn configured() -> anyhow::Result<Option<Self>> {
        let local = if WorkspaceLocalInference::new().as_deref() == Some("true") {
            Some(Provider::new(
                client_builder().build()?,
                Url::parse(LOCAL_ENDPOINT)?,
                "workspace".into(),
                None,
            ))
        } else {
            None
        };

        let external_enabled = WorkspaceExternalInference::new()
            .map(|value| value.parse::<bool>())
            .transpose()
            .context("WORKSPACE_EXTERNAL_INFERENCE must be true or false")?
            .unwrap_or_default();
        let external = if external_enabled {
            Some(Provider::external()?)
        } else {
            None
        };

        Ok((local.is_some() || external.is_some()).then_some(Self { local, external }))
    }

    pub fn local_enabled(&self) -> bool {
        self.local.is_some()
    }

    pub fn external_host(&self) -> Option<&str> {
        self.external.as_ref()?.endpoint.domain()
    }

    fn provider(&self, destination: &Destination) -> Result<&Provider, StatusCode> {
        match destination {
            Destination::Local {} => self.local.as_ref().ok_or(StatusCode::NOT_FOUND),
            Destination::External { host } => {
                let provider = self.external.as_ref().ok_or(StatusCode::NOT_FOUND)?;
                if provider.endpoint.domain() != Some(host.as_str()) {
                    // The operator may have changed the recipient since the user
                    // saw the disclosure. Do not send the submitted text.
                    return Err(StatusCode::CONFLICT);
                }
                Ok(provider)
            }
        }
    }

    #[tracing::instrument(
        name = "workspace.inference",
        skip_all,
        fields(inference.route = input.destination.kind()),
        err
    )]
    async fn answer(&self, input: Prompt) -> Result<Answer, StatusCode> {
        if input.prompt.trim().is_empty() || input.prompt.len() > MAX_PROMPT_BYTES {
            return Err(StatusCode::BAD_REQUEST);
        }
        self.provider(&input.destination)?
            .complete(&input.prompt)
            .await
    }
}

struct Provider {
    http: reqwest::Client,
    endpoint: Url,
    model: String,
    authorization: Option<HeaderValue>,
    slots: Semaphore,
}

impl Provider {
    fn new(
        http: reqwest::Client,
        endpoint: Url,
        model: String,
        authorization: Option<HeaderValue>,
    ) -> Self {
        Self {
            http,
            endpoint,
            model,
            authorization,
            slots: Semaphore::new(2),
        }
    }

    fn external() -> anyhow::Result<Self> {
        let endpoint = external_endpoint(&external_var("WORKSPACE_EXTERNAL_INFERENCE_URL")?)?;
        let host = endpoint
            .domain()
            .context("external inference requires a DNS name")?;
        let cidr = external_var("WORKSPACE_EXTERNAL_INFERENCE_CIDR")?;
        let address = egress::pinned_address(&cidr)
            .context("WORKSPACE_EXTERNAL_INFERENCE_CIDR must be a public IPv4 /32")?;
        let model = external_var("WORKSPACE_EXTERNAL_INFERENCE_MODEL")?;
        ensure!(
            !model.trim().is_empty() && model.len() <= 256,
            "invalid WORKSPACE_EXTERNAL_INFERENCE_MODEL"
        );
        let authorization = bearer_header(&external_var("WORKSPACE_EXTERNAL_INFERENCE_API_KEY")?)?;

        // The private profile's system trust is for internal services. Verify
        // the provider's TLS identity using only the operator's external roots.
        let pem = std::fs::read(EXTERNAL_CA_BUNDLE).context("read external inference CA bundle")?;
        let certs = reqwest::Certificate::from_pem_bundle(&pem)
            .context("invalid external inference CA bundle")?;
        ensure!(!certs.is_empty(), "empty external inference CA bundle");

        // Override DNS for this client only. TLS and Host still use `host`.
        let http = client_builder()
            .https_only(true)
            .tls_certs_only(certs)
            .resolve(host, address)
            .build()
            .context("build external inference HTTPS client")?;
        Ok(Self::new(http, endpoint, model, Some(authorization)))
    }

    #[tracing::instrument(
        name = "workspace.inference.upstream",
        skip_all,
        fields(gen_ai.operation.name = "chat"),
        err
    )]
    async fn complete(&self, prompt: &str) -> Result<Answer, StatusCode> {
        let _slot = self
            .slots
            .try_acquire()
            .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
        let mut request = self
            .http
            .post(self.endpoint.clone())
            .json(&serde_json::json!({
                "model":self.model,"messages":[{"role":"user","content":prompt}],
                "stream":false,"max_tokens":512
            }));
        if let Some(authorization) = &self.authorization {
            request = request.header(AUTHORIZATION, authorization.clone());
        }
        // Do not forward browser headers, trace context, or credentials to the model.
        let mut response = request
            .send()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
        if !response.status().is_success() {
            return Err(StatusCode::BAD_GATEWAY);
        }

        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?
        {
            if chunk.len() > MAX_RESPONSE_BYTES - bytes.len() {
                return Err(StatusCode::BAD_GATEWAY);
            }
            bytes.extend_from_slice(&chunk);
        }

        let completion: Completion =
            serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_GATEWAY)?;
        let answer = completion
            .choices
            .into_iter()
            .next()
            .map(|c| c.message)
            .filter(|m| !m.content.trim().is_empty())
            .ok_or(StatusCode::BAD_GATEWAY)?;
        // Provider errors are discarded above. Also reject a success response
        // that echoes the configured key in its visible text.
        let key = self
            .authorization
            .as_ref()
            .and_then(|value| value.to_str().ok()?.strip_prefix(BEARER_PREFIX));
        if key.is_some_and(|key| answer.content.contains(key)) {
            return Err(StatusCode::BAD_GATEWAY);
        }
        Ok(answer)
    }
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(45))
}

fn external_var(name: &'static str) -> anyhow::Result<String> {
    // An invalid OS string can contain credential bytes in its error's Debug.
    // Do not keep the original env or URL parse errors in the startup report.
    macro_env_var::read_env(name)
        .map_err(|_| anyhow::anyhow!("{name} is required and must be valid text"))
}

fn external_endpoint(value: &str) -> anyhow::Result<Url> {
    let endpoint = Url::parse(value)
        .map_err(|_| anyhow::anyhow!("invalid WORKSPACE_EXTERNAL_INFERENCE_URL"))?;
    let dns_name = endpoint.domain().is_some_and(|host| {
        host.len() <= 253
            && host.contains('.')
            && host.split('.').all(|label| {
                !label.is_empty()
                    && label.len() <= 63
                    && !label.starts_with('-')
                    && !label.ends_with('-')
                    && label
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || c == b'-')
            })
    });
    ensure!(
        value.starts_with("https://")
            && !value.contains(['?', '#', '@', '\\'])
            && !value.bytes().any(|b| b.is_ascii_control() || b == b' ')
            && dns_name
            && endpoint.port_or_known_default() == Some(443)
            && endpoint.path() != "/",
        "WORKSPACE_EXTERNAL_INFERENCE_URL must be an HTTPS DNS name and endpoint path on port 443, without userinfo, query or fragment"
    );
    Ok(endpoint)
}

fn bearer_header(key: &str) -> anyhow::Result<HeaderValue> {
    ensure!(
        !key.is_empty() && key.len() <= 4096 && key.bytes().all(|b| b.is_ascii_graphic()),
        "invalid WORKSPACE_EXTERNAL_INFERENCE_API_KEY"
    );
    let mut authorization = HeaderValue::from_str(&format!("{BEARER_PREFIX}{key}"))?;
    authorization.set_sensitive(true);
    Ok(authorization)
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Prompt {
    prompt: String,
    #[serde(default)]
    destination: Destination,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
enum Destination {
    Local {},
    External { host: String },
}

impl Default for Destination {
    fn default() -> Self {
        Self::Local {}
    }
}

impl Destination {
    fn kind(&self) -> &'static str {
        match self {
            Self::Local {} => "local",
            Self::External { .. } => "external",
        }
    }
}

#[derive(Serialize, Deserialize)]
pub(crate) struct Answer {
    content: String,
}
#[derive(Deserialize)]
struct Choice {
    message: Answer,
}
#[derive(Deserialize)]
struct Completion {
    choices: Vec<Choice>,
}

pub(crate) async fn handle(
    State(app): State<Arc<Workspace>>,
    _: Member,
    Json(input): Json<Prompt>,
) -> Result<Json<Answer>, StatusCode> {
    app.inference
        .as_ref()
        .ok_or(StatusCode::NOT_FOUND)?
        .answer(input)
        .await
        .map(Json)
}
