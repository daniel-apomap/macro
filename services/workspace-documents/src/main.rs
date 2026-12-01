//! Private workspace composition root. No cloud clients or hosted URL defaults.
mod api;
mod conversations;
mod delivery;
mod discussions;
mod files;
mod filing;
mod folders;
mod history;
mod home_saved_views;
mod inference;
mod internal_sync;
mod media;
mod notifications;
mod search;
mod service;
mod socket;
mod store;
mod tasks;
mod workspace_session;

use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, ensure};
use axum::{Router, http::HeaderValue};
use sqlx::postgres::{PgConnectOptions, PgPoolOptions};
use tokio::net::TcpListener;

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
    let lexical_key = macro_env_var::read_env("LEXICAL_SERVICE_AUTH_KEY")?;
    let sync_key = macro_env_var::optional_read_env_var("SYNC_SERVICE_AUTH_KEY")?
        .map(|sync_key| -> anyhow::Result<HeaderValue> {
            ensure!(
                sync_key.len() >= 32
                    && sync_key != key
                    && sync_key != document_key
                    && sync_key != lexical_key,
                "use a distinct SYNC_SERVICE_AUTH_KEY of at least 32 bytes"
            );
            let mut value = HeaderValue::try_from(sync_key)
                .context("invalid SYNC_SERVICE_AUTH_KEY header value")?;
            value.set_sensitive(true);
            Ok(value)
        })
        .transpose()?;
    if sync_key.is_some() {
        let mut connection = pool.acquire().await?;
        store::identity::require_guard(&mut connection).await?;
    }
    let lexical =
        service::Lexical::new(macro_env_var::read_env("LEXICAL_SERVICE_URL")?, lexical_key)?;
    let session_verifier = workspace_session::WorkspaceSessionVerifier::new(
        &macro_env_var::read_env("WORKSPACE_DOCUMENTS_SESSION_CHECK_URL")?,
    )?;
    let form_rooms_enabled = macro_env_var::optional_read_env_var("WORKSPACE_FORM_ROOMS_ENABLED")?
        .map(|value| value.parse::<bool>())
        .transpose()
        .context("invalid WORKSPACE_FORM_ROOMS_ENABLED")?
        .unwrap_or_default();
    ensure!(
        !form_rooms_enabled || sync_key.is_some(),
        "form rooms require the private sync listener"
    );
    let description_rooms_enabled =
        macro_env_var::optional_read_env_var("WORKSPACE_INITIATIVE_DESCRIPTION_ROOMS_ENABLED")?
            .map(|value| value.parse::<bool>())
            .transpose()
            .context("invalid WORKSPACE_INITIATIVE_DESCRIPTION_ROOMS_ENABLED")?
            .unwrap_or_default();
    ensure!(
        !description_rooms_enabled || sync_key.is_some(),
        "project description rooms require the private sync listener"
    );
    let native_folder_copy_enabled =
        macro_env_var::optional_read_env_var("WORKSPACE_NATIVE_FOLDER_COPY_ENABLED")?
            .map(|value| value.parse::<bool>())
            .transpose()
            .context("invalid WORKSPACE_NATIVE_FOLDER_COPY_ENABLED")?
            .unwrap_or_default();
    ensure!(
        !native_folder_copy_enabled || sync_key.is_some(),
        "native folder copy requires the private sync listener"
    );
    let mut workspace = service::Workspace::new(
        pool,
        origin,
        macro_env_var::read_env("WORKSPACE_JWT_AUDIENCE")?,
        key,
        document_key,
        lexical,
        session_verifier,
    )
    .await?;
    workspace.form_rooms_enabled = form_rooms_enabled;
    workspace.description_rooms_enabled = description_rooms_enabled;
    workspace.native_folder_copy_enabled = native_folder_copy_enabled;
    let state = Arc::new(workspace);
    let indexer = tokio::spawn(search::run_indexer(state.clone()));
    let copy_expiry = native_folder_copy_enabled
        .then(|| tokio::spawn(store::folder_copy::run_expiry(state.pool.clone())));
    let port = macro_env_var::maybe_read_env("PORT").unwrap_or_else(|| "8080".into());
    let listener = TcpListener::bind(("0.0.0.0", port.parse::<u16>()?)).await?;
    let sync = if let Some(key) = sync_key {
        let listener = TcpListener::bind(("0.0.0.0", internal_sync::PORT))
            .await
            .context("bind internal document sync")?;
        Some((listener, internal_sync::router(state.clone(), key)))
    } else {
        None
    };
    tokio::try_join!(serve(listener, api::router(state)), async {
        if let Some((listener, router)) = sync {
            serve(listener, router)
                .await
                .context("serve internal sync")?;
        }
        Ok(())
    })?;
    indexer.abort();
    if let Some(copy_expiry) = copy_expiry {
        copy_expiry.abort();
    }
    Ok(())
}

async fn serve(listener: TcpListener, router: Router) -> anyhow::Result<()> {
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            if let Ok(mut signal) =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
            {
                signal.recv().await;
            }
        })
        .await
        .context("serve workspace documents")
}
