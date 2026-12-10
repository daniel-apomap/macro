use super::*;
use crate::service::{Lexical, User};
use entity_access_core::models::{AccessLevel, EntityPermission, EntityType};
use macro_db_migrator::MACRO_DB_MIGRATIONS;

#[sqlx::test(
    migrator = "MACRO_DB_MIGRATIONS",
    fixtures(
        path = "../../../../crates/documents/documents/fixtures",
        scripts("documents_test_data")
    )
)]
async fn retry_and_cold_replica_cross_checkpoint_without_another_edit(
    pool: PgPool,
) -> anyhow::Result<()> {
    let id = "d0000000-0000-0000-0000-000000000001";
    sqlx::query!(
        r#"UPDATE "Document" SET "fileType" = 'md' WHERE id = $1"#,
        id
    )
    .execute(&pool)
    .await?;
    management::initialize(&pool, id, SEED).await?;
    let owner = User::try_from("macro|user@example.com".to_owned())?;
    let receipt = EntityAccessReceipt::<ViewAccessLevel>::try_new_authenticated_user(
        owner,
        entity_access_core::models::Entity {
            entity_type: EntityType::Document,
            entity_id: id.into(),
        },
        EntityPermission::AccessLevel {
            access_level: AccessLevel::Owner,
        },
    )?;
    let lexical = Lexical::new("http://127.0.0.1:1".into(), "not-used".into())?;
    let mut first = Replica::new();
    refresh(&pool, &receipt, &mut first).await?;
    let peer = first.doc.fork();
    let t = peer.get_text("qualification");
    for _ in 0..=CHECKPOINT_INTERVAL {
        let vv = peer.oplog_vv();
        t.push_str("a")?;
        peer.commit();
        let bytes = delta(&peer, &vv)?;
        for _ in 0..2 {
            let writer = Writer::authorize(receipt.clone(), AccessLevel::Edit, false)?;
            append(
                &pool,
                writer,
                &mut first,
                &[bytes.as_slice()],
                &lexical,
                None,
            )
            .await?;
        }
    }
    let mut cold = Replica::new();
    refresh(&pool, &receipt, &mut cold).await?;
    assert_eq!(
        cold.head.map(|head| head.revision),
        Some(CHECKPOINT_INTERVAL + 1)
    );
    assert_eq!(cold.doc.oplog_vv(), peer.oplog_vv());
    assert_eq!(
        cold.doc.get_text("qualification").to_string(),
        t.to_string()
    );
    // A view-only grant can't write even with an owner receipt. Comment
    // frames from an editor may not change anything outside the editor root.
    assert!(Writer::authorize(receipt.clone(), AccessLevel::View, false).is_err());
    let vv = peer.oplog_vv();
    t.push_str("not a comment")?;
    peer.commit();
    let bad = delta(&peer, &vv)?;
    let writer = Writer::authorize(receipt.clone(), AccessLevel::Edit, true)?;
    assert!(
        append(&pool, writer, &mut first, &[&bad], &lexical, None)
            .await
            .is_err()
    );
    refresh(&pool, &receipt, &mut cold).await?;
    assert_eq!(
        cold.head.map(|head| head.revision),
        Some(CHECKPOINT_INTERVAL + 1)
    );
    Ok(())
}
