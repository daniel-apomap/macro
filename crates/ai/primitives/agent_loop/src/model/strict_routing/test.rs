use super::*;
use crate::model::PredefinedModel;

#[test]
fn only_an_absent_provider_selects_hosted_routing() {
    assert!(matches!(validate_provider(None), Ok(false)));
    assert!(matches!(validate_provider(Some(" mistral ")), Ok(true)));
    for value in ["", " \t\n", "other", "mistral,other"] {
        assert!(validate_provider(Some(value)).is_err());
    }
}

fn mistral() -> StrictRouting {
    StrictRouting::new(
        "mistral/deepseek-v4-1-flash-1017",
        "mistral/mistral-large-4-0",
    )
    .unwrap()
}

#[test]
fn internal_ids_run_on_their_tier() {
    let routing = mistral();

    let fast = routing.tier_model("anthropic/claude-haiku-4-5").unwrap();
    assert_eq!(
        (fast.provider(), fast.name()),
        ("mistral", "deepseek-v4-1-flash-1017")
    );
    let smart = routing.tier_model("anthropic/claude-sonnet-4-6").unwrap();
    assert_eq!(
        (smart.provider(), smart.name()),
        ("mistral", "mistral-large-4-0")
    );
    let compaction = routing.tier_model("google/gemini-4-hydrogen").unwrap();
    assert_eq!(compaction.name(), "deepseek-v4-1-flash-1017");
}

#[test]
fn every_predefined_model_has_a_tier() {
    let routing = mistral();
    let predefined = [
        PredefinedModel::Smart,
        PredefinedModel::Fast,
        PredefinedModel::Opus4_7,
        PredefinedModel::Sonnet5,
        PredefinedModel::Sonnet5_5,
        PredefinedModel::Sonnet4_6,
        PredefinedModel::Haiku4_5,
        PredefinedModel::Gpt5_5,
        PredefinedModel::Gpt5Mini,
        PredefinedModel::Retired,
    ];
    for model in predefined {
        assert!(
            routing.tier_model(&model.to_string()).is_some(),
            "{model} has no tier"
        );
    }
}

#[test]
fn an_unknown_id_has_no_tier() {
    let routing = mistral();
    assert!(routing.tier_model("anthropic/claude-big-burger").is_none());
    assert!(routing.tier_model("mistral/mistral-large-4-0").is_none());
    assert!(routing.tier_model("auto").is_none());
}

#[test]
fn the_tiers_are_validated() {
    // A tier on a provider other than Mistral.
    assert!(StrictRouting::new("anthropic/claude-haiku-4-5", "mistral/b").is_err());
    // A tier without a provider segment.
    assert!(StrictRouting::new("mistral/a", "large").is_err());
    assert!(StrictRouting::new(" mistral/a ", "mistral/b").is_ok());
}
