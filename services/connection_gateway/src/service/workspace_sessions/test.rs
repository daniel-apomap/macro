use super::*;
use axum::{
    Router,
    extract::State,
    http::{HeaderMap, Request},
    routing::get,
};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

const ORIGIN: &str = "https://workspace.example.test";

async fn check_session(State(revoked): State<Arc<AtomicBool>>, headers: HeaderMap) -> StatusCode {
    if headers
        .get(header::ORIGIN)
        .is_none_or(|origin| origin != ORIGIN)
    {
        return StatusCode::UNAUTHORIZED;
    }
    match headers
        .get(TOKEN_HEADER)
        .and_then(|token| token.to_str().ok())
    {
        Some("first.session.token") if !revoked.load(Ordering::SeqCst) => StatusCode::NO_CONTENT,
        Some("second.session.token") => StatusCode::NO_CONTENT,
        Some("unavailable.session.token") => StatusCode::SERVICE_UNAVAILABLE,
        _ => StatusCode::UNAUTHORIZED,
    }
}

#[tokio::test]
async fn rechecks_the_original_cookie_and_never_accepts_a_different_credential() {
    let revoked = Arc::new(AtomicBool::new(false));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let check_url = format!("http://{}{}", listener.local_addr().unwrap(), CHECK_PATH);
    let app = Router::new()
        .route(CHECK_PATH, get(check_session))
        .with_state(revoked.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let verifier = WorkspaceSessions::new(&check_url).unwrap();
    let cookie = macro_auth::credential::access_token_cookie_name();

    let mut first_request = Request::get("/connection-gateway")
        .header(header::COOKIE, format!("{cookie}=first.session.token"))
        .header(header::ORIGIN, ORIGIN)
        .body(())
        .unwrap()
        .into_parts()
        .0;
    let mut second_request = Request::get("/connection-gateway")
        .header(header::COOKIE, format!("{cookie}=second.session.token"))
        .header(header::ORIGIN, ORIGIN)
        .body(())
        .unwrap()
        .into_parts()
        .0;
    let first = verifier.bind(&mut first_request).await.unwrap();
    let second = verifier.bind(&mut second_request).await.unwrap();

    revoked.store(true, Ordering::SeqCst);
    assert_eq!(first.check().await, Err(StatusCode::UNAUTHORIZED));
    assert_eq!(second.check().await, Ok(()));
    assert!(matches!(
        verifier.bind(&mut first_request).await,
        Err(StatusCode::UNAUTHORIZED)
    ));

    let mut different_credential =
        Request::get("/connection-gateway?macro-api-token=first.session.token")
            .header(header::COOKIE, format!("{cookie}=second.session.token"))
            .header(header::ORIGIN, ORIGIN)
            .body(())
            .unwrap()
            .into_parts()
            .0;
    assert!(matches!(
        verifier.bind(&mut different_credential).await,
        Err(StatusCode::UNAUTHORIZED)
    ));

    let mut outage = Request::get("/connection-gateway")
        .header(
            header::COOKIE,
            format!("{cookie}=unavailable.session.token"),
        )
        .header(header::ORIGIN, ORIGIN)
        .body(())
        .unwrap()
        .into_parts()
        .0;
    assert!(matches!(
        verifier.bind(&mut outage).await,
        Err(StatusCode::SERVICE_UNAVAILABLE)
    ));

    server.abort();
}
