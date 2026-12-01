use super::*;
use macro_db_migrator::MACRO_DB_MIGRATIONS;
use macro_user_id::user_id::MacroUserIdStr;

const LARGE: &str = "mistral/mistral-large-4-0";
const FLASH: &str = "mistral/deepseek-v4-1-flash-1017";
const GLM: &str = "mistral/zai-glm-5-3-flash";

fn owner() -> Owner {
    Owner::User(MacroUserIdStr::try_from_email("member@example.com").unwrap())
}

async fn choose(db: &PgPool, allowed: &[&str], default: &str) {
    sqlx::query(
        "INSERT INTO workspace_ai.model_policy (allowed_models, default_model, updated_by)
         VALUES ($1, $2, gen_random_uuid())
         ON CONFLICT (singleton) DO UPDATE
         SET allowed_models = EXCLUDED.allowed_models, default_model = EXCLUDED.default_model",
    )
    .bind(allowed)
    .bind(default)
    .execute(db)
    .await
    .unwrap();
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn no_choice_is_not_configured(db: PgPool) {
    let access = PgWorkspaceModels::new(db).access(&owner()).await;
    assert!(
        matches!(access, Err(ModelAccessError::NotConfigured)),
        "{access:?}"
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn members_get_the_enabled_models_and_default(db: PgPool) {
    choose(&db, &[LARGE, FLASH], FLASH).await;

    let access = PgWorkspaceModels::new(db).access(&owner()).await.unwrap();

    assert!(access.allows(LARGE) && access.allows(FLASH));
    assert!(!access.allows(GLM));
    assert!(!access.allows("anthropic/claude-sonnet-5-5"));
    assert_eq!(access.models(&[LARGE, FLASH, GLM]), [LARGE, FLASH]);
    // A session configured with a model the workspace did not enable starts
    // on the workspace's default; an enabled one is kept.
    assert_eq!(access.default_model("anthropic/claude-sonnet-5-5"), FLASH);
    assert_eq!(access.default_model(LARGE), LARGE);
    assert!(matches!(access.refusal(), ModelAccessError::NotEnabled));
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn models_the_catalog_dropped_are_not_offered(db: PgPool) {
    choose(&db, &["mistral/retired-model", GLM], GLM).await;
    let access = PgWorkspaceModels::new(db.clone())
        .access(&owner())
        .await
        .unwrap();
    assert!(access.allows(GLM));
    assert!(!access.allows("mistral/retired-model"));

    // A dropped default leaves nothing to start on.
    choose(
        &db,
        &["mistral/retired-model", GLM],
        "mistral/retired-model",
    )
    .await;
    let access = PgWorkspaceModels::new(db).access(&owner()).await;
    assert!(
        matches!(access, Err(ModelAccessError::NotConfigured)),
        "{access:?}"
    );
}

#[sqlx::test(migrator = "MACRO_DB_MIGRATIONS")]
async fn a_change_applies_once_the_last_read_expires(db: PgPool) {
    choose(&db, &[FLASH], FLASH).await;
    let models = PgWorkspaceModels::new(db.clone());
    assert!(!models.access(&owner()).await.unwrap().allows(LARGE));

    choose(&db, &[FLASH, LARGE], LARGE).await;
    // Within the read's lifetime the earlier choice still holds.
    assert!(!models.access(&owner()).await.unwrap().allows(LARGE));

    // Age the last read past its lifetime.
    if let Some((read_at, _)) = models.last_read.lock().unwrap().as_mut() {
        *read_at -= POLICY_TTL;
    }
    let access = models.access(&owner()).await.unwrap();
    assert!(access.allows(LARGE));
    assert_eq!(access.default_model("anthropic/claude-sonnet-5-5"), LARGE);
}
