//! Operator-only provisioning for an empty self-hosted workspace. This uses
//! MacroDB's normal transactional account writer, without an identity-provider
//! webhook, billing API, or application server.
use anyhow::{Context, Result};
use clap::Parser;
use macro_env_var::env_var;
use macro_user_id::user_id::MacroUserIdStr;
use sqlx::postgres::PgPoolOptions;

env_var! { struct DatabaseUrl; }

#[derive(Parser)]
struct Member {
    /// Primary mailbox already verified by the workspace administrator.
    #[arg(long)]
    verified_email: String,
}

#[tokio::main]
async fn main() -> Result<()> {
    let email = Member::parse().verified_email.trim().to_lowercase();
    MacroUserIdStr::try_from_email(&email).context("invalid primary email")?;
    let pool = PgPoolOptions::new()
        .max_connections(1)
        .connect(DatabaseUrl::new()?.as_ref())
        .await?;
    let subject = macro_uuid::generate_uuid_v7().to_string();
    // The legacy root account requires a unique non-null billing identifier.
    // Never use this local identifier as the optional profile Stripe customer.
    macro_db_client::user::create_user::create_user(
        &pool,
        &subject,
        &email,
        &email,
        true,
        &format!("selfhost-{subject}"),
        None,
        None,
        ["self_serve".to_owned()].into(),
        false,
    )
    .await
    .context(
        "could not create member; existing profiles must be enrolled by their existing UUID",
    )?;
    println!("{subject}");
    Ok(())
}
