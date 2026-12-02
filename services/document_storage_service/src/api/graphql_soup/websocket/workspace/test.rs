use std::{collections::HashMap, net::SocketAddr, sync::Mutex};

use async_graphql::{Context, EmptyMutation, Object, Schema, Subscription};
use axum::{Router, response::IntoResponse, routing::get};
use futures::{SinkExt, Stream, StreamExt};
use jsonwebtoken::{Algorithm, EncodingKey, Header, encode};
use macro_auth::{credential::access_token_cookie_name, middleware::decode_jwt::MacroAccessToken};
use serde_json::{Value, json};
use tokio::{
    net::{TcpListener, TcpStream},
    sync::broadcast,
    task::JoinHandle,
    time::{advance, pause, resume, timeout},
};
use tokio_tungstenite_signal::{WebSocketStream, client_async};
use tungstenite_signal::{
    Message,
    client::IntoClientRequest,
    error::Error as WsError,
    handshake::client::{Request as UpgradeRequest, Response as UpgradeResponse},
};

use super::*;
use crate::api::graphql_soup::websocket::GraphqlWebSocketUpgrade;

const ORIGIN: &str = "https://workspace.example.test";
const WS_PATH: &str = "/dss/items/soup/graphql/ws/workspace";

struct Query;

#[Object]
impl Query {
    async fn ready(&self) -> bool {
        true
    }
}

struct Subscriptions;

#[Subscription]
impl Subscriptions {
    async fn soup_updates(&self, ctx: &Context<'_>) -> impl Stream<Item = String> {
        let receiver = ctx
            .data_unchecked::<broadcast::Sender<String>>()
            .subscribe();
        let viewer = ctx.data_unchecked::<String>().clone();
        futures::stream::once(future::ready(viewer)).chain(futures::stream::unfold(
            receiver,
            |mut receiver| async move { receiver.recv().await.ok().map(|value| (value, receiver)) },
        ))
    }

    async fn agent_session_log_appended(&self, ctx: &Context<'_>) -> impl Stream<Item = String> {
        assert!(
            ctx.data_opt::<complete_graph::RequireCurrentAgentSessionLogAccess>()
                .is_some()
        );
        futures::stream::once(future::ready(String::from("agent log")))
    }

    async fn agent_session_activity_appended(&self) -> impl Stream<Item = String> {
        futures::stream::once(future::ready(String::from("agent activity")))
    }
}

type Client = WebSocketStream<TcpStream>;

struct Server {
    address: SocketAddr,
    task: JoinHandle<std::io::Result<()>>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn listen(router: Router) -> Server {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    Server {
        address: listener.local_addr().unwrap(),
        task: tokio::spawn(async move { axum::serve(listener, router).await }),
    }
}

struct Fixture {
    _auth: Server,
    statuses: Arc<Mutex<HashMap<String, StatusCode>>>,
    socket: Server,
    updates: broadcast::Sender<String>,
}

impl Fixture {
    async fn new(tokens: &[&str]) -> Self {
        let statuses = Arc::new(Mutex::new(
            tokens
                .iter()
                .map(|token| (token.to_string(), StatusCode::NO_CONTENT))
                .collect::<HashMap<_, _>>(),
        ));
        let auth = listen(Router::new().route(
            "/_workspace/session/check",
            get({
                let statuses = statuses.clone();
                move |headers: axum::http::HeaderMap| {
                    let status = if headers.get(header::ORIGIN).is_some_and(|v| v == ORIGIN) {
                        let token = headers["x-workspace-session-token"].to_str().unwrap();
                        statuses
                            .lock()
                            .unwrap()
                            .get(token)
                            .copied()
                            .unwrap_or(StatusCode::UNAUTHORIZED)
                    } else {
                        StatusCode::UNAUTHORIZED
                    };
                    assert!(!headers.contains_key(header::COOKIE));
                    assert!(!headers.contains_key(header::AUTHORIZATION));
                    future::ready(status)
                }
            }),
        ))
        .await;

        let verifier = WorkspaceSessionVerifier::new(&format!(
            "http://{}/_workspace/session/check",
            auth.address,
        ))
        .unwrap();
        let schema = Schema::build(Query, EmptyMutation, Subscriptions).finish();
        let updates = broadcast::channel::<String>(2).0;
        let publisher = updates.clone();
        let socket = listen(Router::new().route(
            WS_PATH,
            get(move |mut parts: Parts, upgrade: GraphqlWebSocketUpgrade| {
                let (verifier, schema, updates) =
                    (verifier.clone(), schema.clone(), updates.clone());
                async move {
                    let session = match WorkspaceSocketSession::admit(
                        verifier,
                        &mut parts,
                        &JwtValidationArgs::new_testing(),
                    )
                    .await
                    {
                        Ok(session) => session,
                        Err(end) => return end.status().into_response(),
                    };
                    let mut data = Data::default();
                    data.insert(String::from("authorized-viewer"));
                    data.insert(updates);
                    upgrade.serve(schema, data, Some(session))
                }
            }),
        ))
        .await;
        Self {
            _auth: auth,
            statuses,
            socket,
            updates: publisher,
        }
    }

    fn request(&self, token: &str) -> UpgradeRequest {
        let mut request = format!("ws://{}{}", self.socket.address, WS_PATH)
            .into_client_request()
            .unwrap();
        let headers = request.headers_mut();
        headers.insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
        headers.insert(
            header::COOKIE,
            HeaderValue::from_str(&format!("{}={token}", access_token_cookie_name())).unwrap(),
        );
        headers.insert(
            header::SEC_WEBSOCKET_PROTOCOL,
            HeaderValue::from_static("graphql-transport-ws"),
        );
        request
    }

    async fn connect(&self, request: UpgradeRequest) -> Result<(Client, UpgradeResponse), WsError> {
        client_async(request, TcpStream::connect(self.socket.address).await?).await
    }

    async fn subscribe(&self, token: &str) -> Client {
        let (mut client, upgrade) = self.connect(self.request(token)).await.unwrap();
        assert_eq!(upgrade.status(), StatusCode::SWITCHING_PROTOCOLS);
        client.send(Message::Text(
            json!({"type":"connection_init","payload":{"authorization":"ignored","user":"other"}})
                .to_string().into(),
        )).await.unwrap();
        assert_eq!(receive(&mut client).await, json!({"type":"connection_ack"}));
        subscribe(&mut client, "live", "subscription { soupUpdates }", None).await;
        let frame = receive(&mut client).await;
        assert_eq!(frame["id"], "live");
        assert_eq!(frame["type"], "next");
        assert_eq!(frame["payload"]["data"]["soupUpdates"], "authorized-viewer");
        client
    }
}

fn signed(sid: &str, expires_in: i64) -> String {
    let now = i64::try_from(UNIX_EPOCH.elapsed().unwrap().as_secs()).unwrap();
    let mut claims = serde_json::to_value(MacroAccessToken {
        aud: String::new(),
        exp: usize::try_from(now + expires_in).unwrap(),
        tid: "fixture".into(),
        iss: String::new(),
        email: "user@example.test".into(),
        fusion_user_id: "fixture-viewer".into(),
        macro_user_id: "macro|user@example.test".into(),
        macro_organization_id: None,
        root_macro_id: None,
    })
    .unwrap();
    claims["sid"] = json!(sid);
    let mut header = Header::new(Algorithm::HS256);
    header.kid = Some("workspace-session".into());
    encode(&header, &claims, &EncodingKey::from_secret(b"")).unwrap()
}

async fn subscribe(client: &mut Client, id: &str, query: &str, operation_name: Option<&str>) {
    client
        .send(Message::Text(
            json!({
                "id": id,
                "type": "subscribe",
                "payload": { "query": query, "operationName": operation_name }
            })
            .to_string()
            .into(),
        ))
        .await
        .unwrap();
}

async fn frame(client: &mut Client) -> Message {
    timeout(Duration::from_secs(4), client.next())
        .await
        .expect("timed out waiting for a WebSocket frame")
        .expect("WebSocket ended without a frame")
        .unwrap()
}

async fn receive(client: &mut Client) -> Value {
    serde_json::from_str(frame(client).await.to_text().unwrap()).unwrap()
}

async fn assert_close(client: &mut Client, code: u16) {
    let Message::Close(Some(close)) = frame(client).await else {
        panic!("expected WebSocket close, not another GraphQL result");
    };
    assert_eq!(u16::from(close.code), code);
}

#[tokio::test]
async fn checks_origin_exact_cookie_and_signed_expiry_before_handshake() {
    let current = signed("current", 300);
    let expired = signed("expired", -1);
    let fixture = Fixture::new(&[&current, &expired]).await;

    let mut wrong_origin = fixture.request(&current);
    wrong_origin.headers_mut().insert(
        header::ORIGIN,
        HeaderValue::from_static("https://other.example.test"),
    );
    let mut missing_origin = fixture.request(&current);
    missing_origin.headers_mut().remove(header::ORIGIN);
    let mut bearer = fixture.request(&current);
    bearer.headers_mut().insert(
        header::AUTHORIZATION,
        HeaderValue::from_str(&format!("Bearer {current}")).unwrap(),
    );
    for request in [
        wrong_origin,
        missing_origin,
        bearer,
        fixture.request(&expired),
        fixture.request("invalid"),
    ] {
        let Err(WsError::Http(response)) = fixture.connect(request).await else {
            panic!("invalid handshake reached the upgrade");
        };
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
    }
    let _ = fixture.subscribe(&current).await;
}

#[tokio::test]
async fn live_session_recheck_closes_only_the_revoked_session_and_fails_closed_on_outage() {
    let first = signed("first-session", 300);
    let second = signed("second-session", 300);
    let fixture = Fixture::new(&[&first, &second]).await;
    let mut first_socket = fixture.subscribe(&first).await;
    let mut second_socket = fixture.subscribe(&second).await;

    fixture
        .statuses
        .lock()
        .unwrap()
        .insert(first, StatusCode::UNAUTHORIZED);
    pause();
    advance(RECHECK_INTERVAL).await;
    resume();
    assert_close(&mut first_socket, 4403).await;
    fixture.updates.send("after revocation".into()).unwrap();
    assert_eq!(
        receive(&mut second_socket).await["payload"]["data"]["soupUpdates"],
        "after revocation"
    );

    fixture
        .statuses
        .lock()
        .unwrap()
        .insert(second, StatusCode::SERVICE_UNAVAILABLE);
    pause();
    advance(RECHECK_INTERVAL).await;
    resume();
    assert_close(&mut second_socket, 1013).await;
}

#[tokio::test]
async fn expiry_closes_an_idle_socket_and_a_fresh_cookie_can_resubscribe() {
    let expiring = signed("same-session", 60);
    let renewed = signed("same-session", 300);
    let fixture = Fixture::new(&[&expiring, &renewed]).await;
    let mut old = fixture.subscribe(&expiring).await;

    pause();
    advance(Duration::from_secs(60)).await;
    resume();
    assert_close(&mut old, 1001).await;
    let _ = fixture.subscribe(&renewed).await;
}

#[tokio::test]
async fn operation_policy_checks_the_selected_field_without_breaking_the_socket() {
    let token = signed("session", 300);
    let fixture = Fixture::new(&[&token]).await;
    let mut client = fixture.subscribe(&token).await;
    for (id, query, name) in [
        ("query", "query { ready }", None),
        (
            "other",
            "subscription { soupUpdates: agentSessionActivityAppended }",
            None,
        ),
        (
            "mutation",
            "subscription Live { soupUpdates } mutation Write { change }",
            Some("Write"),
        ),
    ] {
        subscribe(&mut client, id, query, name).await;
        let result = receive(&mut client).await;
        assert_eq!(result["id"], id);
        assert!(result["payload"]["errors"].is_array());
        assert_eq!(
            receive(&mut client).await,
            json!({"type":"complete","id":id})
        );
    }
    subscribe(
        &mut client,
        "log",
        "subscription AgentSessionLogAppended { agentSessionLogAppended }",
        Some("AgentSessionLogAppended"),
    )
    .await;
    let response = receive(&mut client).await;
    assert_eq!(response["id"], "log");
    assert_eq!(
        response["payload"]["data"]["agentSessionLogAppended"],
        "agent log"
    );
    assert_eq!(
        receive(&mut client).await,
        json!({"type":"complete","id":"log"})
    );

    subscribe(
        &mut client,
        "still-live",
        "subscription Live { aliased: soupUpdates }",
        Some("Live"),
    )
    .await;
    assert_eq!(
        receive(&mut client).await["payload"]["data"]["aliased"],
        "authorized-viewer"
    );
}
