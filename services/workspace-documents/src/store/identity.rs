//! Startup check for the invariant that a room ID can own only one history.
use anyhow::{Context, ensure};
use sqlx::PgConnection;

#[cfg(test)]
mod test;

pub(crate) async fn require_guard(db: &mut PgConnection) -> anyhow::Result<()> {
    let installed = sqlx::query_file_scalar!("src/store/identity_guard.sql")
        .fetch_one(db)
        .await
        .context("check workspace room identity-retirement trigger")?;
    ensure!(
        installed,
        "internal sync requires the enabled workspace room identity-retirement trigger; apply guard_workspace_room_identity as the workspace room owner and use a non-owner runtime role"
    );
    Ok(())
}
