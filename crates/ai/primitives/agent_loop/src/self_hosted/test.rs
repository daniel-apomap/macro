use super::*;
use crate::model::ReasoningEffort;
use crate::model::types::Model;

#[test]
fn the_catalog_lists_routable_models_once() {
    let models = catalog();
    assert!(!models.is_empty());
    for (index, model) in models.iter().enumerate() {
        let parsed = Model::try_from(model.id.as_str()).unwrap();
        assert!(
            matches!(parsed.provider(), "mistral" | "openrouter"),
            "{} is not a Mistral or OpenRouter model",
            model.id
        );
        assert!(
            !parsed.name().contains('/'),
            "{}: the policy accepts one `/`; use providerModel",
            model.id
        );
        if parsed.provider() == "openrouter" {
            assert!(
                model.provider_model.is_some(),
                "{} needs providerModel",
                model.id
            );
        }
        assert!(!parsed.name().is_empty());
        assert!(!model.label.is_empty() && !model.description.is_empty());
        assert!(model.context_window > 0);
        assert!(
            models[..index].iter().all(|earlier| earlier.id != model.id),
            "{} is listed twice",
            model.id
        );
    }
}

#[test]
fn catalog_lookups_find_listed_models_only() {
    let first = &catalog()[0];
    assert_eq!(catalog_model(&first.id), Some(first));
    assert_eq!(catalog_model("anthropic/claude-sonnet-5-5"), None);
}

#[test]
fn the_catalog_offers_the_efforts_each_model_takes() {
    for model in catalog() {
        let takes: Vec<&str> = ReasoningEffort::supported(&model.id)
            .iter()
            .filter(|effort| **effort != ReasoningEffort::Default)
            .map(|effort| effort.as_str())
            .collect();
        assert_eq!(model.efforts, takes, "{}", model.id);
    }
}
