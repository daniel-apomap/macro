use std::{
    net::SocketAddr,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

use anyhow::{Context, ensure};
use axum::http::Method;
use base64::{Engine, engine::general_purpose::STANDARD};
use bebop::SliceWrapper;
use documents::domain::permission_token::encode_permission_token;
use entity_access::domain::models::AccessLevel;
use futures::{SinkExt, StreamExt};
use loro::{LoroDoc, ToJson, VersionVector};
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use sqlx::PgPool;
use sync_service_bebop_schema::{FromPeer, FromRemote};
use sync_service_client::{SyncServiceClient, initialize::SnapshotAlreadyExists};
use tokio::{net::TcpListener, task::JoinHandle, time::timeout};
use tokio_tungstenite::{
    MaybeTlsStream, WebSocketStream, connect_async,
    tungstenite::{
        Error as WsError, Message, client::IntoClientRequest, handshake::client::Request,
    },
};

use super::*;
use crate::{service::Lexical, workspace_session::WorkspaceSessionVerifier};

mod browser;
mod descriptions;
mod forms;
mod sessions;
mod typed;

use sessions::Verifier;

const KEY: HeaderValue = HeaderValue::from_static("sync-key-for-loopback-test-fixtures");
const SIGNING_KEY: &str = "signing-key-for-loopback-test-fixtures";
const SOURCE: &str = "018f0000-0000-7000-8000-000000000001";
const COPY: &str = "018f0000-0000-7000-8000-000000000002";
const OLD_COPY: &str = "018f0000-0000-7000-8000-000000000003";
const TRASHED: &str = "018f0000-0000-7000-8000-000000000004";
const PDF: &str = "018f0000-0000-7000-8000-000000000005";
const MISSING: &str = "018f0000-0000-7000-8000-000000000006";
const OWNER: &str = "macro|owner@example.com";
const READER: &str = "macro|reader@example.com";
const ORIGIN: &str = "http://127.0.0.1";
const COOKIE_KEY: &str = "unused-cookie-key-for-loopback-test";

fn browser_cookie(user: &str, subject: &str) -> anyhow::Result<String> {
    browser_cookie_for_session(user, subject, subject)
}

fn browser_cookie_for_session(user: &str, subject: &str, sid: &str) -> anyhow::Result<String> {
    let mut header = jsonwebtoken::Header::new(jsonwebtoken::Algorithm::HS256);
    header.kid = Some("workspace-session".to_owned());
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let token = jsonwebtoken::encode(
        &header,
        &serde_json::json!({
            "sub": subject,
            "aud": "workspace-test",
            "exp": now + 60,
            "tid": "workspace-test",
            "sid": sid,
            "iss": ORIGIN,
            "email": user.strip_prefix("macro|"),
            "fusion_user_id": subject,
            "macro_user_id": user,
            "root_macro_id": subject,
        }),
        &jsonwebtoken::EncodingKey::from_secret(COOKIE_KEY.as_bytes()),
    )?;
    let name = macro_auth::credential::access_token_cookie_name();
    Ok(format!("{name}={token}"))
}

struct Server {
    address: SocketAddr,
    task: JoinHandle<()>,
}

impl Server {
    async fn start(router: Router) -> anyhow::Result<Self> {
        let listener = TcpListener::bind(("127.0.0.1", 0)).await?;
        let address = listener.local_addr()?;
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.expect("serve loopback");
        });
        Ok(Self { address, task })
    }

    fn client(&self) -> anyhow::Result<SyncServiceClient> {
        Ok(SyncServiceClient::new(
            KEY.to_str()?.to_owned(),
            format!("http://{}", self.address),
        ))
    }

    fn socket_url(&self, id: &str, token: &str) -> String {
        format!("ws://{}/document/{id}/connect?token={token}", self.address)
    }

    fn browser_socket(&self, id: &str, token: &str, cookie: &str) -> anyhow::Result<Request> {
        let mut request = format!(
            "ws://{}/sync/document/{id}/connect?token={token}",
            self.address
        )
        .into_client_request()?;
        request
            .headers_mut()
            .insert(header::ORIGIN, HeaderValue::from_static(ORIGIN));
        request
            .headers_mut()
            .insert(header::COOKIE, HeaderValue::from_str(cookie)?);
        Ok(request)
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn workspace(pool: PgPool) -> anyhow::Result<App> {
    let verifier = WorkspaceSessionVerifier::new("http://127.0.0.1:1/_workspace/session/check")?;
    workspace_with_verifier(pool, false, verifier).await
}

async fn workspace_with_verifier(
    pool: PgPool,
    forms: bool,
    verifier: WorkspaceSessionVerifier,
) -> anyhow::Result<App> {
    let mut app = Workspace::new(
        pool,
        ORIGIN.to_owned(),
        "workspace-test".to_owned(),
        COOKIE_KEY.to_owned(),
        SIGNING_KEY.to_owned(),
        Lexical::new("http://127.0.0.1:1".to_owned(), "not-used".to_owned())?,
        verifier,
    )
    .await?;
    app.form_rooms_enabled = forms;
    Ok(Arc::new(app))
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS", fixtures("rooms"))]
async fn internal_routes_require_the_key_and_share_the_durable_room(
    pool: PgPool,
) -> anyhow::Result<()> {
    let app = workspace(pool.clone()).await?;
    let private = Server::start(router(app.clone(), KEY)).await?;
    let public = Server::start(crate::api::router(app.clone())).await?;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;
    let client = private.client()?;
    for (method, action) in [
        (Method::POST, "initialize"),
        (Method::HEAD, "exists"),
        (Method::GET, "raw"),
        (Method::GET, "metadata"),
        (Method::POST, "copy"),
        (Method::DELETE, "delete"),
        (Method::HEAD, "wakeup"),
    ] {
        let path = format!("/document/{SOURCE}/{action}");
        let denied = http
            .request(method.clone(), format!("http://{}{path}", private.address))
            .send()
            .await?;
        assert_eq!(denied.status(), StatusCode::UNAUTHORIZED, "{action}");
        let absent = http
            .request(method, format!("http://{}{path}", public.address))
            .header(KEY_HEADER, KEY)
            .send()
            .await?;
        assert_eq!(absent.status(), StatusCode::NOT_FOUND, "{action}");
    }

    let exists = format!("http://{}/document/{SOURCE}/exists", private.address);
    for request in [
        http.head(&exists).header(KEY_HEADER, "wrong-key"),
        http.head(&exists)
            .header(KEY_HEADER, KEY)
            .header(KEY_HEADER, KEY),
    ] {
        assert_eq!(request.send().await?.status(), StatusCode::UNAUTHORIZED);
    }
    let initialize = format!("http://{}/document/{SOURCE}/initialize", private.address);
    for body in [vec![1, 0, 0, 0], vec![0, 0, 0, 0, 1], vec![1, 0, 0, 0, 1]] {
        assert_eq!(
            http.post(&initialize)
                .header(KEY_HEADER, KEY)
                .body(body)
                .send()
                .await?
                .status(),
            StatusCode::BAD_REQUEST
        );
    }
    for id in [MISSING, TRASHED, PDF] {
        assert!(
            client
                .initialize_from_snapshot(id, store::SEED)
                .await
                .is_err()
        );
        assert!(!client.exists(id).await?);
    }
    assert!(!client.exists(SOURCE).await?);
    assert!(client.get_raw(SOURCE).await.is_err());

    let (a, b) = tokio::join!(
        client.initialize_from_snapshot(SOURCE, store::SEED),
        client.initialize_from_snapshot(SOURCE, store::SEED)
    );
    let conflict = match (a, b) {
        (Ok(()), Err(error)) | (Err(error), Ok(())) => error,
        _ => anyhow::bail!("expected one initialization conflict"),
    };
    assert!(conflict.is::<SnapshotAlreadyExists>());
    assert!(client.exists(SOURCE).await?);
    let expected = LoroDoc::from_snapshot(store::SEED)?
        .get_deep_value()
        .to_json();
    let raw = client.get_raw(SOURCE).await?;
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&raw)?,
        serde_json::from_str::<serde_json::Value>(&expected)?
    );
    let metadata = client.get_metadata(SOURCE).await?;
    assert_eq!(metadata.id, SOURCE);
    assert!(!metadata.version_id.is_empty());
    assert!(!metadata.peers.is_empty());
    assert!(metadata.peers.iter().all(|peer| peer.user_id == "system"));

    let mut wake = app.wake.subscribe();
    let response = http
        .get(format!(
            "http://{}/document/{SOURCE}/wakeup",
            private.address
        ))
        .header(KEY_HEADER, KEY)
        .send()
        .await?;
    assert_eq!(response.status(), StatusCode::OK);
    assert!(response.json::<serde_json::Value>().await?.is_null());
    assert_eq!(
        timeout(Duration::from_secs(5), wake.recv())
            .await??
            .0
            .to_string(),
        SOURCE
    );

    assert!(client.copy_document(SOURCE, MISSING, None).await.is_err());
    client.copy_document(SOURCE, COPY, None).await?;
    assert_eq!(
        client.get_metadata(COPY).await?.version_id,
        metadata.version_id
    );
    assert!(client.copy_document(SOURCE, COPY, None).await.is_err());
    let deletion = format!("http://{}/document/{COPY}/delete", private.address);
    assert_eq!(
        http.delete(&deletion)
            .header(KEY_HEADER, KEY)
            .send()
            .await?
            .status(),
        StatusCode::CONFLICT,
    );
    assert!(client.exists(COPY).await?);
    sqlx::query!(r#"DELETE FROM "Document" WHERE id = $1"#, COPY)
        .execute(&pool)
        .await?;
    client.delete(COPY).await?;
    client.delete(COPY).await?;
    assert!(!client.exists(COPY).await?);
    assert!(client.exists(SOURCE).await?);

    sqlx::query!(
        r#"INSERT INTO "Document" (id, name, "fileType", owner) VALUES ($1, 'Reused', 'md', $2)"#,
        COPY,
        OWNER
    )
    .execute(&pool)
    .await?;
    let mut body = Vec::new();
    InitializeFromSnapshotRequest {
        snapshot: SliceWrapper::Raw(store::SEED),
    }
    .serialize(&mut body)?;
    assert_eq!(
        http.post(&initialize.replace(SOURCE, COPY))
            .header(KEY_HEADER, KEY)
            .body(body)
            .send()
            .await?
            .status(),
        StatusCode::GONE,
    );
    assert!(client.copy_document(SOURCE, COPY, None).await.is_err());
    assert!(!client.exists(COPY).await?);
    Ok(())
}

type Ws = WebSocketStream<MaybeTlsStream<tokio::net::TcpStream>>;

async fn receive(socket: &mut Ws) -> anyhow::Result<Message> {
    timeout(Duration::from_secs(5), socket.next())
        .await?
        .context("socket ended")?
        .map_err(Into::into)
}

async fn initial_sync(socket: &mut Ws) -> anyhow::Result<LoroDoc> {
    let Message::Binary(frame) = receive(socket).await? else {
        anyhow::bail!("expected initial sync frame");
    };
    ensure!(
        frame.first() == Some(&1),
        "expected one small fixture frame"
    );
    let FromRemote::RemoteInitialSync { snapshot, .. } = FromRemote::deserialize(&frame[1..])?
    else {
        anyhow::bail!("expected initial sync message");
    };
    Ok(LoroDoc::from_snapshot(&snapshot)?)
}

async fn send_update(socket: &mut Ws, update: &[u8], id: &str) -> anyhow::Result<()> {
    let mut frame = vec![1];
    FromPeer::PeerUpdate {
        updates: vec![SliceWrapper::Raw(update)],
        id,
    }
    .serialize(&mut frame)?;
    socket.send(Message::Binary(frame.into())).await?;
    Ok(())
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS", fixtures("rooms"))]
async fn proxied_sockets_use_live_access_and_persist_updates(pool: PgPool) -> anyhow::Result<()> {
    let app = workspace(pool.clone()).await?;
    let private = Server::start(router(app, KEY)).await?;
    let client = private.client()?;
    client.initialize_from_snapshot(SOURCE, store::SEED).await?;
    client.initialize_from_snapshot(COPY, store::SEED).await?;

    let edit = encode_permission_token(
        Some(OWNER.to_owned()),
        SOURCE.into(),
        AccessLevel::Edit,
        SIGNING_KEY,
        None,
    )?;
    let view = encode_permission_token(
        Some(READER.to_owned()),
        SOURCE.into(),
        AccessLevel::View,
        SIGNING_KEY,
        None,
    )?;
    let ungranted = encode_permission_token(
        Some(READER.to_owned()),
        COPY.into(),
        AccessLevel::Edit,
        SIGNING_KEY,
        None,
    )?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let expired = macro_sync_service_jwt::encode(
        &serde_json::json!({
            "document_id": SOURCE, "user_id": OWNER, "access_level": "edit",
            "iss": macro_sync_service_jwt::ISSUER, "exp": now - 1,
        }),
        SIGNING_KEY,
    )?;
    let wrong_kind = macro_sync_service_jwt::encode(
        &serde_json::json!({
            "document_id": SOURCE, "user_id": OWNER, "access_level": "edit",
            "iss": macro_sync_service_jwt::ISSUER, "exp": now + 60,
            "session_kind": "surface", "surface_id": SOURCE,
        }),
        SIGNING_KEY,
    )?;
    for (url, status) in [
        (
            private.socket_url(SOURCE, "not-a-grant"),
            StatusCode::UNAUTHORIZED,
        ),
        (
            private.socket_url(SOURCE, expired.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
        (
            private.socket_url(SOURCE, wrong_kind.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
        (
            private.socket_url(COPY, edit.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
        (
            private.socket_url(COPY, ungranted.as_str()),
            StatusCode::FORBIDDEN,
        ),
    ] {
        let Err(WsError::Http(response)) = connect_async(url).await else {
            anyhow::bail!("unexpected proxy socket handshake");
        };
        assert_eq!(response.status(), status);
    }

    let (mut writer, _) = connect_async(private.socket_url(SOURCE, edit.as_str())).await?;
    let (mut reader, _) = connect_async(private.socket_url(SOURCE, view.as_str())).await?;
    let doc = initial_sync(&mut writer).await?;
    let reader_doc = initial_sync(&mut reader).await?;
    doc.set_peer_id(17)?;
    let vv = doc.oplog_vv();
    let text = doc.get_text("qualification");
    text.push_str("first")?;
    doc.commit();
    let version = doc
        .state_frontiers()
        .iter()
        .find(|op| op.peer == 17)
        .context("new frontier")?;
    send_update(&mut writer, &store::delta(&doc, &vv)?, "first").await?;

    let Message::Binary(ack) = receive(&mut writer).await? else {
        anyhow::bail!("expected update acknowledgment");
    };
    assert_eq!(ack.first(), Some(&1));
    assert!(matches!(
        FromRemote::deserialize(&ack[1..])?,
        FromRemote::RemoteUpdateAck { id: "first" }
    ));
    let Message::Binary(frame) = receive(&mut reader).await? else {
        anyhow::bail!("expected relayed update");
    };
    assert_eq!(frame.first(), Some(&1));
    let FromRemote::RemoteUpdate { update } = FromRemote::deserialize(&frame[1..])? else {
        anyhow::bail!("expected durable update on other socket");
    };
    reader_doc.import(&update)?;
    assert_eq!(reader_doc.get_text("qualification").to_string(), "first");

    // The token is read-only even while the account still has Edit.
    reader_doc.set_peer_id(18)?;
    let vv = reader_doc.oplog_vv();
    reader_doc.get_text("qualification").push_str(" denied")?;
    reader_doc.commit();
    send_update(&mut reader, &store::delta(&reader_doc, &vv)?, "denied").await?;
    assert!(matches!(receive(&mut reader).await?, Message::Close(_)));
    let raw: serde_json::Value = serde_json::from_str(&client.get_raw(SOURCE).await?)?;
    assert_eq!(raw["qualification"], "first");
    assert!(
        client
            .get_metadata(SOURCE)
            .await?
            .peers
            .iter()
            .any(|peer| peer.peer_id == "17" && peer.user_id == OWNER)
    );

    let (mut reader, _) = connect_async(private.socket_url(SOURCE, view.as_str())).await?;
    let reloaded = initial_sync(&mut reader).await?;
    assert_eq!(reloaded.get_text("qualification").to_string(), "first");
    sqlx::query!("DELETE FROM entity_access WHERE entity_id = $1 AND entity_type = 'document' AND source_id = $2 AND source_type = 'user'", Uuid::parse_str(SOURCE)?, READER)
        .execute(&pool)
        .await?;
    store::management::wakeup(&pool, SOURCE).await?;
    assert!(matches!(receive(&mut reader).await?, Message::Close(_)));

    let vv = doc.oplog_vv();
    text.push_str(" second")?;
    doc.commit();
    send_update(&mut writer, &store::delta(&doc, &vv)?, "second").await?;
    // The writer can first receive its own previous update from the wakeup.
    loop {
        let Message::Binary(frame) = receive(&mut writer).await? else {
            anyhow::bail!("expected second update acknowledgment");
        };
        assert_eq!(frame.first(), Some(&1));
        if matches!(
            FromRemote::deserialize(&frame[1..])?,
            FromRemote::RemoteUpdateAck { id: "second" }
        ) {
            break;
        }
    }
    assert!(
        client
            .copy_document(
                SOURCE,
                OLD_COPY,
                Some(SyncServiceVersionID {
                    peer: "17".to_owned(),
                    counter: i32::MAX,
                }),
            )
            .await
            .is_err()
    );
    assert!(!client.exists(OLD_COPY).await?);
    client
        .copy_document(
            SOURCE,
            OLD_COPY,
            Some(SyncServiceVersionID {
                peer: "17".to_owned(),
                counter: version.counter,
            }),
        )
        .await?;
    let old: serde_json::Value = serde_json::from_str(&client.get_raw(OLD_COPY).await?)?;
    let latest: serde_json::Value = serde_json::from_str(&client.get_raw(SOURCE).await?)?;
    assert_eq!(old["qualification"], "first");
    assert_eq!(latest["qualification"], "first second");
    assert!(
        client
            .get_metadata(OLD_COPY)
            .await?
            .peers
            .iter()
            .any(|peer| peer.peer_id == "17" && peer.user_id == OWNER)
    );

    sqlx::query!(r#"DELETE FROM "Document" WHERE id = $1"#, SOURCE)
        .execute(&pool)
        .await?;
    client.delete(SOURCE).await?;
    // The writer may still have its own most recent update queued.
    while !matches!(receive(&mut writer).await?, Message::Close(_)) {}
    Ok(())
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS", fixtures("rooms"))]
async fn worker_reads_and_writes_document_rooms_with_a_document_token(
    pool: PgPool,
) -> anyhow::Result<()> {
    let app = workspace(pool.clone()).await?;
    let private = Server::start(router(app, KEY)).await?;
    let client = private.client()?;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;
    // DSS mints an agent's edit token for the human it acts for, with the
    // agent as the signed actor and, from an agent session, its correlation.
    let agent = encode_permission_token(
        Some(OWNER.to_owned()),
        SOURCE.into(),
        AccessLevel::Edit,
        SIGNING_KEY,
        Some("bot|018f0000-0000-7000-8000-000000000031".to_owned()),
    )?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
    let correlated = macro_sync_service_jwt::encode(
        &serde_json::json!({
            "document_id": SOURCE, "user_id": OWNER, "access_level": "edit",
            "iss": macro_sync_service_jwt::ISSUER, "exp": now + 60,
            "actor": "bot|018f0000-0000-7000-8000-000000000031",
            "agent_correlation_id": "018f0000-0000-7000-8000-000000000032",
        }),
        SIGNING_KEY,
    )?;
    let view = encode_permission_token(
        Some(READER.to_owned()),
        SOURCE.into(),
        AccessLevel::View,
        SIGNING_KEY,
        None,
    )?;
    let comment = encode_permission_token(
        Some(READER.to_owned()),
        SOURCE.into(),
        AccessLevel::Comment,
        SIGNING_KEY,
        None,
    )?;
    let ungranted = encode_permission_token(
        Some(READER.to_owned()),
        COPY.into(),
        AccessLevel::Edit,
        SIGNING_KEY,
        None,
    )?;
    let service =
        encode_permission_token(None, SOURCE.into(), AccessLevel::Edit, SIGNING_KEY, None)?;
    let expired = macro_sync_service_jwt::encode(
        &serde_json::json!({
            "document_id": SOURCE, "user_id": OWNER, "access_level": "edit",
            "iss": macro_sync_service_jwt::ISSUER, "exp": now - 1,
        }),
        SIGNING_KEY,
    )?;

    let exists = |id: &str| http.head(format!("http://{}/document/{id}/exists", private.address));
    assert_eq!(
        exists(SOURCE)
            .bearer_auth(agent.as_str())
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );
    client.initialize_from_snapshot(SOURCE, store::SEED).await?;
    client.initialize_from_snapshot(COPY, store::SEED).await?;
    assert!(client.exists(SOURCE).await?);
    for (request, status) in [
        (exists(SOURCE).bearer_auth(agent.as_str()), StatusCode::OK),
        (
            exists(SOURCE).bearer_auth(correlated.as_str()),
            StatusCode::OK,
        ),
        (exists(SOURCE).bearer_auth(view.as_str()), StatusCode::OK),
        (exists(SOURCE), StatusCode::UNAUTHORIZED),
        (
            exists(SOURCE).bearer_auth("not-a-grant"),
            StatusCode::UNAUTHORIZED,
        ),
        (
            exists(SOURCE).bearer_auth(expired.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
        (
            exists(SOURCE).bearer_auth(service.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
        (
            exists(COPY).bearer_auth(agent.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
        (
            exists(COPY).bearer_auth(ungranted.as_str()),
            StatusCode::FORBIDDEN,
        ),
        (
            exists(SOURCE)
                .header(KEY_HEADER, "wrong-key")
                .bearer_auth(agent.as_str()),
            StatusCode::UNAUTHORIZED,
        ),
    ] {
        assert_eq!(request.send().await?.status(), status);
    }

    let state_url = format!(
        "http://{}/document/{SOURCE}/state?shallow=true",
        private.address
    );
    let state: serde_json::Value = http
        .get(&state_url)
        .bearer_auth(correlated.as_str())
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    let base = state["revision"]
        .as_str()
        .context("missing revision")?
        .to_owned();
    let doc = LoroDoc::new();
    doc.import(&STANDARD.decode(state["snapshot"].as_str().context("missing snapshot")?)?)?;
    assert_eq!(
        VersionVector::decode(&STANDARD.decode(&base)?)?,
        doc.oplog_vv()
    );
    assert_eq!(
        doc.get_deep_value().to_json(),
        LoroDoc::from_snapshot(store::SEED)?
            .get_deep_value()
            .to_json()
    );
    // With the key, these routes still serve only DSS's form drafts.
    assert_eq!(
        http.get(&state_url)
            .header(KEY_HEADER, KEY)
            .bearer_auth(agent.as_str())
            .send()
            .await?
            .status(),
        StatusCode::NOT_FOUND
    );

    let stale = doc.fork();
    doc.set_peer_id(41)?;
    let vv = doc.oplog_vv();
    doc.get_text("qualification").push_str("agent")?;
    doc.commit();
    let edit = serde_json::json!({
        "expectedRevision": base,
        "update": STANDARD.encode(store::delta(&doc, &vv)?),
    });
    let update_url = format!("http://{}/document/{SOURCE}/update", private.address);
    for (token, status) in [
        (view.as_str(), StatusCode::FORBIDDEN),
        (comment.as_str(), StatusCode::FORBIDDEN),
        (service.as_str(), StatusCode::UNAUTHORIZED),
    ] {
        let response = http
            .post(&update_url)
            .bearer_auth(token)
            .json(&edit)
            .send()
            .await?;
        assert_eq!(response.status(), status);
    }
    let mut revisions = Vec::new();
    for applied in [true, false] {
        let response: serde_json::Value = http
            .post(&update_url)
            .bearer_auth(agent.as_str())
            .json(&edit)
            .send()
            .await?
            .error_for_status()?
            .json()
            .await?;
        assert_eq!(response["applied"].as_bool(), Some(applied));
        let revision = response["revision"].as_str().context("missing revision")?;
        revisions.push(VersionVector::decode(&STANDARD.decode(revision)?)?);
    }
    assert_eq!(revisions, [doc.oplog_vv(), doc.oplog_vv()]);

    stale.set_peer_id(42)?;
    let vv = stale.oplog_vv();
    stale.get_text("qualification").push_str("stale")?;
    stale.commit();
    let response = http
        .post(&update_url)
        .bearer_auth(agent.as_str())
        .json(&serde_json::json!({
            "expectedRevision": base,
            "update": STANDARD.encode(store::delta(&stale, &vv)?),
        }))
        .send()
        .await?;
    assert_eq!(response.status(), StatusCode::CONFLICT);
    let raw: serde_json::Value = serde_json::from_str(&client.get_raw(SOURCE).await?)?;
    assert_eq!(raw["qualification"], "agent");
    // The native store attributes the agent's peer to the human it acts for.
    assert!(
        client
            .get_metadata(SOURCE)
            .await?
            .peers
            .iter()
            .any(|peer| peer.peer_id == "41" && peer.user_id == OWNER)
    );

    let (mut socket, _) = connect_async(private.socket_url(SOURCE, agent.as_str())).await?;
    let live = initial_sync(&mut socket).await?;
    assert_eq!(live.get_text("qualification").to_string(), "agent");
    Ok(())
}
