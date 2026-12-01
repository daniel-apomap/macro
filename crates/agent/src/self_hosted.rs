//! What a self-hosted deployment needs from the model layer: whether strict
//! routing is on, a startup check of its configuration, and the catalog of
//! models its owners and admins can offer.
//!
//! The catalog is `services/workspace-auth/ai-models.json`, the one file the
//! admin API, the web settings page and this crate all read, so a model the
//! page offers is exactly a model the agent can run.

use std::sync::OnceLock;

use serde::Deserialize;

use crate::error::AgentError;
use crate::model::router::ModelRouter;
use crate::model::strict_routing::{MODEL_PROVIDERS, StrictRouting};

#[cfg(test)]
mod test;

/// One model a self-hosted workspace can offer its members.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CatalogModel {
    /// The `provider/model` routing id.
    pub id: String,
    /// The name the model picker shows.
    pub label: String,
    /// One line on what the model is good for.
    pub description: String,
    /// How many tokens of context the provider serves it with.
    pub context_window: u64,
    /// Whether it reads image input.
    pub supports_images: bool,
}

/// Whether this process routes models strictly: `MODEL_PROVIDERS` is set, so
/// only the providers it lists are reachable and only catalog models are
/// offered to members.
#[must_use]
pub fn strict_routing() -> bool {
    static STRICT: OnceLock<bool> = OnceLock::new();
    *STRICT.get_or_init(|| {
        macro_env_var::maybe_read_env(MODEL_PROVIDERS).is_some_and(|value| !value.trim().is_empty())
    })
}

/// Build the model router now when routing is strict, so a missing key or tier
/// fails startup with its reason instead of the first turn. Does nothing
/// under upstream routing, which builds the router on first use.
pub fn check_model_routing() -> Result<(), AgentError> {
    if strict_routing() {
        ModelRouter::shared()?;
    }
    Ok(())
}

/// Validate the strict Mistral-only configuration before enabling a feature
/// that is not allowed to send content to any other provider.
pub fn check_mistral_only_model_routing() -> Result<(), AgentError> {
    let routing = StrictRouting::from_env()?;
    if !routing.is_some_and(|routing| routing.providers() == ["mistral"]) {
        return Err(AgentError::Other(anyhow::anyhow!(
            "this feature requires MODEL_PROVIDERS=mistral"
        )));
    }

    ModelRouter::shared().map(|_| ())
}

/// Every model in the catalog, in the order the settings page lists them.
#[must_use]
pub fn catalog() -> &'static [CatalogModel] {
    static CATALOG: OnceLock<Vec<CatalogModel>> = OnceLock::new();
    CATALOG.get_or_init(|| {
        serde_json::from_str(include_str!(
            "../../../services/workspace-auth/ai-models.json"
        ))
        .expect("ai-models.json is a valid catalog; its test parses it")
    })
}

/// The catalog entry for `id`, if the catalog lists it.
#[must_use]
pub fn catalog_model(id: &str) -> Option<&'static CatalogModel> {
    catalog().iter().find(|model| model.id == id)
}
