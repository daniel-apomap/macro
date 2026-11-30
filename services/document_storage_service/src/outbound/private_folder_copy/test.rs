use documents_hex::domain::private_file::copy::{PrivateCopyDestination, copy_object_key};
use entity_registry::{EntityRegistryResult, OwnerGrantPolicy};
use entity_registry_db_utils::OwnedEntityRegistrar;
use model_owner::Owner;
use projects_hex::domain::duplicate::folders_only::prepare_private_folders;

use super::*;

const ROOT: Uuid = uuid::uuid!("01964a96-5e83-7fff-b641-c200add74def");
const CHILD: Uuid = uuid::uuid!("01964a96-5e83-7fff-b641-c200add74dee");
const FILE: Uuid = uuid::uuid!("01964a96-5e83-7fff-b641-c200add74ded");

#[derive(Clone)]
struct NoBots;

impl BotFacts for NoBots {
    async fn sponsor(&self, _: bot_id::BotId) -> EntityRegistryResult<Option<Owner>> {
        Ok(None)
    }
}

async fn publication(
    repo: &PgPrivateFolderCopy<NoBots>,
    owner: &MacroUserIdStr<'static>,
) -> anyhow::Result<CopyPublication> {
    let snapshot = repo.snapshot(ROOT, owner).await?;
    let folders = prepare_private_folders(owner, ROOT, snapshot.folders.clone(), None)
        .map_err(|_| anyhow::anyhow!("fixture copy plan was refused"))?;
    let file = snapshot.files[0]
        .as_ref()
        .context("expected the persisted source receipt")?;
    assert_eq!(file.original_version, "source-exact");
    let id = Uuid::now_v7();
    let revision = repo.reserve_version(file.kind).await?;
    let copy_id = Uuid::now_v7();
    let written = WrittenVersion {
        key: copy_object_key(&Owner::User(owner.clone()), id, revision, false),
        version_id: "copied-exact".into(),
    };
    repo.record_intent(copy_id, &written.key).await?;
    repo.record_written(copy_id, &written).await?;
    Ok(CopyPublication {
        native: None,
        id: copy_id,
        source_id: ROOT,
        snapshot,
        folders,
        destinations: vec![PrivateCopyDestination {
            id,
            revision,
            original: written,
            preview: None,
        }],
    })
}

#[sqlx::test(migrations = "../../crates/macro_db_client/migrations")]
async fn publication_keeps_the_source_and_rolls_back_every_destination_row(
    pool: PgPool,
) -> anyhow::Result<()> {
    let owner = MacroUserIdStr::try_from_email("owner@example.test")?;
    let other = MacroUserIdStr::try_from_email("viewer@example.test")?;
    sqlx::query!(
        r#"WITH users AS (
               INSERT INTO macro_user (id, username, email, stripe_customer_id)
               VALUES ($3, 'owner', 'owner@example.test', 'fixture-owner'),
                      ($4, 'viewer', 'viewer@example.test', 'fixture-viewer')
               RETURNING id
           )
           INSERT INTO "User" (id, email, macro_user_id)
           SELECT CASE WHEN id = $3 THEN $1::text ELSE $2::text END,
                  CASE WHEN id = $3 THEN 'owner@example.test' ELSE 'viewer@example.test' END, id FROM users"#,
        owner.as_ref(), other.as_ref(), Uuid::now_v7(), Uuid::now_v7(),
    ).execute(&pool).await?;
    sqlx::query!(
        r#"INSERT INTO "Project" (id, name, "userId", "parentId")
           VALUES ($1, 'Source', $3, NULL), ($2, 'Nested', $3, $1)"#,
        ROOT.to_string(),
        CHILD.to_string(),
        owner.as_ref(),
    )
    .execute(&pool)
    .await?;
    sqlx::query!(
        r#"INSERT INTO "Document" (id, owner, name, "fileType", "projectId", uploaded, "contentState", "contentLocation")
           VALUES ($1, $2, 'Fixture PDF', 'pdf', $3, true, 'ready', 'object_storage')"#,
        FILE.to_string(), owner.as_ref(), CHILD.to_string(),
    ).execute(&pool).await?;
    let version = sqlx::query_scalar!(
        r#"INSERT INTO "DocumentInstance" ("documentId", sha) VALUES ($1, 'fixture-sha') RETURNING id"#,
        FILE.to_string(),
    ).fetch_one(&pool).await?;
    sqlx::query!(
        r#"INSERT INTO entity_access (entity_id, entity_type, access_level, source_type, source_id)
           VALUES ($1, 'project', 'view', 'user', $3), ($2, 'document', 'view', 'user', $3)"#,
        CHILD,
        FILE,
        other.as_ref(),
    )
    .execute(&pool)
    .await?;
    let store = PrivateFileStore {
        origin: "https://fixture.invalid".into(),
        bucket: "fixture".into(),
    };
    sqlx::query!(
        r#"INSERT INTO private_drive_file_versions
           (document_id, user_id, file_type, document_version, sha, store_origin, bucket, original_version)
           VALUES ($1, $2, 'pdf', $3, 'fixture-sha', $4, $5, 'source-exact')"#,
        FILE.to_string(), owner.as_ref(), version, store.origin, store.bucket,
    ).execute(&pool).await?;

    let registrar = OwnedEntityRegistrar::new(OwnerGrantPolicy::new(NoBots));
    let repo = PgPrivateFolderCopy::new(
        pool.clone(),
        PgProjectRepo::new(pool.clone(), registrar.clone()),
        PgDocumentRepo::new(pool.clone(), registrar),
        store,
    );
    let changed = publication(&repo, &owner).await?;
    sqlx::query!(
        r#"UPDATE "Document" SET "projectId" = $2 WHERE id = $1"#,
        FILE.to_string(),
        ROOT.to_string(),
    )
    .execute(&pool)
    .await?;
    assert!(repo.publish(&owner, changed).await?.is_none());
    sqlx::query!(
        r#"UPDATE "Document" SET "projectId" = $2 WHERE id = $1"#,
        FILE.to_string(),
        CHILD.to_string(),
    )
    .execute(&pool)
    .await?;

    let interrupted = publication(&repo, &owner).await?;
    let abandoned = interrupted.id;
    sqlx::query!(
        r#"ALTER TABLE "Document" ADD CONSTRAINT fixture_reject_copied_file
           CHECK (name <> 'Fixture PDF') NOT VALID"#
    )
    .execute(&pool)
    .await?;
    assert!(repo.publish(&owner, interrupted).await.is_err());
    assert_eq!(
        sqlx::query_scalar!(r#"SELECT count(*) FROM "Project""#)
            .fetch_one(&pool)
            .await?,
        Some(2)
    );
    assert_eq!(
        sqlx::query_scalar!(
            "SELECT version_id FROM private_drive_copy_objects WHERE copy_id = $1",
            abandoned,
        )
        .fetch_one(&pool)
        .await?
        .as_deref(),
        Some("copied-exact")
    );
    sqlx::query!(r#"ALTER TABLE "Document" DROP CONSTRAINT fixture_reject_copied_file"#)
        .execute(&pool)
        .await?;

    let complete = publication(&repo, &owner).await?;
    let finished = complete.id;
    let visible_id = complete.destinations[0].id;
    let copied = repo
        .publish(&owner, complete)
        .await?
        .context("expected copy publication")?;
    assert_eq!(copied.folders.len(), 2);
    assert_eq!(copied.documents.len(), 1);
    assert_eq!(copied.folders[0].parent_id, None);
    assert_eq!(
        copied.documents[0].project_id.as_deref(),
        Some(copied.folders[1].id.as_str())
    );
    let copy_permissions = sqlx::query!(
        r#"SELECT sp."linkShare" AS link_share,
                  (SELECT count(*) FROM entity_access
                   WHERE entity_id = $1 AND source_id = $2) AS foreign_grants
           FROM "DocumentPermission" dp
           JOIN "SharePermission" sp ON sp.id = dp."sharePermissionId"
           WHERE dp."documentId" = $3"#,
        visible_id,
        other.as_ref(),
        visible_id.to_string(),
    )
    .fetch_one(&pool)
    .await?;
    assert_eq!(copy_permissions.link_share, None);
    assert_eq!(copy_permissions.foreign_grants, Some(0));
    assert_eq!(
        sqlx::query_scalar!(
            "SELECT original_version FROM private_drive_file_versions WHERE document_id = $1",
            visible_id.to_string(),
        )
        .fetch_one(&pool)
        .await?,
        "copied-exact"
    );
    assert_eq!(
        sqlx::query_scalar!(
            "SELECT original_version FROM private_drive_file_versions WHERE document_id = $1",
            FILE.to_string(),
        )
        .fetch_one(&pool)
        .await?,
        "source-exact"
    );
    assert_eq!(
        sqlx::query_scalar!(
            "SELECT count(*) FROM private_drive_copy_objects WHERE copy_id = $1",
            finished,
        )
        .fetch_one(&pool)
        .await?,
        Some(0)
    );
    Ok(())
}
