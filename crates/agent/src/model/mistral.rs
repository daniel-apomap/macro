//! Mistral's dialect of the Chat Completions API, applied to the serialized
//! request and response so Mistral rides rig's OpenAI-compatible client.
//!
//! Checked against the live API (2026-11-30) with `mistral-large-4-0`,
//! `deepseek-v4-1-flash-1017` and `zai-glm-5-3-flash`:
//!
//! - Any field Mistral does not know is a 422 `extra_forbidden`, on the body
//!   and on each message. Rig's OpenAI messages can carry `name` and
//!   `reasoning_content`, and callers written for another provider pass
//!   their own extras (`thinking`, `output_config`, `speed`). Unknown fields
//!   are dropped here.
//! - `reasoning_effort` takes only the values each model lists (checked
//!   2026-12-08; see [`ReasoningEffort::supported`]), and any other is a 400.
//!   It is kept when the model takes its value and dropped otherwise, as is
//!   the `none` one-shot callers send to every model, which only DeepSeek
//!   V4.1 Flash takes.
//! - Reasoning models answer with `content` as a list of `thinking` and
//!   `text` chunks. Rig parses a streamed list, keeping the text, but not a
//!   whole response's; the text is joined into a string here.
//! - Tool call ids of any shape, `stream_options`, `tool_choice: "required"`
//!   and images in user and tool messages are accepted as rig sends them.
//! - A conversation ending in an assistant message is refused (400) unless
//!   that message sets `prefix`; rig never ends one that way.

use bytes::Bytes;
use rig_core::http_client::{
    self, HttpClientExt, LazyBody, MultipartForm, Request, Response, StreamingResponse,
};
use serde_json::{Map, Value};

use crate::model::ReasoningEffort;

#[cfg(test)]
mod test;

/// Top-level request fields Mistral accepts that Macro may send.
const REQUEST_FIELDS: &[&str] = &[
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

/// The fields a message of `role` may carry.
fn message_fields(role: Option<&str>) -> &'static [&'static str] {
    match role {
        Some("assistant") => &["role", "content", "tool_calls", "prefix"],
        Some("tool") => &["role", "content", "tool_call_id", "name"],
        _ => &["role", "content"],
    }
}

/// Speaks Mistral's dialect to `inner`, which sends the request.
#[derive(Debug, Clone, Default)]
pub struct MistralWire<H> {
    inner: H,
}

impl<H> MistralWire<H> {
    /// Shape requests to, and responses from, `inner`.
    pub fn new(inner: H) -> Self {
        Self { inner }
    }
}

impl<H: HttpClientExt + Clone + 'static> HttpClientExt for MistralWire<H> {
    fn send<T, U>(
        &self,
        request: Request<T>,
    ) -> impl Future<Output = http_client::Result<Response<LazyBody<U>>>> + Send + 'static
    where
        T: Into<Bytes> + Send,
        U: From<Bytes> + Send + 'static,
    {
        let shaped = shape_request(request.map(Into::into));
        let inner = self.inner.clone();
        async move {
            let (mut parts, body) = inner.send::<_, Bytes>(shaped).await?.into_parts();
            // The body may be rewritten, so its length is not known yet.
            parts.headers.remove("content-length");
            let body: LazyBody<U> =
                Box::pin(async move { Ok(U::from(shape_response(body.await?))) });
            Ok(Response::from_parts(parts, body))
        }
    }

    fn send_multipart<U>(
        &self,
        request: Request<MultipartForm>,
    ) -> impl Future<Output = http_client::Result<Response<LazyBody<U>>>> + Send + 'static
    where
        U: From<Bytes> + Send + 'static,
    {
        self.inner.send_multipart(request)
    }

    async fn send_streaming<T>(&self, request: Request<T>) -> http_client::Result<StreamingResponse>
    where
        T: Into<Bytes> + Send,
    {
        self.inner
            .send_streaming(shape_request(request.map(Into::into)))
            .await
    }
}

/// The request with only the fields Mistral accepts. A body that is not a
/// JSON object is sent as it is.
fn shape_request(request: Request<Bytes>) -> Request<Bytes> {
    let (mut parts, body) = request.into_parts();
    let Ok(Value::Object(mut fields)) = serde_json::from_slice::<Value>(&body) else {
        return Request::from_parts(parts, body);
    };

    let effort = fields.remove("reasoning_effort");
    let mut dropped = keep_fields(&mut fields, REQUEST_FIELDS);
    match effort {
        Some(effort) if takes_effort(&fields, &effort) => {
            fields.insert("reasoning_effort".to_owned(), effort);
        }
        Some(_) => dropped.push("reasoning_effort".to_owned()),
        None => {}
    }
    if let Some(Value::Array(messages)) = fields.get_mut("messages") {
        for message in messages.iter_mut().filter_map(Value::as_object_mut) {
            let role = message
                .get("role")
                .and_then(Value::as_str)
                .map(str::to_owned);
            keep_fields(message, message_fields(role.as_deref()));
        }
    }
    if !dropped.is_empty() {
        tracing::debug!(fields = ?dropped, "dropped request fields Mistral does not accept");
    }

    let Ok(shaped) = serde_json::to_vec(&fields) else {
        return Request::from_parts(parts, body);
    };
    // The body changed length; let the transport compute it.
    parts.headers.remove("content-length");
    Request::from_parts(parts, Bytes::from(shaped))
}

/// Whether the request's model takes `effort`. The body names the model
/// without its `mistral/` routing prefix.
fn takes_effort(fields: &Map<String, Value>, effort: &Value) -> bool {
    let Some(model) = fields.get("model").and_then(Value::as_str) else {
        return false;
    };
    let Some(Ok(effort)) = effort.as_str().map(str::parse::<ReasoningEffort>) else {
        return false;
    };
    effort.explicit_for(&format!("mistral/{model}")).is_some()
}

/// Remove every field of `object` not in `allowed`, returning their names.
fn keep_fields(object: &mut Map<String, Value>, allowed: &[&str]) -> Vec<String> {
    let dropped: Vec<String> = object
        .keys()
        .filter(|key| !allowed.contains(&key.as_str()))
        .cloned()
        .collect();
    for key in &dropped {
        object.remove(key);
    }
    dropped
}

/// A whole response with each message's chunk list joined into its text,
/// leaving the reasoning out. Anything else is returned as it is.
fn shape_response(body: Bytes) -> Bytes {
    let Ok(mut response) = serde_json::from_slice::<Value>(&body) else {
        return body;
    };
    let Some(choices) = response.get_mut("choices").and_then(Value::as_array_mut) else {
        return body;
    };

    let mut changed = false;
    for content in choices
        .iter_mut()
        .filter_map(|choice| choice.pointer_mut("/message/content"))
    {
        if let Value::Array(chunks) = content {
            *content = Value::String(text_of(chunks));
            changed = true;
        }
    }
    if !changed {
        return body;
    }
    serde_json::to_vec(&response).map_or(body, Bytes::from)
}

/// The `text` chunks of a content list, in order.
fn text_of(chunks: &[Value]) -> String {
    chunks
        .iter()
        .filter(|chunk| chunk.get("type").and_then(Value::as_str) == Some("text"))
        .filter_map(|chunk| chunk.get("text").and_then(Value::as_str))
        .collect()
}
