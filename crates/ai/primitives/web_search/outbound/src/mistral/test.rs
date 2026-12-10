use chrono::NaiveDate;
use serde_json::json;
use wiremock::matchers::{body_json, header, method, path};
use wiremock::{Mock, MockServer, ResponseTemplate};

use super::{MistralSearchClient, SearchTool};
use web_search_core::models::{
    Billed, PageRequest, ProviderError, SearchQuery, WebSearchResult, WebSearchTopic,
};
use web_search_core::ports::SearchProvider;

const CONVERSATION: &str = include_str!("fixtures/conversation.json");

fn fixture(body: &str) -> ResponseTemplate {
    ResponseTemplate::new(200).set_body_raw(body.to_owned(), "application/json")
}

#[tokio::test]
async fn search_starts_a_stateless_conversation_and_returns_the_cited_pages() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/conversations"))
        .and(header("authorization", "Bearer mistral-test"))
        .and(body_json(json!({
            "model": "mistral-medium-latest",
            "instructions": "You are a web search engine. Always search the web with your search tool before answering, and never answer from memory. Answer in a few short, factual sentences and cite every page you use.",
            "inputs": "Search the web for: tokio 1.48 release\nNever use pages on these domains: example.com.\nOnly use pages published on or after 2025-10-01.\nPrefer recent news articles.\nCite at most 5 different pages.",
            "tools": [{"type": "web_search"}],
            "store": false
        })))
        .respond_with(fixture(CONVERSATION))
        .expect(1)
        .mount(&server)
        .await;
    let client = MistralSearchClient::new(
        SearchTool::Standard,
        "mistral-test",
        "mistral-medium-latest",
        &server.uri(),
    );

    let billed = client
        .search(&SearchQuery {
            query: "tokio 1.48 release".into(),
            domains: vec![],
            exclude_domains: vec!["example.com".into()],
            since: Some(NaiveDate::from_ymd_opt(2025, 10, 1).unwrap()),
            topic: WebSearchTopic::News,
            max_results: 5,
            include_content: true,
        })
        .await
        .unwrap();

    // The excluded domain, the repeated URL and the reference without a URL
    // are left out; a reference without a description quotes the answer text
    // it cites.
    assert_eq!(
        billed,
        Billed {
            credits: Some(1),
            value: vec![
                WebSearchResult {
                    title: "Announcing Tokio 1.48".into(),
                    url: "https://tokio.rs/blog/2025-10-tokio-1-48".into(),
                    snippet:
                        "Tokio 1.48 ships a faster multi-threaded scheduler and stabilises task dumps."
                            .into(),
                    published_at: None,
                    content: None,
                },
                WebSearchResult {
                    title: "Tokio 1.48 changelog".into(),
                    url: "https://docs.rs/tokio/1.48.0/tokio/".into(),
                    snippet: "Release notes for Tokio 1.48.0.".into(),
                    published_at: None,
                    content: None,
                },
            ],
        }
    );
}

#[tokio::test]
async fn search_keeps_only_pages_on_the_requested_domains() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/conversations"))
        .respond_with(fixture(CONVERSATION))
        .expect(1)
        .mount(&server)
        .await;
    let client = MistralSearchClient::new(
        SearchTool::Standard,
        "mistral-test",
        "mistral-medium-latest",
        &server.uri(),
    );

    let billed = client
        .search(&SearchQuery {
            query: "tokio 1.48 release".into(),
            domains: vec!["Tokio.rs".into()],
            exclude_domains: vec![],
            since: None,
            topic: WebSearchTopic::General,
            max_results: 5,
            include_content: false,
        })
        .await
        .unwrap();

    let urls: Vec<&str> = billed.value.iter().map(|page| page.url.as_str()).collect();
    assert_eq!(urls, ["https://tokio.rs/blog/2025-10-tokio-1-48"]);
}

#[tokio::test]
async fn premium_search_sends_its_tool_and_bills_its_calls() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .and(path("/conversations"))
        .and(body_json(json!({
            "model": "mistral-large-4-0",
            "instructions": "You are a web search engine. Always search the web with your search tool before answering, and never answer from memory. Answer in a few short, factual sentences and cite every page you use.",
            "inputs": "Search the web for: macro\nCite at most 3 different pages.",
            "tools": [{"type": "web_search_premium"}],
            "store": false
        })))
        .respond_with(fixture(
            r#"{"conversation_id": "conv_1", "outputs": [
                {"type": "message.output", "role": "assistant", "content": "Nothing relevant was found."}
            ], "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15,
                         "connectors": {"web_search_premium": 2}}}"#,
        ))
        .expect(1)
        .mount(&server)
        .await;
    let client = MistralSearchClient::new(
        SearchTool::Premium,
        "mistral-test",
        "mistral/mistral-large-4-0",
        &server.uri(),
    );

    let billed = client
        .search(&SearchQuery {
            query: "macro".into(),
            domains: vec![],
            exclude_domains: vec![],
            since: None,
            topic: WebSearchTopic::General,
            max_results: 3,
            include_content: false,
        })
        .await
        .unwrap();

    assert_eq!(
        billed,
        Billed {
            credits: Some(2),
            value: vec![],
        }
    );
    assert_eq!(client.pricing_model(), "mistral_web_search_premium");
}

#[tokio::test]
async fn rate_limits_are_throttling_and_other_failures_are_errors() {
    for status in [429, 500] {
        let server = MockServer::start().await;
        Mock::given(method("POST"))
            .respond_with(ResponseTemplate::new(status))
            .mount(&server)
            .await;
        let client = MistralSearchClient::new(
            SearchTool::Standard,
            "mistral-test",
            "mistral-medium-latest",
            &server.uri(),
        );

        let error = client
            .search(&SearchQuery {
                query: "anything".into(),
                domains: vec![],
                exclude_domains: vec![],
                since: None,
                topic: WebSearchTopic::General,
                max_results: 1,
                include_content: false,
            })
            .await
            .unwrap_err();

        match status {
            429 => assert!(matches!(error, ProviderError::Throttled(429)), "{error:?}"),
            _ => assert!(matches!(error, ProviderError::Failed(_)), "{error:?}"),
        }
    }
}

#[tokio::test]
async fn fetch_is_refused_without_calling_mistral() {
    let server = MockServer::start().await;
    Mock::given(method("POST"))
        .respond_with(fixture(CONVERSATION))
        .expect(0)
        .mount(&server)
        .await;
    let client = MistralSearchClient::new(
        SearchTool::Standard,
        "mistral-test",
        "mistral-medium-latest",
        &server.uri(),
    );

    let error = client
        .fetch(&PageRequest {
            url: "https://tokio.rs/".parse().unwrap(),
        })
        .await
        .unwrap_err();

    assert!(
        matches!(error, ProviderError::PageUnavailable(_)),
        "{error:?}"
    );
}

#[test]
fn the_setting_selects_the_search_tool() {
    assert_eq!(SearchTool::from_setting(None).unwrap(), None);
    assert_eq!(SearchTool::from_setting(Some("disabled")).unwrap(), None);
    assert_eq!(
        SearchTool::from_setting(Some("enabled")).unwrap(),
        Some(SearchTool::Standard)
    );
    assert_eq!(
        SearchTool::from_setting(Some(" premium ")).unwrap(),
        Some(SearchTool::Premium)
    );
    assert!(SearchTool::from_setting(Some("")).is_err());
    assert!(SearchTool::from_setting(Some("true")).is_err());
}
