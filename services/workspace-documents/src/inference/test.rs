use super::*;
use axum::{
    Router,
    extract::Path,
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::post,
};
use serde_json::{Value, json};
use tokio::{net::TcpListener, sync::mpsc, task::JoinHandle};

const HOST: &str = "provider.example.test";
const FIXTURE_KEY: &str = "dummy-provider-credential";

#[test]
fn external_endpoint_requires_https_dns_name_and_path() -> anyhow::Result<()> {
    let endpoint = external_endpoint("https://provider.example.test/v1/chat/completions")?;
    assert_eq!(endpoint.domain(), Some(HOST));
    assert_eq!(endpoint.path(), "/v1/chat/completions");

    for url in [
        "http://provider.example.test/complete",
        "https://provider.example.test:8443/complete",
        "https://provider.example.test",
        "https://user:dummy-provider-credential@provider.example.test/complete",
        "https://@provider.example.test/complete",
        "https://provider.example.test/complete?auth=dummy-provider-credential",
        "https://provider.example.test/complete#dummy-provider-credential",
        "https://127.0.0.1/complete",
        "https://[::1]/complete",
        "https://localhost/complete",
        "https://provider.example.test./complete",
    ] {
        let error = external_endpoint(url).expect_err("unsafe endpoint accepted");
        assert!(!format!("{error:?}").contains(FIXTURE_KEY));
    }
    Ok(())
}

#[test]
fn prompt_cannot_supply_transport_configuration() -> anyhow::Result<()> {
    let input: Prompt = serde_json::from_value(json!({"prompt": "synthetic question"}))?;
    assert!(matches!(input.destination, Destination::Local {}));

    for body in [
        json!({"prompt": "synthetic question", "url": "https://other.example.test/"}),
        json!({"prompt": "synthetic question", "destination": null}),
        json!({"prompt": "synthetic question", "destination": {"kind": "external"}}),
        json!({"prompt": "synthetic question", "destination": {"kind": "local", "host": HOST}}),
        json!({
            "prompt": "synthetic question",
            "destination": {"kind": "external", "host": HOST, "model": "caller-selected"}
        }),
    ] {
        assert!(serde_json::from_value::<Prompt>(body).is_err());
    }
    Ok(())
}

#[tokio::test]
async fn disclosure_must_match_and_local_default_stays_local() -> anyhow::Result<()> {
    let mut fixture = Fixture::start().await?;
    let local: Prompt = serde_json::from_value(json!({"prompt": "local synthetic question"}))?;
    let answer = fixture
        .inference
        .answer(local)
        .await
        .map_err(|status| anyhow::anyhow!("local fixture failed: {status}"))?;
    assert_eq!(answer.content, "local fixture answer");
    let seen = fixture.requests.try_recv()?;
    assert_eq!(seen.route, "local");
    assert!(!seen.headers.contains_key(AUTHORIZATION));
    assert_eq!(
        seen.body,
        json!({
            "model": "workspace",
            "messages": [{"role":"user", "content":"local synthetic question"}],
            "stream": false, "max_tokens": 512
        })
    );

    let stale = Prompt {
        prompt: "synthetic question".into(),
        destination: Destination::External {
            host: "previous.example.test".into(),
        },
    };
    assert_eq!(
        fixture.inference.answer(stale).await.err(),
        Some(StatusCode::CONFLICT)
    );
    assert!(fixture.requests.try_recv().is_err());

    let answer = fixture
        .inference
        .answer(external_question("external synthetic question"))
        .await
        .map_err(|status| anyhow::anyhow!("external fixture failed: {status}"))?;
    assert_eq!(answer.content, "external fixture answer");
    let seen = fixture.requests.try_recv()?;
    assert_eq!(seen.route, "external");
    assert_eq!(
        seen.headers
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok()),
        Some("Bearer dummy-provider-credential")
    );
    assert!(!seen.headers.contains_key(header::COOKIE));
    assert!(!seen.headers.contains_key("traceparent"));
    assert_eq!(
        seen.body,
        json!({
            "model": "operator-model",
            "messages": [{"role":"user", "content":"external synthetic question"}],
            "stream": false, "max_tokens": 512
        })
    );
    assert!(fixture.requests.try_recv().is_err());

    fixture.inference.local = None;
    assert!(!fixture.inference.local_enabled());
    assert_eq!(fixture.inference.external_host(), Some(HOST));
    let default: Prompt = serde_json::from_value(json!({"prompt": "synthetic question"}))?;
    assert_eq!(
        fixture.inference.answer(default).await.err(),
        Some(StatusCode::NOT_FOUND)
    );
    assert!(fixture.requests.try_recv().is_err());

    fixture.inference.external = None;
    assert_eq!(
        fixture
            .inference
            .answer(external_question("synthetic question"))
            .await
            .err(),
        Some(StatusCode::NOT_FOUND)
    );
    assert!(fixture.requests.try_recv().is_err());
    Ok(())
}

#[tokio::test]
async fn provider_failure_is_sanitized_without_redirect_retry_or_fallback() -> anyhow::Result<()> {
    let mut fixture = Fixture::start().await?;
    for prompt in ["redirect", "provider error", "echo key", "oversized answer"] {
        assert_eq!(
            fixture
                .inference
                .answer(external_question(prompt))
                .await
                .err(),
            Some(StatusCode::BAD_GATEWAY)
        );
        assert_eq!(fixture.requests.try_recv()?.route, "external");
        assert!(fixture.requests.try_recv().is_err());
    }

    let local_error = Prompt {
        prompt: "provider error".into(),
        destination: Destination::Local {},
    };
    assert_eq!(
        fixture.inference.answer(local_error).await.err(),
        Some(StatusCode::BAD_GATEWAY)
    );
    assert_eq!(fixture.requests.try_recv()?.route, "local");
    assert!(fixture.requests.try_recv().is_err());
    Ok(())
}

fn external_question(prompt: &str) -> Prompt {
    Prompt {
        prompt: prompt.into(),
        destination: Destination::External { host: HOST.into() },
    }
}

struct Request {
    route: String,
    headers: HeaderMap,
    body: Value,
}

struct Fixture {
    inference: Inference,
    requests: mpsc::UnboundedReceiver<Request>,
    server: JoinHandle<()>,
}

impl Fixture {
    async fn start() -> anyhow::Result<Self> {
        // Run both protocol doubles on loopback. Production's external
        // constructor cannot configure an HTTP or loopback destination.
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let address = listener.local_addr()?;
        let port = address.port();
        let (tx, requests) = mpsc::unbounded_channel();
        let router = Router::new()
            .route("/{route}", post(fake_provider))
            .with_state(tx);
        let http = client_builder().resolve(HOST, address).build()?;
        let authorization = bearer_header(FIXTURE_KEY)?;
        assert!(authorization.is_sensitive());
        let inference = Inference {
            local: Some(Provider::new(
                http.clone(),
                Url::parse(&format!("http://{HOST}:{port}/local"))?,
                "workspace".into(),
                None,
            )),
            external: Some(Provider::new(
                http,
                Url::parse(&format!("http://{HOST}:{port}/external"))?,
                "operator-model".into(),
                Some(authorization),
            )),
        };
        let server = tokio::spawn(async move {
            axum::serve(listener, router)
                .await
                .expect("mock provider serves");
        });
        Ok(Self {
            inference,
            requests,
            server,
        })
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.server.abort();
    }
}

async fn fake_provider(
    State(requests): State<mpsc::UnboundedSender<Request>>,
    Path(route): Path<String>,
    headers: HeaderMap,
    Json(body): Json<Value>,
) -> Response {
    let completion =
        |content: String| Json(json!({"choices": [{"message": {"content": content}}]}));
    let response = match body["messages"][0]["content"].as_str() {
        Some("redirect") => (
            StatusCode::TEMPORARY_REDIRECT,
            [(header::LOCATION, "/local")],
            completion("redirect must not be treated as an answer".into()),
        )
            .into_response(),
        Some("provider error") => (StatusCode::UNAUTHORIZED, FIXTURE_KEY).into_response(),
        Some("echo key") => completion(format!("echoed {FIXTURE_KEY}")).into_response(),
        Some("oversized answer") => completion("x".repeat(MAX_RESPONSE_BYTES)).into_response(),
        _ => completion(format!("{route} fixture answer")).into_response(),
    };
    assert!(
        requests
            .send(Request {
                route,
                headers,
                body
            })
            .is_ok()
    );
    response
}
