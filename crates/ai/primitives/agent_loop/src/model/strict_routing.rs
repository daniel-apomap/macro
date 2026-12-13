//! Strict routing for a self-hosted deployment.
//!
//! Setting `MODEL_PROVIDERS=mistral` switches the router to this mode: only
//! Mistral is built, with its key required, and an id it does not serve is an
//! error instead of a fallback to Anthropic. Unset, the router keeps its
//! upstream behavior.
//!
//! Upstream code names concrete models for its own calls: titles and
//! classifiers on Haiku, summaries on Sonnet, activity lines on a Fireworks
//! model, compaction on Gemini. A self-hosted deployment has keys for none of
//! them, so each such id is mapped here, once, to one of two configured tiers
//! (`MODEL_TIER_FAST`, `MODEL_TIER_SMART`) rather than at every call site. An
//! id that is neither a Mistral model nor in
//! [`INTERNAL_MODEL_TIERS`] fails loudly; a new upstream constant therefore
//! shows up as an error and a log line until it is added there.

use std::borrow::Cow;

use super::types::Model;
use crate::error::AgentError;

#[cfg(test)]
mod test;

/// The variable that turns strict routing on. Its only supported value is
/// [`STRICT_PROVIDER`].
const MODEL_PROVIDERS: &str = "MODEL_PROVIDERS";
/// The one provider a strict deployment always builds.
pub(crate) const STRICT_PROVIDER: &str = "mistral";
/// The optional second provider: built only when `OPENROUTER_API_KEY` is set,
/// and it serves only catalog models an admin allows. Internal calls stay on
/// the Mistral tiers.
pub(crate) const OPENROUTER_PROVIDER: &str = "openrouter";
/// The model internal quick tasks (titles, classifiers, short summaries) run on.
const MODEL_TIER_FAST: &str = "MODEL_TIER_FAST";
/// The model internal tasks that need the best answer (call summaries,
/// memory) run on.
const MODEL_TIER_SMART: &str = "MODEL_TIER_SMART";

/// Which configured model an internal model id runs on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum ModelTier {
    /// Small, quick and cheap.
    Fast,
    /// The most capable.
    Smart,
}

/// Every model id upstream code hard-codes for its own calls, with the tier
/// that replaces it. User-selectable ids are listed too (a session or saved
/// agent may still name one), but the workspace model policy refuses them
/// before a turn runs; only internal calls reach this mapping.
const INTERNAL_MODEL_TIERS: &[(&str, ModelTier)] = &[
    // `PredefinedModel::Fast`/`Haiku4_5` (titles, imports, routine drafting,
    // task dedup) and the current Haiku.
    ("anthropic/claude-haiku-4-5", ModelTier::Fast),
    ("anthropic/claude-haiku-5-5", ModelTier::Fast),
    // `PredefinedModel::Smart`/`Retired`, `Opus4_7`, the auto high model.
    ("anthropic/claude-opus-4-7", ModelTier::Smart),
    ("anthropic/claude-opus-4-8", ModelTier::Smart),
    ("anthropic/claude-opus-5-5", ModelTier::Smart),
    // Call summaries (`Sonnet4_6`), memory (`Sonnet5_5`), the in-memory
    // agent's configured default, prompt-cache measurement.
    ("anthropic/claude-sonnet-4-6", ModelTier::Smart),
    ("anthropic/claude-sonnet-5", ModelTier::Smart),
    ("anthropic/claude-sonnet-5-5", ModelTier::Smart),
    // `PredefinedModel::Gpt5Mini`, the session opener, retired minis.
    ("openai/gpt-5-mini", ModelTier::Fast),
    ("openai/gpt-5.4-mini", ModelTier::Fast),
    ("openai/gpt-5.6-mini", ModelTier::Fast),
    ("openai/gpt-6-luna", ModelTier::Fast),
    // `PredefinedModel::Gpt5_5`, the auto mid model, retired chat models.
    ("openai/gpt-5.5", ModelTier::Smart),
    ("openai/gpt-5.6", ModelTier::Smart),
    ("openai/gpt-6-astra", ModelTier::Smart),
    ("openai/gpt-6.1-sol", ModelTier::Smart),
    ("openai/gpt-6.2-sol", ModelTier::Smart),
    // Compaction summaries, the auto target, routine work finding.
    ("google/gemini-3.8-flash", ModelTier::Fast),
    ("google/gemini-4-hydrogen", ModelTier::Fast),
    // Activity summaries and universal input extraction.
    ("fireworks/nemotron-lightning-3p5-30b-a3b", ModelTier::Fast),
    ("fireworks/deepseek-v4p1-flash-1017", ModelTier::Fast),
    ("fireworks/glm-5p3-flash", ModelTier::Fast),
    ("fireworks/muse-glimmer-30b", ModelTier::Fast),
    ("cerebras/gpt-oss-120b", ModelTier::Fast),
    ("fireworks/glm-5p3", ModelTier::Smart),
    ("fireworks/kimi-k3", ModelTier::Smart),
    ("fireworks/minimax-m3", ModelTier::Smart),
    ("fireworks/qwen3p8-max", ModelTier::Smart),
];

/// Only an absent setting opts into hosted routing.
pub(crate) fn strict_provider() -> Result<bool, AgentError> {
    let providers = macro_env_var::optional_read_env_var(MODEL_PROVIDERS)
        .map_err(|_| config_error(format!("{MODEL_PROVIDERS} is not valid Unicode")))?;
    validate_provider(providers.as_deref())
}

fn validate_provider(providers: Option<&str>) -> Result<bool, AgentError> {
    match providers.map(str::trim) {
        None => Ok(false),
        Some(STRICT_PROVIDER) => Ok(true),
        Some(_) => Err(config_error(format!(
            "{MODEL_PROVIDERS} must be {STRICT_PROVIDER} when set"
        ))),
    }
}

/// A strict deployment's tier models, read from the environment.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StrictRouting {
    fast: String,
    smart: String,
}

impl StrictRouting {
    /// The strict configuration, or `None` when `MODEL_PROVIDERS` is unset
    /// (upstream routing). Any provider list but `mistral`, or a missing
    /// tier, is an error.
    pub(crate) fn from_env() -> Result<Option<Self>, AgentError> {
        if !strict_provider()? {
            return Ok(None);
        }
        let fast = macro_env_var::read_env(MODEL_TIER_FAST)?;
        let smart = macro_env_var::read_env(MODEL_TIER_SMART)?;
        Self::new(&fast, &smart).map(Some)
    }

    /// Validate the two tier models, each of which must be a Mistral model.
    pub(crate) fn new(fast: &str, smart: &str) -> Result<Self, AgentError> {
        let routing = Self {
            fast: fast.trim().to_owned(),
            smart: smart.trim().to_owned(),
        };
        for (variable, model) in [
            (MODEL_TIER_FAST, &routing.fast),
            (MODEL_TIER_SMART, &routing.smart),
        ] {
            if Model::try_from(model.as_str())?.provider() != STRICT_PROVIDER {
                return Err(config_error(format!(
                    "{variable} is {model}, which is not a {STRICT_PROVIDER} model"
                )));
            }
        }
        Ok(routing)
    }

    /// Whether `model` is one of the two tier models.
    pub(crate) fn is_tier_model(&self, model: &str) -> bool {
        let model = model.trim();
        model == self.fast || model == self.smart
    }

    /// The configured model an internal id runs on, or `None` when the id is
    /// not one Macro uses internally.
    pub(crate) fn tier_model(&self, model: &str) -> Option<Model<'static>> {
        let model = model.trim();
        let (_, tier) = INTERNAL_MODEL_TIERS.iter().find(|(id, _)| *id == model)?;
        let target = match tier {
            ModelTier::Fast => &self.fast,
            ModelTier::Smart => &self.smart,
        };
        let (provider, name) = target.split_once('/')?;
        Some(Model {
            provider: Cow::Owned(provider.to_owned()),
            name: Cow::Owned(name.to_owned()),
        })
    }
}

fn config_error(message: String) -> AgentError {
    AgentError::Other(anyhow::anyhow!("model routing: {message}"))
}
