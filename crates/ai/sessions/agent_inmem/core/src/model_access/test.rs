use super::*;

#[test]
fn free_access_is_exact_and_paid_access_preserves_routed_models() {
    let models = [
        FREE_MODEL,
        "anthropic/claude-haiku-5-5",
        "fireworks/kimi-k3",
    ];
    assert_eq!(ModelAccess::Free.models(&models), [FREE_MODEL]);
    assert_eq!(ModelAccess::Paid.models(&models), models);
    assert_eq!(ModelAccess::Free.default_model(models[1]), FREE_MODEL);
    assert_eq!(ModelAccess::Paid.default_model(models[1]), models[1]);
    assert!(!ModelAccess::Free.allows("gemini-4-hydrogen"));
    assert!(!ModelAccess::Free.allows("unknown/model"));
}

#[test]
fn a_retired_default_model_opens_on_its_replacement() {
    assert_eq!(
        ModelAccess::Paid.default_model("anthropic/claude-haiku-4-5"),
        "anthropic/claude-haiku-5-5"
    );
    assert_eq!(
        ModelAccess::Paid.default_model("openai/gpt-5.6-mini"),
        "openai/gpt-6-luna"
    );
    assert_eq!(
        ModelAccess::Free.default_model("anthropic/claude-haiku-4-5"),
        FREE_MODEL
    );
    // A free owner's session saved on Gemini 3.8 Flash keeps running, on the
    // free model that replaced it.
    for access in [ModelAccess::Free, ModelAccess::Paid] {
        assert_eq!(
            access.default_model("google/gemini-3.8-flash"),
            "google/gemini-4-hydrogen"
        );
    }
    assert_eq!(FREE_MODEL, "google/gemini-4-hydrogen");
}

use macro_user_id::user_id::MacroUserIdStr;
use roles_and_permissions_core::model::{
    ProductTier, RoleId, SubscriptionStatus, UserRolesAndPermissionsError,
};
use std::collections::HashSet;

#[derive(Clone)]
struct Permissions(Option<bool>);

impl UserRolesAndPermissionsService for Permissions {
    async fn get_user_permissions(
        &self,
        _: &MacroUserIdStr<'_>,
    ) -> Result<HashSet<PermissionId>, UserRolesAndPermissionsError> {
        match self.0 {
            Some(true) => Ok(HashSet::from([PermissionId::ReadProfessionalFeatures])),
            Some(false) => Ok(HashSet::new()),
            None => Err(UserRolesAndPermissionsError::UserDoesNotExist),
        }
    }
    async fn get_user_roles(
        &self,
        _: &MacroUserIdStr<'_>,
    ) -> Result<HashSet<RoleId>, UserRolesAndPermissionsError> {
        unreachable!()
    }
    async fn update_user_roles_and_permissions_for_subscription(
        &self,
        _: &MacroUserIdStr<'_>,
        _: SubscriptionStatus,
        _: ProductTier,
    ) -> Result<(), UserRolesAndPermissionsError> {
        unreachable!()
    }
    async fn dangerous_upsert_roles_for_user(
        &self,
        _: &MacroUserIdStr<'_>,
        _: non_empty::NonEmpty<&[RoleId]>,
    ) -> Result<(), UserRolesAndPermissionsError> {
        unreachable!()
    }
    async fn dangerous_remove_roles_from_user(
        &self,
        _: &MacroUserIdStr<'_>,
        _: &non_empty::NonEmpty<&[RoleId]>,
    ) -> Result<(), UserRolesAndPermissionsError> {
        unreachable!()
    }
}

#[tokio::test]
async fn permissions_determine_access_and_lookup_errors_fail_closed() {
    let owner = Owner::User(MacroUserIdStr::try_from_email("owner@macro.com").unwrap());
    for (paid, expected) in [(false, ModelAccess::Free), (true, ModelAccess::Paid)] {
        let policy = PermissionModelAccess::new(Permissions(Some(paid)));
        assert_eq!(policy.access(&owner).await.unwrap(), expected);
    }
    assert!(matches!(
        PermissionModelAccess::new(Permissions(None))
            .access(&owner)
            .await,
        Err(ModelAccessError::Unavailable)
    ));
}

#[tokio::test]
async fn non_user_owners_cannot_bypass_model_access() {
    let policy = PermissionModelAccess::new(Permissions(Some(true)));
    assert!(matches!(
        policy.access(&Owner::Bot(bot_id::MACRO_NEW_BOT_ID)).await,
        Err(ModelAccessError::Unavailable)
    ));
}

#[test]
fn an_agents_key_replaces_the_plan_with_its_providers_models() {
    let supported = [
        "anthropic/claude-sonnet-5-5",
        "openai/gpt-6-astra",
        FREE_MODEL,
    ];
    let keyed = SessionModels::new(
        ModelAccess::Free,
        Some(agent_api_keys_core::ModelProvider::Anthropic),
    );
    assert_eq!(keyed.models(&supported), ["anthropic/claude-sonnet-5-5"]);
    assert!(!keyed.allows(FREE_MODEL));
    assert_eq!(
        keyed.default_model("anthropic/claude-sonnet-5-5", &supported),
        "anthropic/claude-sonnet-5-5",
        "a free plan does not clamp a model the agent's key pays for"
    );
    assert_eq!(
        keyed.default_model("openai/gpt-6-astra", &supported),
        "anthropic/claude-sonnet-5-5",
        "a model saved before the key moves to one the key can run"
    );

    let plan = SessionModels::new(ModelAccess::Free, None);
    assert_eq!(plan.models(&supported), [FREE_MODEL]);
    assert_eq!(
        plan.default_model("anthropic/claude-sonnet-5-5", &supported),
        FREE_MODEL
    );
}

#[test]
fn a_workspace_offers_only_its_enabled_models_whatever_the_agents_key() {
    let flash = "mistral/mistral-5-flash";
    let deepseek = "mistral/deepseek-v4-1-flash-1017";
    let nano = "mistral/mistral-5-nano";
    let supported = [flash, deepseek, nano];
    assert!(WorkspaceModels::new(vec![flash.to_owned()], deepseek.to_owned()).is_none());
    let workspace = ModelAccess::Workspace(Arc::new(
        WorkspaceModels::new(
            vec![flash.to_owned(), deepseek.to_owned()],
            deepseek.to_owned(),
        )
        .unwrap(),
    ));

    let session = SessionModels::new(
        workspace,
        Some(agent_api_keys_core::ModelProvider::Anthropic),
    );
    assert_eq!(session.agent_key(), None);
    assert_eq!(session.models(&supported), [flash, deepseek]);
    assert!(!session.allows(nano));
    assert!(!session.allows("anthropic/claude-sonnet-5-5"));
    assert_eq!(session.default_model(flash, &supported), flash);
    assert_eq!(
        session.default_model("anthropic/claude-sonnet-5-5", &supported),
        deepseek,
        "a session opened on a model the workspace did not enable starts on its default"
    );
    assert!(matches!(session.refusal(), ModelAccessError::NotEnabled));
    assert!(matches!(
        SessionModels::new(ModelAccess::Paid, None).refusal(),
        ModelAccessError::Forbidden
    ));
}

#[test]
fn a_workspace_default_effort_applies_only_while_the_session_chose_none() {
    let flash = "mistral/mistral-5-flash";
    let deepseek = "mistral/deepseek-v4-1-flash-1017";
    let nano = "mistral/mistral-5-nano";
    let models = WorkspaceModels::new(
        vec![flash.to_owned(), deepseek.to_owned()],
        flash.to_owned(),
    )
    .unwrap()
    .with_default_efforts([
        (flash.to_owned(), ReasoningEffort::Low),
        // Nano is not enabled and DeepSeek takes no `medium`: both ignored.
        (nano.to_owned(), ReasoningEffort::Max),
        (deepseek.to_owned(), ReasoningEffort::Medium),
    ]);
    let session = SessionModels::new(ModelAccess::Workspace(Arc::new(models)), None);

    assert_eq!(
        session.effort(flash, ReasoningEffort::Default, false),
        ReasoningEffort::Low
    );
    assert_eq!(
        session.effort(flash, ReasoningEffort::High, false),
        ReasoningEffort::High,
        "the chat's own choice wins"
    );
    assert_eq!(
        session.effort(deepseek, ReasoningEffort::Default, false),
        ReasoningEffort::Default
    );
    assert_eq!(
        session.effort(nano, ReasoningEffort::Default, false),
        ReasoningEffort::Default
    );
    assert_eq!(
        SessionModels::new(ModelAccess::Paid, None).effort(flash, ReasoningEffort::Default, true),
        ReasoningEffort::Default
    );
}

#[test]
fn routine_turns_prefer_the_routine_effort_then_the_default_effort() {
    let flash = "mistral/mistral-5-flash";
    let deepseek = "mistral/deepseek-v4-1-flash-1017";
    let nano = "mistral/mistral-5-nano";
    let allowed = vec![flash.to_owned(), deepseek.to_owned(), nano.to_owned()];
    let models = WorkspaceModels::new(allowed, flash.to_owned())
        .unwrap()
        .with_default_efforts([
            (flash.to_owned(), ReasoningEffort::Low),
            (deepseek.to_owned(), ReasoningEffort::High),
        ])
        .with_routine_efforts([
            (flash.to_owned(), ReasoningEffort::Max),
            // Nano takes no `medium`: ignored, so Nano stays on its provider's.
            (nano.to_owned(), ReasoningEffort::Medium),
        ]);
    let session = SessionModels::new(ModelAccess::Workspace(Arc::new(models)), None);

    // A chat's own choice wins over both workspace efforts.
    assert_eq!(
        session.effort(flash, ReasoningEffort::High, true),
        ReasoningEffort::High
    );
    // A routine takes its routine effort, else the default effort.
    assert_eq!(
        session.effort(flash, ReasoningEffort::Default, true),
        ReasoningEffort::Max
    );
    assert_eq!(
        session.effort(deepseek, ReasoningEffort::Default, true),
        ReasoningEffort::High
    );
    assert_eq!(
        session.effort(nano, ReasoningEffort::Default, true),
        ReasoningEffort::Default
    );
    // Any other session ignores the routine effort.
    assert_eq!(
        session.effort(flash, ReasoningEffort::Default, false),
        ReasoningEffort::Low
    );
}
