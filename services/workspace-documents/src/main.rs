//! Private workspace composition root. No cloud clients or hosted URL defaults.
mod api;
mod conversations;
mod discussions;
mod files;
mod filing;
mod folders;
mod history;
mod home_saved_views;
mod inference;
mod media;
mod meetings;
mod notifications;
mod search;
mod service;
mod socket;
mod store;
mod tasks;

use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, ensure};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt().with_target(false).init();
    let db: PgConnectOptions = macro_env_var::read_env("DATABASE_URL")?.parse()?;
    let pool = PgPoolOptions::new()
        .max_connections(24)
        .acquire_timeout(Duration::from_secs(3))
        .connect_with(db.options([
            ("statement_timeout", "5000"),
            ("idle_in_transaction_session_timeout", "10000"),
        ]))
        .await?;
    let origin = macro_env_var::read_env("BETTER_AUTH_URL")?;
    let key = macro_env_var::read_env("WORKSPACE_JWT_SECRET")?;
    let document_key = macro_env_var::read_env("DOCUMENT_PERMISSION_JWT")?;
    ensure!(
        key.len() >= 32 && document_key.len() >= 32 && key != document_key,
        "use distinct signing keys of at least 32 bytes"
    );
    let state = Arc::new(
        service::Workspace::new(
            pool,
            origin,
            macro_env_var::read_env("WORKSPACE_JWT_AUDIENCE")?,
            key,
            document_key,
        )
        .await?,
    );
    let indexer = tokio::spawn(search::run_indexer(state.clone()));
    if let Some(calls) = &state.calls {
        use call::inbound::stale_call_sweeper::{SWEEP_INTERVAL, run_stale_call_sweeper};
        tokio::spawn(run_stale_call_sweeper(calls.clone(), SWEEP_INTERVAL));
    }
    let port = macro_env_var::maybe_read_env("PORT").unwrap_or_else(|| "8080".into());
    let listener = tokio::net::TcpListener::bind(("0.0.0.0", port.parse::<u16>()?)).await?;
    axum::serve(listener, api::router(state))
        .with_graceful_shutdown(async {
            if let Ok(mut signal) =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            {
                signal.recv().await;
            }
        })
        .await
        .context("serve documents")?;
    indexer.abort();
    Ok(())
}
