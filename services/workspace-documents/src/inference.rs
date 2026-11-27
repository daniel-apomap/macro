//! Optional plain-text completion. Only text the employee submits is sent;
//! the model has no database connection, tools, URLs to fetch or API credentials.
use crate::{api::Member, service::Workspace};
use axum::{Json, extract::State, http::StatusCode};
use serde::{Deserialize, Serialize};
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;

const ENDPOINT: &str = "http://workspace-inference:8080/v1/chat/completions";

pub struct Inference {
    http: reqwest::Client,
    slots: Semaphore,
}

impl Inference {
    pub fn configured() -> anyhow::Result<Option<Self>> {
        if macro_env_var::maybe_read_env("WORKSPACE_LOCAL_INFERENCE").as_deref() != Some("true") {
            return Ok(None);
        }
        Ok(Some(Self {
            http: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(3))
                .timeout(Duration::from_secs(45))
                .build()?,
            slots: Semaphore::new(2),
        }))
    }

    #[tracing::instrument(skip_all, err)]
    async fn answer(&self, input: Prompt) -> Result<Answer, StatusCode> {
        if input.prompt.trim().is_empty() || input.prompt.len() > 8192 {
            return Err(StatusCode::BAD_REQUEST);
        }
        let _slot = self
            .slots
            .try_acquire()
            .map_err(|_| StatusCode::TOO_MANY_REQUESTS)?;
        let mut response = self
            .http
            .post(ENDPOINT)
            .json(&serde_json::json!({
                "model":"workspace","messages":[{"role":"user","content":input.prompt}],
                "stream":false,"max_tokens":512
            }))
            .send()
            .await
            .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?
            .error_for_status()
            .map_err(|_| StatusCode::BAD_GATEWAY)?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response
            .chunk()
            .await
            .map_err(|_| StatusCode::BAD_GATEWAY)?
        {
            if bytes.len() + chunk.len() > 65536 {
                return Err(StatusCode::BAD_GATEWAY);
            }
            bytes.extend_from_slice(&chunk);
        }
        let completion: Completion =
            serde_json::from_slice(&bytes).map_err(|_| StatusCode::BAD_GATEWAY)?;
        completion
            .choices
            .into_iter()
            .next()
            .map(|c| c.message)
            .filter(|m| !m.content.trim().is_empty())
            .ok_or(StatusCode::BAD_GATEWAY)
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Prompt {
    prompt: String,
}
#[derive(Serialize, Deserialize)]
pub struct Answer {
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

pub async fn handle(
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
