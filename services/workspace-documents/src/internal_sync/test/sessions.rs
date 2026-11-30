use std::{
    collections::HashSet,
    sync::{
        RwLock,
        atomic::{AtomicBool, Ordering},
    },
};

use axum::http::HeaderMap;

use super::*;

#[derive(Default)]
struct Live {
    tokens: RwLock<HashSet<String>>,
    unavailable: AtomicBool,
}

pub(super) struct Verifier {
    server: Server,
    live: Arc<Live>,
}

fn jwt(cookie: &str) -> anyhow::Result<&str> {
    cookie
        .split_once('=')
        .map(|(_, jwt)| jwt)
        .context("expected access cookie")
}

impl Verifier {
    pub(super) async fn start(cookies: &[&str]) -> anyhow::Result<Self> {
        let tokens = cookies
            .iter()
            .map(|cookie| jwt(cookie).map(str::to_owned))
            .collect::<anyhow::Result<_>>()?;
        let live = Arc::new(Live {
            tokens: RwLock::new(tokens),
            ..Live::default()
        });
        let server = Server::start(
            Router::new()
                .route("/_workspace/session/check", get(write_check))
                .route("/_workspace/session/check-read", get(read_check))
                .with_state(live.clone()),
        )
        .await?;
        Ok(Self { server, live })
    }

    pub(super) fn client(&self) -> anyhow::Result<WorkspaceSessionVerifier> {
        WorkspaceSessionVerifier::new(&format!(
            "http://{}/_workspace/session/check",
            self.server.address,
        ))
    }

    fn revoke(&self, cookie: &str) -> anyhow::Result<()> {
        assert!(
            self.live
                .tokens
                .write()
                .expect("fixture lock")
                .remove(jwt(cookie)?)
        );
        Ok(())
    }
}

async fn write_check(State(live): State<Arc<Live>>, headers: HeaderMap) -> StatusCode {
    assert_eq!(headers[header::ORIGIN], ORIGIN);
    live.check(&headers)
}

async fn read_check(State(live): State<Arc<Live>>, headers: HeaderMap) -> StatusCode {
    assert!(!headers.contains_key(header::ORIGIN));
    assert_eq!(headers["sec-fetch-site"], "same-origin");
    assert_eq!(headers["sec-fetch-mode"], "cors");
    assert_eq!(headers["sec-fetch-dest"], "empty");
    live.check(&headers)
}

impl Live {
    fn check(&self, headers: &HeaderMap) -> StatusCode {
        assert!(!headers.contains_key(header::COOKIE));
        assert!(!headers.contains_key(header::AUTHORIZATION));
        let mut tokens = headers.get_all("x-workspace-session-token").iter();
        let Some(token) = tokens.next().and_then(|value| value.to_str().ok()) else {
            return StatusCode::UNAUTHORIZED;
        };
        assert!(tokens.next().is_none());
        if self.unavailable.load(Ordering::Relaxed) {
            StatusCode::SERVICE_UNAVAILABLE
        } else if self.tokens.read().expect("fixture lock").contains(token) {
            StatusCode::NO_CONTENT
        } else {
            StatusCode::UNAUTHORIZED
        }
    }
}

pub(super) fn browser_read(
    request: reqwest::RequestBuilder,
    cookie: &str,
) -> reqwest::RequestBuilder {
    request
        .header(header::COOKIE, cookie)
        .header("sec-fetch-site", "same-origin")
        .header("sec-fetch-mode", "cors")
        .header("sec-fetch-dest", "empty")
}

fn token_request(
    http: &reqwest::Client,
    server: &Server,
    path: &str,
    cookie: &str,
) -> reqwest::RequestBuilder {
    http.post(format!("http://{}{path}", server.address))
        .header(header::ORIGIN, ORIGIN)
        .header(header::COOKIE, cookie)
}

pub(super) async fn mint_token(
    http: &reqwest::Client,
    server: &Server,
    path: &str,
    cookie: &str,
) -> anyhow::Result<String> {
    #[derive(Deserialize)]
    struct Token {
        token: String,
    }

    let token: Token = token_request(http, server, path, cookie)
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(token.token)
}

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(path = "../fixtures", scripts("rooms", "forms"))
)]
async fn logout_revokes_only_one_login_on_document_and_form_sockets(
    pool: PgPool,
) -> anyhow::Result<()> {
    const FORM: &str = "018f0000-0000-7000-8000-000000000024";
    const OWNER_SUBJECT: &str = "018f0000-0000-7000-8000-000000000011";
    let first = browser_cookie_for_session(OWNER, OWNER_SUBJECT, "first-login")?;
    let second = browser_cookie_for_session(OWNER, OWNER_SUBJECT, "second-login")?;
    let verifier = Verifier::start(&[&first, &second]).await?;
    let a = workspace_with_verifier(pool.clone(), true, verifier.client()?).await?;
    let b = workspace_with_verifier(pool.clone(), true, verifier.client()?).await?;
    let internal = Server::start(router(a.clone(), KEY)).await?;
    let public_a = Server::start(crate::api::router(a)).await?;
    let public_b = Server::start(crate::api::router(b)).await?;
    let client = internal.client()?;
    client.initialize_from_snapshot(SOURCE, store::SEED).await?;
    let form = ::forms::domain::models::FormLayout {
        sections: Vec::new(),
    };
    let seed = ::forms::domain::collaboration::seed_layout(&form)?;
    client.initialize_from_snapshot(FORM, &seed).await?;
    sqlx::query!(
        "UPDATE collab_surfaces SET state = 'ready' WHERE id = $1",
        FORM.parse::<Uuid>()?,
    )
    .execute(&pool)
    .await?;
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(5))
        .build()?;

    let mut sockets = Vec::new();
    for (id, path) in [
        (SOURCE, format!("/dss/documents/permissions_token/{SOURCE}")),
        (FORM, format!("/dss/collab_surfaces/{FORM}/token")),
    ] {
        let token_a = mint_token(&http, &public_a, &path, &first).await?;
        let token_b = mint_token(&http, &public_b, &path, &second).await?;
        assert_ne!(token_a, token_b);
        let Err(WsError::Http(response)) =
            connect_async(public_a.browser_socket(id, &token_a, &second)?).await
        else {
            anyhow::bail!("room grant crossed login sessions for the same user");
        };
        assert_eq!(response.status(), StatusCode::FORBIDDEN);
        let Err(WsError::Http(response)) = connect_async(internal.socket_url(id, &token_b)).await
        else {
            anyhow::bail!("private proxy accepted a browser room grant");
        };
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        let (mut revoked, _) =
            connect_async(public_a.browser_socket(id, &token_a, &first)?).await?;
        let (mut survivor, _) =
            connect_async(public_b.browser_socket(id, &token_b, &second)?).await?;
        initial_sync(&mut revoked).await?;
        let doc = initial_sync(&mut survivor).await?;
        sockets.push((id, path, token_a, token_b, revoked, survivor, doc));
    }
    verifier.revoke(&first)?;

    for (id, path, token, _, revoked, survivor, doc) in &mut sockets {
        assert_eq!(
            token_request(&http, &public_a, path, &first)
                .send()
                .await?
                .status(),
            StatusCode::UNAUTHORIZED,
        );
        let Err(WsError::Http(response)) =
            connect_async(public_a.browser_socket(id, token, &first)?).await
        else {
            anyhow::bail!("revoked login reopened a room");
        };
        assert_eq!(response.status(), StatusCode::UNAUTHORIZED);
        await_close(revoked, 4403).await?;

        mint_token(&http, &public_b, path, &second).await?;
        let since = doc.oplog_vv();
        doc.get_map("qualification")
            .insert("second_login", "still editing")?;
        doc.commit();
        send_update(survivor, &store::delta(doc, &since)?, "survivor").await?;
        let Message::Binary(frame) = receive(survivor).await? else {
            anyhow::bail!("still live session did not receive an acknowledgment");
        };
        assert!(matches!(
            FromRemote::deserialize(&frame[1..])?,
            FromRemote::RemoteUpdateAck { id: "survivor" },
        ));
    }
    let history = format!(
        "http://{}/sync/document/{SOURCE}/snapshot",
        public_a.address
    );
    assert_eq!(
        browser_read(http.get(&history), &first)
            .send()
            .await?
            .status(),
        StatusCode::UNAUTHORIZED,
    );
    browser_read(http.get(&history), &second)
        .send()
        .await?
        .error_for_status()?;

    verifier.live.unavailable.store(true, Ordering::Relaxed);
    for (id, path, _, token, _, survivor, _) in &mut sockets {
        assert_eq!(
            token_request(&http, &public_b, path, &second)
                .send()
                .await?
                .status(),
            StatusCode::SERVICE_UNAVAILABLE,
        );
        let Err(WsError::Http(response)) =
            connect_async(public_b.browser_socket(id, token, &second)?).await
        else {
            anyhow::bail!("socket opened during verifier outage");
        };
        assert_eq!(response.status(), StatusCode::SERVICE_UNAVAILABLE);
        await_close(survivor, 1013).await?;
    }
    assert!(client.exists(SOURCE).await?);
    assert!(client.exists(FORM).await?);
    Ok(())
}

async fn await_close(socket: &mut Ws, code: u16) -> anyhow::Result<()> {
    timeout(Duration::from_secs(15), async {
        while let Some(message) = socket.next().await {
            if let Message::Close(Some(frame)) = message? {
                assert_eq!(u16::from(frame.code), code);
                return Ok(());
            }
        }
        anyhow::bail!("expected a session close frame")
    })
    .await?
}
