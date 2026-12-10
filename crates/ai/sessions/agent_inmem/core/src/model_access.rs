//! Plan-based model access for the in-memory runtime only, or, in a
//! self-hosted workspace, the models its owners and admins enabled.

use std::collections::HashMap;
use std::sync::Arc;

use agent_api_keys_core::ModelProvider;
use agent_loop::ReasoningEffort;
use agent_loop::current_model;
use ai_chat_core::models::{CHAT_MODELS, FREE_MODEL};
use async_trait::async_trait;
use model_owner::Owner;
use roles_and_permissions_core::{model::PermissionId, port::UserRolesAndPermissionsService};

/// The model entitlement resolved from the trusted session owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ModelAccess {
    /// Only the free model is available.
    Free,
    /// Every model supported by the in-memory engine is available.
    Paid,
    /// A self-hosted workspace's choice: only the models its owners and admins
    /// enabled, whatever anyone's plan.
    Workspace(Arc<WorkspaceModels>),
}

/// The models a self-hosted workspace's owners and admins enabled, the one
/// new conversations start on, and the reasoning effort turns on a model run
/// at when the session chose none: one for conversations (the Macro agent,
/// chats, a member's own agents) and one for routines, which falls back to
/// the first.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WorkspaceModels {
    allowed: Vec<String>,
    default: String,
    default_efforts: HashMap<String, ReasoningEffort>,
    routine_efforts: HashMap<String, ReasoningEffort>,
}

impl WorkspaceModels {
    /// The workspace's choice, or `None` when `default` is not one of
    /// `allowed`. No model has a default effort.
    #[must_use]
    pub fn new(allowed: Vec<String>, default: String) -> Option<Self> {
        allowed.contains(&default).then_some(Self {
            allowed,
            default,
            default_efforts: HashMap::new(),
            routine_efforts: HashMap::new(),
        })
    }

    /// The workspace's default effort for each model in `efforts`, keeping
    /// only allowed models and efforts the model takes.
    #[must_use]
    pub fn with_default_efforts(
        mut self,
        efforts: impl IntoIterator<Item = (String, ReasoningEffort)>,
    ) -> Self {
        self.default_efforts = self.fitting(efforts);
        self
    }

    /// The workspace's effort for routine turns on each model in `efforts`,
    /// kept like [`Self::with_default_efforts`].
    #[must_use]
    pub fn with_routine_efforts(
        mut self,
        efforts: impl IntoIterator<Item = (String, ReasoningEffort)>,
    ) -> Self {
        self.routine_efforts = self.fitting(efforts);
        self
    }

    /// The efforts of allowed models that the model takes.
    fn fitting(
        &self,
        efforts: impl IntoIterator<Item = (String, ReasoningEffort)>,
    ) -> HashMap<String, ReasoningEffort> {
        efforts
            .into_iter()
            .filter(|(model, effort)| self.allows(model) && effort.explicit_for(model).is_some())
            .collect()
    }

    /// The effort turns on `model` run at when the session chose none: for a
    /// routine's session the workspace's routine effort for it, else its
    /// default effort for it, else `Default` for the provider's.
    #[must_use]
    pub fn default_effort(&self, model: &str, routine: bool) -> ReasoningEffort {
        let routine_effort = routine.then(|| self.routine_efforts.get(model)).flatten();
        routine_effort
            .or_else(|| self.default_efforts.get(model))
            .copied()
            .unwrap_or_default()
    }

    /// Whether members may run `model`.
    #[must_use]
    pub fn allows(&self, model: &str) -> bool {
        self.allowed.iter().any(|allowed| allowed == model)
    }

    /// The model new conversations start on.
    #[must_use]
    pub fn default_model(&self) -> &str {
        &self.default
    }
}

impl ModelAccess {
    /// Whether the plan or workspace permits a model; runtime support is
    /// checked separately.
    pub fn allows(&self, model: &str) -> bool {
        match self {
            Self::Free => model == FREE_MODEL,
            Self::Paid => true,
            Self::Workspace(models) => models.allows(model),
        }
    }

    /// Replace a retired or inaccessible persisted/default model when opening
    /// a session: a retired model becomes its replacement first, and an
    /// inaccessible one the free model or the workspace's default.
    pub fn default_model<'a>(&'a self, configured: &'a str) -> &'a str {
        let configured = current_model(configured, CHAT_MODELS);
        if self.allows(configured) {
            return configured;
        }
        match self {
            Self::Workspace(models) => models.default_model(),
            Self::Free | Self::Paid => FREE_MODEL,
        }
    }

    /// The supported models this owner may select.
    pub fn models<'a>(&self, supported: &[&'a str]) -> Vec<&'a str> {
        supported
            .iter()
            .copied()
            .filter(|model| self.allows(model))
            .collect()
    }

    /// The effort a turn on `model` runs at: the session's `chosen` one, or,
    /// while that is `Default`, a workspace's default for the model (its
    /// routine effort first when the session runs a routine).
    #[must_use]
    pub fn effort(&self, model: &str, chosen: ReasoningEffort, routine: bool) -> ReasoningEffort {
        match self {
            Self::Workspace(models) if chosen == ReasoningEffort::Default => {
                models.default_effort(model, routine)
            }
            Self::Free | Self::Paid | Self::Workspace(_) => chosen,
        }
    }

    /// Why a model this access does not allow is refused.
    #[must_use]
    pub fn refusal(&self) -> ModelAccessError {
        match self {
            Self::Workspace(_) => ModelAccessError::NotEnabled,
            Self::Free | Self::Paid => ModelAccessError::Forbidden,
        }
    }
}

/// The models a session may run: its owner's plan access, unless the
/// session's agent runs on its own key, in which case it is that key's
/// provider's models. The plan limits only what Macro pays for.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionModels {
    access: ModelAccess,
    agent_key: Option<ModelProvider>,
}

impl SessionModels {
    /// Models from `access`, or from the `agent_key` provider when the
    /// session's agent has a usable key. A workspace's choice of models holds
    /// whatever key the agent has.
    #[must_use]
    pub fn new(access: ModelAccess, agent_key: Option<ModelProvider>) -> Self {
        let agent_key = match access {
            ModelAccess::Workspace(_) => None,
            ModelAccess::Free | ModelAccess::Paid => agent_key,
        };
        Self { access, agent_key }
    }

    /// The provider of the agent's key the session's turns run on, if any.
    #[must_use]
    pub fn agent_key(&self) -> Option<ModelProvider> {
        self.agent_key
    }

    /// Whether the session may run `model`; runtime support is checked
    /// separately.
    #[must_use]
    pub fn allows(&self, model: &str) -> bool {
        match self.agent_key {
            Some(provider) => ModelProvider::of_model(model) == Some(provider),
            None => self.access.allows(model),
        }
    }

    /// Keep a persisted/default model the session may run, a retired one
    /// upgraded to its replacement. Without a key, an inaccessible one
    /// becomes the free model, or the workspace's default; with one, a model
    /// from another provider (saved before the key) becomes the first
    /// `supported` model the key can run.
    /// On hosted plans, keep a saved Gemini 4 history on its original provider.
    #[must_use]
    pub fn default_model<'a>(&'a self, configured: &'a str, supported: &[&'a str]) -> &'a str {
        let configured = current_model(configured, CHAT_MODELS);
        if !matches!(self.access, ModelAccess::Workspace(_))
            && agent_loop::requires_gemini_4_client(configured)
        {
            return configured;
        }
        match self.agent_key {
            Some(_) if self.allows(configured) => configured,
            Some(_) => supported
                .iter()
                .copied()
                .find(|model| self.allows(model))
                .unwrap_or(configured),
            None => self.access.default_model(configured),
        }
    }

    /// The supported models the session may select.
    #[must_use]
    pub fn models<'a>(&self, supported: &[&'a str]) -> Vec<&'a str> {
        supported
            .iter()
            .copied()
            .filter(|model| self.allows(model))
            .collect()
    }

    /// The effort a turn on `model` runs at (see [`ModelAccess::effort`]).
    #[must_use]
    pub fn effort(&self, model: &str, chosen: ReasoningEffort, routine: bool) -> ReasoningEffort {
        self.access.effort(model, chosen, routine)
    }

    /// Why a model the session may not run is refused.
    #[must_use]
    pub fn refusal(&self) -> ModelAccessError {
        self.access.refusal()
    }
}

/// Failure to resolve or enforce model access. Lookup failures fail closed.
#[derive(Debug, Clone, Copy, thiserror::Error)]
pub enum ModelAccessError {
    /// Permissions could not be resolved for a user owner.
    #[error("unable to load model permissions")]
    Unavailable,
    /// The requested model requires a paid plan.
    #[error("this model requires a paid plan")]
    Forbidden,
    /// The workspace's owners and admins have not enabled the model.
    #[error("this model is not enabled for your workspace")]
    NotEnabled,
    /// The workspace's owners and admins have not chosen any model yet.
    #[error(
        "no AI model is enabled for this workspace yet; a team owner or admin can enable one in Settings → AI models"
    )]
    NotConfigured,
}

/// Resolves current access at discovery, handshake, model changes, and execution.
#[async_trait]
pub trait InMemModelAccess: Send + Sync + 'static {
    /// Resolve access for a trusted owner, never a client-provided plan.
    async fn access(&self, owner: &Owner) -> Result<ModelAccess, ModelAccessError>;
}

/// In-memory model policy backed by the owning permissions domain service.
pub struct PermissionModelAccess<P> {
    permissions: P,
}

impl<P> PermissionModelAccess<P> {
    /// Construct the policy with the permissions domain service.
    pub fn new(permissions: P) -> Self {
        Self { permissions }
    }
}

#[async_trait]
impl<P: UserRolesAndPermissionsService> InMemModelAccess for PermissionModelAccess<P> {
    async fn access(&self, owner: &Owner) -> Result<ModelAccess, ModelAccessError> {
        let user = owner.as_user().ok_or(ModelAccessError::Unavailable)?;
        let permissions = self
            .permissions
            .get_user_permissions(user)
            .await
            .map_err(|error| {
                tracing::error!(?error, "unable to load in-memory model permissions");
                ModelAccessError::Unavailable
            })?;
        Ok(
            if permissions.contains(&PermissionId::ReadProfessionalFeatures) {
                ModelAccess::Paid
            } else {
                ModelAccess::Free
            },
        )
    }
}

#[cfg(test)]
mod test;
