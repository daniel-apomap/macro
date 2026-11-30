use entity_access::domain::models::{AccessLevel, EntityPermission};
use entity_registry::{BotFacts, EntityRegistryResult, OwnerGrantPolicy};
use entity_registry_db_utils::OwnedEntityRegistrar;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use macro_event_broker::NoopMacroEventBroker;
use model_owner::Owner;
use sqlx::PgPool;

use super::*;
use crate::outbound::PgProjectRepo;

const ROOT: Uuid = uuid::uuid!("10000000-0000-0000-0000-000000000001");
const CHILD: Uuid = uuid::uuid!("10000000-0000-0000-0000-000000000002");
const GRANDCHILD: Uuid = uuid::uuid!("10000000-0000-0000-0000-000000000003");
const OUTER: Uuid = uuid::uuid!("10000000-0000-0000-0000-000000000004");

struct NoBots;

impl BotFacts for NoBots {
    async fn sponsor(&self, _: bot_id::BotId) -> EntityRegistryResult<Option<Owner>> {
        Ok(None)
    }
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn copies_an_owned_tree_at_top_level_without_source_grants(
    pool: PgPool,
) -> anyhow::Result<()> {
    let owner = MacroUserIdStr::try_from_email("owner@example.test")?;
    let other = MacroUserIdStr::try_from_email("other@example.test")?;
    sqlx::query!(
        r#"WITH users AS (
                INSERT INTO macro_user (id, username, email, stripe_customer_id) VALUES
                   ($3, 'owner', 'owner@example.test', 'fixture-owner'),
                   ($4, 'other', 'other@example.test', 'fixture-other')
                RETURNING id, email
           )
           INSERT INTO "User" (id, email, macro_user_id)
           SELECT CASE WHEN id = $3 THEN $1::text ELSE $2::text END, email, id FROM users"#,
        owner.as_ref(),
        other.as_ref(),
        Uuid::now_v7(),
        Uuid::now_v7(),
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"INSERT INTO "Project" (id, name, "userId", "parentId") VALUES
               ($1, 'Outer', $5, NULL), ($2, 'Root', $5, $1),
               ($3, 'Child', $5, $2), ($4, 'Grandchild', $5, $3)"#,
        OUTER.to_string(),
        ROOT.to_string(),
        CHILD.to_string(),
        GRANDCHILD.to_string(),
        owner.as_ref(),
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"INSERT INTO entity_access (entity_id, entity_type, access_level, source_type, source_id)
           VALUES ($1, 'project', 'edit', 'user', $2)"#,
        CHILD,
        other.as_ref(),
    )
    .execute(&pool)
    .await?;
    let service = FolderOnlyCopyService::new(
        PgProjectRepo::new(
            pool.clone(),
            OwnedEntityRegistrar::new(OwnerGrantPolicy::new(NoBots)),
        ),
        NoopMacroEventBroker,
    );
    let receipt = || {
        EntityAccessReceipt::try_new_authenticated_user(
            owner.clone(),
            EntityType::Project.with_entity_string(ROOT.to_string()),
            EntityPermission::AccessLevel {
                access_level: AccessLevel::Owner,
            },
        )
        .unwrap()
    };

    sqlx::query!(
        r#"UPDATE "Project" SET "userId" = $2 WHERE id = $1"#,
        CHILD.to_string(),
        other.as_ref(),
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        service.copy(receipt(), None).await,
        Err(EntityMutationErrorCode::UnsupportedOperation(_))
    ));
    sqlx::query!(
        r#"UPDATE "Project" SET "userId" = $2 WHERE id = $1"#,
        CHILD.to_string(),
        owner.as_ref(),
    )
    .execute(&pool)
    .await?;
    let filed = sqlx::query_scalar!(
        r#"INSERT INTO "Document" (owner, name, "projectId")
           VALUES ($1, 'File', $2) RETURNING id"#,
        owner.as_ref(),
        GRANDCHILD.to_string(),
    )
    .fetch_one(&pool)
    .await?;
    assert!(matches!(
        service.copy(receipt(), None).await,
        Err(EntityMutationErrorCode::UnsupportedOperation(_))
    ));
    assert_eq!(
        sqlx::query_scalar!(r#"SELECT count(*) FROM "Project""#)
            .fetch_one(&pool)
            .await?,
        Some(4)
    );
    sqlx::query!(
        r#"UPDATE "Document" SET "projectId" = NULL WHERE id = $1"#,
        filed,
    )
    .execute(&pool)
    .await?;

    // Force the child insert to fail after the copy root has been inserted.
    sqlx::query!(
        r#"CREATE UNIQUE INDEX fixture_copy_failure ON "Project" (name) WHERE name = 'Child'"#
    )
    .execute(&pool)
    .await?;
    assert!(matches!(
        service.copy(receipt(), None).await,
        Err(EntityMutationErrorCode::Internal(_))
    ));
    assert_eq!(
        sqlx::query_scalar!(r#"SELECT count(*) FROM "Project""#)
            .fetch_one(&pool)
            .await?,
        Some(4)
    );
    sqlx::query!("DROP INDEX fixture_copy_failure")
        .execute(&pool)
        .await?;

    let effects = service
        .copy(receipt(), None)
        .await
        .expect("copy owned tree");
    let [EntityMutationEffect::Updated(copy)] = effects.as_slice() else {
        panic!("expected one new project");
    };
    let names = sqlx::query_scalar!(
        r#"SELECT ARRAY[r.name, c.name, g.name] AS "names!"
           FROM "Project" r
           JOIN "Project" c ON c."parentId" = r.id
           JOIN "Project" g ON g."parentId" = c.id
           WHERE r.id = $1 AND r."parentId" IS NULL"#,
        copy.entity_id,
    )
    .fetch_one(&pool)
    .await?;
    assert_eq!(names, ["Root copy", "Child", "Grandchild"]);
    let copied_sharing = sqlx::query!(
        r#"SELECT sp."linkShare"::text AS link_share, ea.source_id, ea.access_level::text AS "access_level!"
           FROM "ProjectPermission" pp
           JOIN "SharePermission" sp ON sp.id = pp."sharePermissionId"
           JOIN entity_access ea ON ea.entity_id::text = pp."projectId"
           WHERE pp."projectId" NOT IN ($1, $2, $3, $4)"#,
        ROOT.to_string(),
        CHILD.to_string(),
        GRANDCHILD.to_string(),
        OUTER.to_string(),
    )
    .fetch_all(&pool)
    .await?;
    assert_eq!(copied_sharing.len(), 3);
    assert!(copied_sharing.iter().all(|row| row.link_share.is_none()
        && row.source_id == owner.as_ref()
        && row.access_level == "owner"));
    Ok(())
}
