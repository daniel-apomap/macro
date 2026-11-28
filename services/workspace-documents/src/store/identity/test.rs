use macro_db_migrator::MACRO_DB_MIGRATIONS;
use sqlx::PgPool;

use super::require_guard;

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn requires_the_enabled_room_trigger_and_a_non_owner_runtime(
    pool: PgPool,
) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    assert!(require_guard(&mut tx).await.is_err());
    sqlx::raw_sql("SET LOCAL ROLE pg_read_all_data")
        .execute(&mut *tx)
        .await?;
    require_guard(&mut tx).await?;
    tx.rollback().await?;

    for changed in [
        "ALTER TABLE workspace_sync.rooms DISABLE TRIGGER workspace_room_identity_guard",
        "ALTER TABLE workspace_sync.rooms ENABLE REPLICA TRIGGER workspace_room_identity_guard",
        "DROP TRIGGER workspace_room_identity_guard ON workspace_sync.rooms",
        "DROP TRIGGER workspace_room_identity_guard ON workspace_sync.rooms;
         CREATE TABLE workspace_sync.other_room (document_id text);
         CREATE TRIGGER workspace_room_identity_guard AFTER INSERT OR DELETE
         ON workspace_sync.other_room FOR EACH ROW EXECUTE FUNCTION workspace_sync.guard_room_identity()",
        "ALTER FUNCTION workspace_sync.guard_room_identity() OWNER TO pg_write_all_data",
        "DROP TABLE workspace_sync.retired_rooms",
        "SET LOCAL session_replication_role = replica",
    ] {
        let mut tx = pool.begin().await?;
        sqlx::raw_sql(changed).execute(&mut *tx).await?;
        sqlx::raw_sql("SET LOCAL ROLE pg_read_all_data")
            .execute(&mut *tx)
            .await?;
        let error = require_guard(&mut tx).await.expect_err(changed);
        assert!(
            error.to_string().contains("internal sync requires"),
            "{changed}: {error}"
        );
        tx.rollback().await?;
    }
    Ok(())
}
