use super::*;
use serde_json::json;

fn shaped_body(body: Value) -> Value {
    let request = Request::builder()
        .method("POST")
        .uri("https://api.mistral.ai/v1/chat/completions")
        .header("content-length", "1")
        .body(Bytes::from(body.to_string()))
        .unwrap();
    let shaped = shape_request(request);
    assert!(shaped.headers().get("content-length").is_none());
    serde_json::from_slice(shaped.body()).unwrap()
}

#[test]
fn requests_keep_only_the_fields_mistral_accepts() {
    let shaped = shaped_body(json!({
        "model": "mistral-large-4-0",
        "messages": [
            {"role": "system", "content": "Be brief.", "name": "macro"},
            {"role": "user", "name": "someone", "content": [
                {"type": "text", "text": "What is in this picture?"},
                {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
            ]},
            {"role": "assistant", "content": null, "reasoning_content": "hidden", "name": "macro",
             "tool_calls": [{"id": "call_1", "type": "function",
                             "function": {"name": "look", "arguments": "{}"}}]},
            {"role": "tool", "tool_call_id": "call_1", "name": "look", "content": "a cat"},
        ],
        "tools": [{"type": "function", "function": {"name": "look", "parameters": {}}}],
        "tool_choice": "auto",
        "temperature": 0,
        "max_tokens": 24,
        "stream": true,
        "stream_options": {"include_usage": true},
        "thinking": {"type": "adaptive"},
        "output_config": {"effort": "low"},
        "reasoning_effort": "none",
        "speed": "fast",
    }));

    assert_eq!(
        shaped,
        json!({
            "model": "mistral-large-4-0",
            "messages": [
                {"role": "system", "content": "Be brief."},
                {"role": "user", "content": [
                    {"type": "text", "text": "What is in this picture?"},
                    {"type": "image_url", "image_url": {"url": "data:image/png;base64,AAAA"}},
                ]},
                {"role": "assistant", "content": null,
                 "tool_calls": [{"id": "call_1", "type": "function",
                                 "function": {"name": "look", "arguments": "{}"}}]},
                {"role": "tool", "tool_call_id": "call_1", "name": "look", "content": "a cat"},
            ],
            "tools": [{"type": "function", "function": {"name": "look", "parameters": {}}}],
            "tool_choice": "auto",
            "temperature": 0,
            "max_tokens": 24,
            "stream": true,
            "stream_options": {"include_usage": true},
        })
    );
}

#[test]
fn an_effort_is_sent_only_to_a_model_that_takes_it() {
    let effort = |model: &str, effort: &str| {
        shaped_body(json!({"model": model, "messages": [], "reasoning_effort": effort}))
            .get("reasoning_effort")
            .cloned()
    };

    assert_eq!(effort("mistral-large-4-0", "medium"), Some(json!("medium")));
    assert_eq!(effort("zai-glm-5-3-flash", "max"), Some(json!("max")));
    assert_eq!(
        effort("deepseek-v4-1-flash-1017", "none"),
        Some(json!("none"))
    );
    assert_eq!(
        effort("deepseek-v4-1-flash-1017", "xhigh"),
        Some(json!("xhigh"))
    );
    // Values the live API refused for that model, and ones Macro never sends.
    assert_eq!(effort("mistral-large-4-0", "none"), None);
    assert_eq!(effort("mistral-large-4-0", "max"), None);
    assert_eq!(effort("zai-glm-5-3-flash", "medium"), None);
    assert_eq!(effort("deepseek-v4-1-flash-1017", "medium"), None);
    assert_eq!(effort("mistral-large-4-0", "default"), None);
    assert_eq!(effort("mistral-small-unlisted", "high"), None);
}

#[test]
fn a_body_that_is_not_a_json_object_is_sent_unchanged() {
    let request = Request::builder()
        .uri("https://api.mistral.ai/v1/models")
        .body(Bytes::from_static(b"not json"))
        .unwrap();
    assert_eq!(
        shape_request(request).body(),
        &Bytes::from_static(b"not json")
    );
}

#[test]
fn reasoning_responses_keep_only_their_text() {
    let body = json!({
        "id": "r1", "object": "chat.completion", "created": 1, "model": "mistral-large-4-0",
        "choices": [{"index": 0, "finish_reason": "stop", "message": {
            "role": "assistant", "tool_calls": null,
            "content": [
                {"type": "thinking", "thinking": [{"type": "text", "text": "17 * 23 = 391"}], "closed": true},
                {"type": "text", "text": "39"},
                {"type": "text", "text": "1"},
            ],
        }}],
        "usage": {"prompt_tokens": 28, "completion_tokens": 37, "total_tokens": 65},
    });

    let shaped: Value =
        serde_json::from_slice(&shape_response(Bytes::from(body.to_string()))).unwrap();

    assert_eq!(shaped["choices"][0]["message"]["content"], json!("391"));
    assert_eq!(shaped["usage"], body["usage"]);
}

#[test]
fn plain_responses_are_returned_byte_for_byte() {
    let body = Bytes::from_static(
        br#"{"choices":[{"index":0,"message":{"role":"assistant","content":"Hi"}}]}"#,
    );
    assert_eq!(shape_response(body.clone()), body);
    assert_eq!(
        shape_response(Bytes::from_static(b"[]")),
        Bytes::from_static(b"[]")
    );
}
