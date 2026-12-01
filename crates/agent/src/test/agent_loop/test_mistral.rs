//! Tool-using turns on Mistral under strict routing, through the real router,
//! rig's Chat Completions client and Mistral's wire dialect.
//!
//! A scripted transport stands in for Mistral's API: it records each request
//! body and answers with SSE shaped like the live API's (captured 2026-11-30):
//! DeepSeek V4.1 Flash streams each tool call's arguments over several chunks
//! with `chatcmpl-tool-…` ids; Mistral Large 4 reasons in `thinking` chunk
//! lists, then sends every tool call whole in one chunk with 9-character ids.

use super::util;
use crate::model::mistral::MistralWire;
use crate::model::router::{ModelRouter, RoutedModel};
use crate::model::strict_routing::StrictRouting;
use ai_toolset::{
    AsyncTool, RequestContext, ServiceContext, ToolAnnotated, ToolAnnotations, ToolResult,
};
use async_trait::async_trait;
use bytes::Bytes;
use rig_agent::agent::AgentBuilder;
use rig_agent::completion::Prompt;
use rig_core::http_client::{
    self, HttpClientExt, LazyBody, MultipartForm, Request, Response, StreamingResponse,
};
use rig_core::providers::openai;
use schemars::JsonSchema;
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

/// Records request bodies and answers each with the next scripted body.
#[derive(Clone, Debug, Default)]
struct ScriptedMistral {
    bodies: Arc<Mutex<Vec<Value>>>,
    responses: Arc<Mutex<VecDeque<String>>>,
}

impl ScriptedMistral {
    fn new(responses: impl IntoIterator<Item = String>) -> Self {
        Self {
            bodies: Arc::default(),
            responses: Arc::new(Mutex::new(responses.into_iter().collect())),
        }
    }

    fn bodies(&self) -> Vec<Value> {
        self.bodies.lock().unwrap().clone()
    }

    fn take<T: Into<Bytes>>(&self, request: Request<T>) -> Option<String> {
        let body = serde_json::from_slice(&request.into_body().into()).unwrap();
        self.bodies.lock().unwrap().push(body);
        self.responses.lock().unwrap().pop_front()
    }
}

impl HttpClientExt for ScriptedMistral {
    fn send<T, U>(
        &self,
        request: Request<T>,
    ) -> impl Future<Output = http_client::Result<Response<LazyBody<U>>>> + Send + 'static
    where
        T: Into<Bytes> + Send,
        U: From<Bytes> + Send + 'static,
    {
        let response = self.take(request);
        async move {
            let response = response.ok_or(http_client::Error::StreamEnded)?;
            let body: LazyBody<U> = Box::pin(async move { Ok(U::from(Bytes::from(response))) });
            Ok(Response::builder().body(body).unwrap())
        }
    }

    fn send_multipart<U>(
        &self,
        _: Request<MultipartForm>,
    ) -> impl Future<Output = http_client::Result<Response<LazyBody<U>>>> + Send + 'static
    where
        U: From<Bytes> + Send + 'static,
    {
        std::future::ready(Err(http_client::Error::StreamEnded))
    }

    async fn send_streaming<T>(&self, request: Request<T>) -> http_client::Result<StreamingResponse>
    where
        T: Into<Bytes> + Send,
    {
        let sse = self.take(request).ok_or(http_client::Error::StreamEnded)?;
        let stream = futures::stream::iter([Ok(Bytes::from(sse))]);
        Ok(Response::builder()
            .header("content-type", "text/event-stream")
            .body(Box::pin(stream) as http_client::sse::BoxedStream)
            .unwrap())
    }
}

/// A strict, Mistral-only router over `transport`.
fn router(transport: &ScriptedMistral) -> ModelRouter<ScriptedMistral> {
    let client = openai::CompletionsClient::builder()
        .api_key("test-mistral-key")
        .base_url("https://api.mistral.ai/v1")
        .http_client(MistralWire::new(transport.clone()))
        .build()
        .unwrap();
    let strict = StrictRouting::new(
        "mistral",
        "mistral/deepseek-v4-1-flash-1017",
        "mistral/mistral-large-4-0",
    )
    .unwrap();
    ModelRouter::strict_for_test(strict).with_mistral_client(client)
}

fn sse(model: &str, deltas: &[Value], finish: &str) -> String {
    let mut events: Vec<String> = deltas
        .iter()
        .map(|delta| {
            json!({"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": model,
                   "choices": [{"index": 0, "delta": delta, "finish_reason": null}]})
            .to_string()
        })
        .collect();
    events.push(
        json!({"id": "c1", "object": "chat.completion.chunk", "created": 1, "model": model,
               "choices": [{"index": 0, "delta": {"content": ""}, "finish_reason": finish}],
               "usage": {"prompt_tokens": 80, "completion_tokens": 12, "total_tokens": 92}})
        .to_string(),
    );
    events.push("[DONE]".to_owned());
    events
        .iter()
        .map(|event| format!("data: {event}\n\n"))
        .collect()
}

fn text_answer(model: &str, text: &str) -> String {
    sse(
        model,
        &[
            json!({"role": "assistant", "content": ""}),
            json!({"content": text}),
        ],
        "stop",
    )
}

/// DeepSeek V4.1 Flash: a call's arguments over several chunks.
fn deepseek_tool_calls() -> String {
    let call = |index: u64, id: &str, city: &str| {
        [
            json!({"content": "", "tool_calls": [{"id": id, "type": "function", "index": index,
                   "function": {"name": "weather", "arguments": ""}}]}),
            json!({"content": "", "tool_calls": [{"index": index,
                   "function": {"name": "", "arguments": format!("{{\"city\": \"{city}")}}]}),
            json!({"content": "", "tool_calls": [{"index": index,
                   "function": {"name": "", "arguments": "\"}"}}]}),
        ]
    };
    let mut deltas = vec![json!({"role": "assistant", "content": ""})];
    deltas.extend(call(0, "chatcmpl-tool-a63e57fb481c46ef", "Paris"));
    deltas.extend(call(1, "chatcmpl-tool-b8c04bc5e1f87645", "Rome"));
    sse("deepseek-v4-1-flash-1017", &deltas, "tool_calls")
}

/// Mistral Large 4: thinking chunk lists, then both calls whole in one chunk.
fn large_tool_calls() -> String {
    let thinking = |text: &str| json!({"content": [{"type": "thinking", "thinking": [{"type": "text", "text": text}]}]});
    sse(
        "mistral-large-4-0",
        &[
            json!({"role": "assistant", "content": ""}),
            thinking("The user wants two cities."),
            thinking(" I will call the tool twice."),
            json!({"tool_calls": [
                {"id": "9K9bLv83K", "type": "function", "index": 0,
                 "function": {"name": "weather", "arguments": "{\"city\": \"Paris\"}"}},
                {"id": "4mumEtXH5", "type": "function", "index": 1,
                 "function": {"name": "weather", "arguments": "{\"city\": \"Rome\"}"}},
            ]}),
        ],
        "tool_calls",
    )
}

#[derive(Deserialize, JsonSchema)]
#[schemars(title = "weather", description = "Get the weather for a city.")]
struct Weather {
    city: String,
}

impl ToolAnnotated for Weather {
    const ANNOTATIONS: ToolAnnotations = ToolAnnotations::read_only("Weather");
}

#[async_trait]
impl AsyncTool<()> for Weather {
    type Output = Value;

    async fn call(&self, _: ServiceContext<()>, _: RequestContext) -> ToolResult<Value> {
        Ok(json!({"city": self.city, "sky": "sunny"}))
    }
}

async fn run_turn(transport: &ScriptedMistral, model: &str) -> util::Collected {
    let mut session = util::test_loop()
        .with_model(model)
        .test_routed_session(
            &router(transport),
            util::single_tool_set::<Weather, ()>(),
            Arc::new(()),
            "test preamble",
            util::usage_ctx(),
        )
        .await;
    util::drive(&mut session, "What is the weather in Paris and Rome?").await
}

/// What every request must look like for Mistral to accept it.
fn assert_mistral_accepts(body: &Value) {
    let allowed = [
        "model",
        "messages",
        "temperature",
        "top_p",
        "max_tokens",
        "stream",
        "stream_options",
        "stop",
        "random_seed",
        "response_format",
        "tools",
        "tool_choice",
        "presence_penalty",
        "frequency_penalty",
        "n",
        "parallel_tool_calls",
        "prediction",
        "safe_prompt",
    ];
    for key in body.as_object().unwrap().keys() {
        assert!(
            allowed.contains(&key.as_str()),
            "Mistral rejects the field {key}"
        );
    }
    for message in body["messages"].as_array().unwrap() {
        let message = message.as_object().unwrap();
        let fields: &[&str] = match message["role"].as_str().unwrap() {
            "assistant" => &["role", "content", "tool_calls", "prefix"],
            "tool" => &["role", "content", "tool_call_id", "name"],
            _ => &["role", "content"],
        };
        for key in message.keys() {
            assert!(
                fields.contains(&key.as_str()),
                "Mistral rejects {key} on {message:?}"
            );
        }
    }
}

/// The tool results the second request sends back, by call id.
fn tool_results(body: &Value) -> Vec<(String, String)> {
    body["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|message| message["role"] == "tool")
        .map(|message| {
            let content = match &message["content"] {
                Value::String(text) => text.clone(),
                other => other.to_string(),
            };
            (
                message["tool_call_id"].as_str().unwrap().to_owned(),
                content,
            )
        })
        .collect()
}

#[tokio::test]
async fn deepseek_streams_two_tool_calls_and_answers() {
    let transport = ScriptedMistral::new([
        deepseek_tool_calls(),
        text_answer("deepseek-v4-1-flash-1017", "Both are sunny."),
    ]);

    let collected = run_turn(&transport, "mistral/deepseek-v4-1-flash-1017").await;

    assert!(collected.error.is_none(), "{:?}", collected.error);
    assert_eq!(collected.content(), "Both are sunny.");
    let calls: Vec<(&str, &Value)> = collected
        .tool_calls()
        .into_iter()
        .map(|call| (call.id.as_str(), &call.json))
        .collect();
    assert_eq!(
        calls,
        [
            ("chatcmpl-tool-a63e57fb481c46ef", &json!({"city": "Paris"})),
            ("chatcmpl-tool-b8c04bc5e1f87645", &json!({"city": "Rome"})),
        ]
    );

    let bodies = transport.bodies();
    assert_eq!(bodies.len(), 2);
    for body in &bodies {
        assert_eq!(body["model"], "deepseek-v4-1-flash-1017");
        assert_mistral_accepts(body);
    }
    let results = tool_results(&bodies[1]);
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].0, "chatcmpl-tool-a63e57fb481c46ef");
    assert!(results[0].1.contains("Paris"), "{results:?}");
    assert_eq!(results[1].0, "chatcmpl-tool-b8c04bc5e1f87645");
    assert!(results[1].1.contains("Rome"), "{results:?}");
}

#[tokio::test]
async fn large_reasons_then_calls_tools_in_one_chunk() {
    let transport = ScriptedMistral::new([
        large_tool_calls(),
        text_answer("mistral-large-4-0", "Sunny in both."),
    ]);

    let collected = run_turn(&transport, "mistral/mistral-large-4-0").await;

    assert!(collected.error.is_none(), "{:?}", collected.error);
    assert_eq!(collected.content(), "Sunny in both.");
    assert_eq!(collected.tool_responses().len(), 2);
    let bodies = transport.bodies();
    assert_eq!(bodies.len(), 2);
    assert_mistral_accepts(&bodies[1]);
    let ids: Vec<String> = tool_results(&bodies[1])
        .into_iter()
        .map(|(id, _)| id)
        .collect();
    assert_eq!(ids, ["9K9bLv83K", "4mumEtXH5"]);
}

#[tokio::test]
async fn an_internal_upstream_model_runs_on_its_tier() {
    let transport = ScriptedMistral::new([text_answer("deepseek-v4-1-flash-1017", "A title")]);

    let collected = run_turn(&transport, "anthropic/claude-haiku-4-5").await;

    assert!(collected.error.is_none(), "{:?}", collected.error);
    assert_eq!(transport.bodies()[0]["model"], "deepseek-v4-1-flash-1017");
}

#[tokio::test]
async fn an_unknown_model_fails_without_a_request() {
    let transport = ScriptedMistral::new([]);

    let collected = run_turn(&transport, "anthropic/claude-big-burger").await;

    assert!(
        matches!(&collected.error, Some(crate::AgentError::UnknownModel(model)) if model == "anthropic/claude-big-burger"),
        "{:?}",
        collected.error
    );
    assert!(transport.bodies().is_empty());

    // On Mistral itself, only the catalog's models and the tier models run.
    let router = router(&transport);
    assert!(router.route("mistral/mistral-tiny-latest").is_err());
    assert!(router.route("mistral/zai-glm-5-3-flash").is_ok());
    assert!(router.route("mistral/deepseek-v4-1-flash-1017").is_ok());
}

/// One real tool-using turn per catalog model against Mistral's API. Run with
/// `--ignored` and `MISTRAL_API_KEY` set; it fails without the key.
#[tokio::test]
#[ignore = "calls Mistral's API"]
async fn mistral_live_contract() {
    let key = macro_env_var::read_env("MISTRAL_API_KEY").expect("MISTRAL_API_KEY is set");
    let client = openai::CompletionsClient::builder()
        .api_key(key)
        .base_url("https://api.mistral.ai/v1")
        .http_client(MistralWire::new(
            rig_core::http_client::ReqwestClient::default(),
        ))
        .build()
        .unwrap();
    let strict = StrictRouting::new(
        "mistral",
        "mistral/deepseek-v4-1-flash-1017",
        "mistral/mistral-large-4-0",
    )
    .unwrap();
    let router = ModelRouter::strict_for_test(strict).with_mistral_client(client);

    for model in crate::self_hosted::catalog() {
        let mut session = util::test_loop()
            .with_max_tokens(4096)
            .with_model(&model.id)
            .test_routed_session(
                &router,
                util::single_tool_set::<Weather, ()>(),
                Arc::new(()),
                "Answer with the weather tool. Call it once for each city.",
                util::usage_ctx(),
            )
            .await;
        let collected = util::drive(&mut session, "What is the weather in Paris and Rome?").await;

        assert!(
            collected.error.is_none(),
            "{}: {:?}",
            model.id,
            collected.error
        );
        assert!(
            collected.tool_responses().len() >= 2,
            "{}: {:?}",
            model.id,
            collected.tool_calls()
        );
        assert!(
            !collected.content().trim().is_empty(),
            "{} answered nothing",
            model.id
        );
    }
}

#[tokio::test]
async fn a_reasoning_completion_returns_its_text_without_foreign_params() {
    let reasoning_answer = json!({
        "id": "r1", "object": "chat.completion", "created": 1, "model": "mistral-large-4-0",
        "choices": [{"index": 0, "finish_reason": "stop", "message": {
            "role": "assistant", "tool_calls": null,
            "content": [
                {"type": "thinking", "thinking": [{"type": "text", "text": "17 * 23"}], "closed": true},
                {"type": "text", "text": "391"},
            ],
        }}],
        "usage": {"prompt_tokens": 28, "completion_tokens": 37, "total_tokens": 65},
    });
    let transport = ScriptedMistral::new([reasoning_answer.to_string()]);
    let Ok(RoutedModel::OpenAiChatCompletions(model)) =
        router(&transport).route("anthropic/claude-sonnet-5-5")
    else {
        panic!("an internal Sonnet call should run on Mistral's Chat Completions");
    };
    // Parameters written for Anthropic and Fireworks, as callers pass them.
    let agent = AgentBuilder::new(model.completion())
        .max_tokens(50)
        .additional_params(json!({
            "thinking": {"type": "adaptive"},
            "output_config": {"effort": "low"},
            "reasoning_effort": "none",
            "temperature": 0,
        }))
        .build();

    let answer = agent.prompt("What is 17*23?").await.unwrap();

    assert_eq!(answer, "391");
    let body = &transport.bodies()[0];
    assert_eq!(body["model"], "mistral-large-4-0");
    assert_eq!(body["temperature"], 0);
    assert_eq!(body["max_tokens"], 50);
    assert_mistral_accepts(body);
}
