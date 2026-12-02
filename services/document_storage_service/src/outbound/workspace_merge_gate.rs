//! A self-hosted install has no PostHog, so the hosted `enable-crm-merge`
//! rollout always reads as off. With `DSS_WORKSPACE_CRM_MERGE` the merge
//! follows the workspace value an owner or admin sets in Settings → Features,
//! through a read-only projection of that one flag. No row keeps merging
//! off. A failed read refuses the merge with a retryable error.

use crm::domain::record_merge::{MergeError, service::MergeGate};
use macro_user_id::user_id::MacroUserIdStr;
use sqlx::PgPool;

#[derive(Debug)]
pub(crate) struct WorkspaceMergeGate(pub(crate) PgPool);

#[async_trait::async_trait]
impl MergeGate for WorkspaceMergeGate {
    #[tracing::instrument(name = "crm.merge.availability", skip_all)]
    async fn enabled_for(&self, _user: MacroUserIdStr<'_>) -> Result<bool, MergeError> {
        let enabled =
            sqlx::query_scalar!(r#"SELECT enabled AS "enabled!" FROM workspace_crm.merge_gate"#)
                .fetch_optional(&self.0)
                .await;
        match enabled {
            Ok(enabled) => Ok(enabled.unwrap_or(false)),
            Err(error) => {
                tracing::warn!(error = ?error, "failed to read the workspace merge flag");
                Err(MergeError::AvailabilityUnknown)
            }
        }
    }
}
