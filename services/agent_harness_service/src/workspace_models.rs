//! The models a self-hosted workspace's owners and admins enabled, and the
//! reasoning effort each runs at by default and in routines, read from
//! `workspace_ai.model_policy` for the in-memory agent's model access.
//!
//! workspace-auth writes the table (Settings → AI models). Every model check
//! the agent makes asks here: discovery, opening a session, changing its
//! model and each turn. A read is reused for [`POLICY_TTL`], so a change
//! applies within that time without a restart. The policy covers the whole
//! workspace, so the owner does not change the answer.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use agent_loop::ReasoningEffort;
use agent_inmem_core::model_access::{
    InMemModelAccess, ModelAccess, ModelAccessError, WorkspaceModels,
};
use async_trait::async_trait;
use model_owner::Owner;
use sqlx::PgPool;
use sqlx::types::Json;

#[cfg(test)]
mod test;

/// How long one read of the policy is used before the next.
const POLICY_TTL: Duration = Duration::from_secs(30);

/// Model access from the workspace's stored policy.
pub(crate) struct PgWorkspaceModels {
    db: PgPool,
    /// The last policy read and when; a failed read is never kept.
    last_read: Mutex<Option<(Instant, Result<ModelAccess, ModelAccessError>)>>,
}

impl PgWorkspaceModels {
    pub(crate) fn new(db: PgPool) -> Self {
        Self {
            db,
            last_read: Mutex::new(None),
        }
    }

    fn cached(&self) -> Option<Result<ModelAccess, ModelAccessError>> {
        let last_read = self.last_read.lock().ok()?;
        let (read_at, access) = last_read.as_ref()?;
        (read_at.elapsed() < POLICY_TTL).then(|| access.clone())
    }

    /// The stored policy, narrowed to the models the catalog still lists.
    /// No row, or a default the catalog dropped, is `NotConfigured`; only a
    /// failed read is `Err`. A default or routine effort that is not an
    /// effort, or not one its model takes, is left out.
    async fn read(&self) -> Result<Result<ModelAccess, ModelAccessError>, ModelAccessError> {
        let row = sqlx::query!(
            r#"SELECT allowed_models, default_model,
                      default_efforts AS "default_efforts: Json<HashMap<String, String>>",
                      routine_efforts AS "routine_efforts: Json<HashMap<String, String>>"
               FROM workspace_ai.model_policy
               WHERE singleton"#
        )
        .fetch_optional(&self.db)
        .await
        .map_err(|error| {
            tracing::error!(?error, "could not read the workspace model policy");
            ModelAccessError::Unavailable
        })?;
        let Some(row) = row else {
            return Ok(Err(ModelAccessError::NotConfigured));
        };

        let allowed: Vec<String> = agent_loop::self_hosted::catalog()
            .iter()
            .filter(|model| row.allowed_models.contains(&model.id))
            .map(|model| model.id.clone())
            .collect();
        let Some(models) = WorkspaceModels::new(allowed, row.default_model) else {
            tracing::error!(
                "the workspace's default model is no longer in the catalog; an owner or admin must choose one"
            );
            return Ok(Err(ModelAccessError::NotConfigured));
        };
        let models = models
            .with_default_efforts(efforts(row.default_efforts.0))
            .with_routine_efforts(efforts(row.routine_efforts.0));
        Ok(Ok(ModelAccess::Workspace(Arc::new(models))))
    }
}

/// The stored efforts by model, without values that are not an effort.
fn efforts(stored: HashMap<String, String>) -> impl Iterator<Item = (String, ReasoningEffort)> {
    stored
        .into_iter()
        .filter_map(|(model, effort)| Some((model, effort.parse::<ReasoningEffort>().ok()?)))
}

#[async_trait]
impl InMemModelAccess for PgWorkspaceModels {
    async fn access(&self, _owner: &Owner) -> Result<ModelAccess, ModelAccessError> {
        if let Some(access) = self.cached() {
            return access;
        }
        let access = self.read().await?;
        if let Ok(mut last_read) = self.last_read.lock() {
            *last_read = Some((Instant::now(), access.clone()));
        }
        access
    }
}
