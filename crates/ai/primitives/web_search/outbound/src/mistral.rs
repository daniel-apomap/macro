//! Mistral web search, for self-hosted deployments whose only AI provider is
//! Mistral (<https://docs.mistral.ai/studio/agents/agent-tools/websearch>).
//!
//! Mistral searches only as a built-in tool of its Conversations and Agents
//! APIs, never in Chat Completions. Each search starts a stateless
//! conversation (`store: false`) on one search model with that tool; the pages
//! its answer cites (`tool_reference` chunks) become the results. The built-in
//! tool takes no filters, so they go into the prompt and the domain filters
//! are applied again to the cited URLs. Mistral has no page-reading API, so
//! `fetch` is refused.

use std::collections::HashMap;
use std::time::Duration;

use anyhow::Context;
use async_trait::async_trait;
use macro_env_var::maybe_env_var;
use reqwest::StatusCode;
use serde::{Deserialize, Serialize};

use web_search_core::models::{
    Billed, FetchedPage, PageRequest, ProviderError, SearchQuery, WebSearchResult, WebSearchTopic,
};
use web_search_core::ports::SearchProvider;

#[cfg(test)]
mod test;

maybe_env_var! {
    /// `enabled` answers `WebSearch` with Mistral's `web_search` tool,
    /// `premium` with `web_search_premium`; unset or `disabled` keeps Tavily.
    pub struct MistralWebSearch;
}

maybe_env_var! {
    /// The Mistral model that runs each search, with or without the
    /// `mistral/` routing prefix. Defaults to [`DEFAULT_MODEL`].
    pub struct MistralWebSearchModel;
}

maybe_env_var! {
    /// The Mistral API key model routing also uses. Never logged.
    pub struct MistralApiKey;
}

maybe_env_var! {
    /// Mistral's API, shared with model routing. Defaults to [`API_BASE`].
    pub struct MistralApiBaseUrl;
}

/// Mistral's API, unless `MISTRAL_API_BASE_URL` names another.
pub const API_BASE: &str = "https://api.mistral.ai/v1";
/// The model Mistral's own web search examples use.
pub const DEFAULT_MODEL: &str = "mistral-medium-latest";
/// The prefix model routing gives Mistral model ids.
const ROUTING_PREFIX: &str = "mistral/";
/// A search runs a model turn and one or more searches; leave headroom.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(60);

/// What the search model is told to do with every query.
const INSTRUCTIONS: &str = "You are a web search engine. Always search the web \
with your search tool before answering, and never answer from memory. Answer in \
a few short, factual sentences and cite every page you use.";

/// Why `WebFetch` fails, for the model to read.
const FETCH_UNSUPPORTED: &str = "this deployment's web search cannot read whole \
pages; rely on the snippets WebSearch returns for each cited page";

/// Which of Mistral's built-in search tools a deployment uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SearchTool {
    /// `web_search`: a general web search engine.
    Standard,
    /// `web_search_premium`: also searches news agencies.
    Premium,
}

impl SearchTool {
    /// The tool's name in requests and in `usage.connectors`.
    fn name(self) -> &'static str {
        match self {
            Self::Standard => "web_search",
            Self::Premium => "web_search_premium",
        }
    }

    /// The `ai_pricing` id its calls are recorded under.
    fn pricing_model(self) -> &'static str {
        match self {
            Self::Standard => "mistral_web_search",
            Self::Premium => "mistral_web_search_premium",
        }
    }

    /// The tool a `MISTRAL_WEB_SEARCH` value selects: `None` when the value
    /// is unset or `disabled`, an error for any other unknown value.
    pub fn from_setting(value: Option<&str>) -> anyhow::Result<Option<Self>> {
        match value.map(str::trim) {
            None | Some("disabled") => Ok(None),
            Some("enabled") => Ok(Some(Self::Standard)),
            Some("premium") => Ok(Some(Self::Premium)),
            Some(other) => Err(anyhow::anyhow!(
                "MISTRAL_WEB_SEARCH must be enabled, premium or disabled, not {other:?}"
            )),
        }
    }
}

/// Web search through Mistral's Conversations API over HTTPS.
#[derive(Clone)]
pub struct MistralSearchClient {
    http: reqwest::Client,
    base_url: String,
    api_key: String,
    model: String,
    tool: SearchTool,
}

impl MistralSearchClient {
    /// The client `MISTRAL_WEB_SEARCH` asks for, or `None` when it is unset
    /// or `disabled`. Fails on an unknown value or a missing API key, so a
    /// misconfigured deployment does not start.
    pub fn from_env() -> anyhow::Result<Option<Self>> {
        let setting = MistralWebSearch::new();
        let Some(tool) = SearchTool::from_setting(setting.as_ref().and_then(|s| s.value()))? else {
            return Ok(None);
        };

        let api_key = MistralApiKey::new();
        let api_key = configured(api_key.as_ref().and_then(|key| key.value()))
            .context("MISTRAL_WEB_SEARCH is on but MISTRAL_API_KEY is not set")?;
        let base_url = MistralApiBaseUrl::new();
        let base_url =
            configured(base_url.as_ref().and_then(|url| url.value())).unwrap_or(API_BASE);
        let model = MistralWebSearchModel::new();
        let model =
            configured(model.as_ref().and_then(|model| model.value())).unwrap_or(DEFAULT_MODEL);

        tracing::info!(tool = tool.name(), model, "web search runs on Mistral");
        Ok(Some(Self::new(tool, api_key, model, base_url)))
    }

    /// A client that searches with `tool` on `model` (with or without the
    /// `mistral/` prefix) at `base_url`.
    pub fn new(tool: SearchTool, api_key: &str, model: &str, base_url: &str) -> Self {
        Self {
            http: reqwest::Client::builder()
                .timeout(REQUEST_TIMEOUT)
                .build()
                .expect("static reqwest configuration is valid"),
            base_url: base_url.trim_end_matches('/').to_owned(),
            api_key: api_key.to_owned(),
            model: model
                .strip_prefix(ROUTING_PREFIX)
                .unwrap_or(model)
                .to_owned(),
            tool,
        }
    }

    async fn converse(
        &self,
        request: &ConversationRequest<'_>,
    ) -> Result<ConversationResponse, ProviderError> {
        let response = self
            .http
            .post(format!("{}/conversations", self.base_url))
            .bearer_auth(&self.api_key)
            .json(request)
            .send()
            .await
            .context("mistral conversation request failed")?;
        let status = response.status();
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Err(ProviderError::Throttled(status.as_u16()));
        }
        if !status.is_success() {
            return Err(ProviderError::Failed(anyhow::anyhow!(
                "mistral /conversations returned HTTP {status}"
            )));
        }
        Ok(response
            .json()
            .await
            .context("mistral /conversations returned an unexpected body")?)
    }
}

/// `value` trimmed, or `None` when it is unset or blank.
fn configured(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

#[async_trait]
impl SearchProvider for MistralSearchClient {
    fn pricing_model(&self) -> &'static str {
        self.tool.pricing_model()
    }

    async fn search(
        &self,
        query: &SearchQuery,
    ) -> Result<Billed<Vec<WebSearchResult>>, ProviderError> {
        let response = self
            .converse(&ConversationRequest {
                model: &self.model,
                instructions: INSTRUCTIONS,
                inputs: prompt(query),
                tools: [BuiltInTool {
                    kind: self.tool.name(),
                }],
                store: false,
            })
            .await?;

        let credits = response
            .usage
            .and_then(|usage| usage.connectors)
            .and_then(|connectors| connectors.get(self.tool.name()).copied());
        let results = cited_pages(response.outputs)
            .into_iter()
            .filter(|result| allowed(query, &result.url))
            .collect();
        Ok(Billed {
            value: results,
            credits,
        })
    }

    async fn fetch(&self, _request: &PageRequest) -> Result<Billed<FetchedPage>, ProviderError> {
        Err(ProviderError::PageUnavailable(FETCH_UNSUPPORTED.to_owned()))
    }
}

/// The query with the filters the built-in tool has no parameters for.
fn prompt(query: &SearchQuery) -> String {
    let mut prompt = format!("Search the web for: {}", query.query);
    if !query.domains.is_empty() {
        prompt.push_str(&format!(
            "\nOnly use pages on these domains: {}.",
            query.domains.join(", ")
        ));
    }
    if !query.exclude_domains.is_empty() {
        prompt.push_str(&format!(
            "\nNever use pages on these domains: {}.",
            query.exclude_domains.join(", ")
        ));
    }
    if let Some(since) = query.since {
        prompt.push_str(&format!("\nOnly use pages published on or after {since}."));
    }
    if query.topic == WebSearchTopic::News {
        prompt.push_str("\nPrefer recent news articles.");
    }
    prompt.push_str(&format!(
        "\nCite at most {} different pages.",
        query.max_results
    ));
    prompt
}

/// The distinct pages the answer cites, in citation order.
///
/// Mistral places each `tool_reference` chunk after the answer text it
/// supports, so a page's snippet is its reference's `description` or, when
/// that is missing, the text since the previous group of references.
fn cited_pages(outputs: Vec<OutputEntry>) -> Vec<WebSearchResult> {
    let chunks = outputs
        .into_iter()
        .filter_map(|entry| match entry {
            OutputEntry::Message {
                content: MessageContent::Chunks(chunks),
            } => Some(chunks),
            OutputEntry::Message {
                content: MessageContent::Text(_),
            }
            | OutputEntry::Other => None,
        })
        .flatten();

    let mut results: Vec<WebSearchResult> = Vec::new();
    let mut cited_text = String::new();
    let mut after_reference = false;
    for chunk in chunks {
        match chunk {
            Chunk::Text { text } => {
                if after_reference {
                    cited_text.clear();
                    after_reference = false;
                }
                cited_text.push_str(&text);
            }
            Chunk::ToolReference {
                title,
                url,
                description,
            } => {
                after_reference = true;
                let Some(url) = url.filter(|url| !url.trim().is_empty()) else {
                    continue;
                };
                if results.iter().any(|result| result.url == url) {
                    continue;
                }

                let snippet = configured(description.as_deref())
                    .unwrap_or(cited_text.trim())
                    .to_owned();
                results.push(WebSearchResult {
                    title,
                    url,
                    snippet,
                    published_at: None,
                    content: None,
                });
            }
            Chunk::Other => {}
        }
    }
    results
}

/// Whether `url` passes the query's domain filters. A URL without a host
/// never does.
fn allowed(query: &SearchQuery, url: &str) -> bool {
    let Some(host) = url::Url::parse(url)
        .ok()
        .and_then(|url| url.host_str().map(str::to_ascii_lowercase))
    else {
        return false;
    };

    let included =
        query.domains.is_empty() || query.domains.iter().any(|domain| on_domain(&host, domain));
    let excluded = query
        .exclude_domains
        .iter()
        .any(|domain| on_domain(&host, domain));
    included && !excluded
}

/// Whether `host` is `domain` or one of its subdomains.
fn on_domain(host: &str, domain: &str) -> bool {
    let domain = domain.to_ascii_lowercase();
    host == domain || host.ends_with(&format!(".{domain}"))
}

#[derive(Debug, Serialize)]
struct ConversationRequest<'a> {
    model: &'a str,
    instructions: &'static str,
    inputs: String,
    tools: [BuiltInTool; 1],
    store: bool,
}

#[derive(Debug, Serialize)]
struct BuiltInTool {
    #[serde(rename = "type")]
    kind: &'static str,
}

#[derive(Debug, Deserialize)]
struct ConversationResponse {
    outputs: Vec<OutputEntry>,
    #[serde(default)]
    usage: Option<ConversationUsage>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type")]
enum OutputEntry {
    #[serde(rename = "message.output")]
    Message { content: MessageContent },
    /// Tool executions and any entry type Mistral adds.
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum MessageContent {
    /// A plain-text answer, which cites no pages.
    Text(PlainText),
    Chunks(Vec<Chunk>),
}

/// Answer text without references: its shape is accepted, its text unused.
#[derive(Debug, Deserialize)]
#[serde(from = "String")]
struct PlainText;

impl From<String> for PlainText {
    fn from(_: String) -> Self {
        Self
    }
}

#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum Chunk {
    Text {
        text: String,
    },
    ToolReference {
        title: String,
        #[serde(default)]
        url: Option<String>,
        #[serde(default)]
        description: Option<String>,
    },
    /// Thinking and any chunk type Mistral adds.
    #[serde(other)]
    Other,
}

#[derive(Debug, Deserialize)]
struct ConversationUsage {
    /// Built-in tool calls billed, by tool name.
    #[serde(default)]
    connectors: Option<HashMap<String, u64>>,
}
