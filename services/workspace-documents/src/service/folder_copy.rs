//! Authorization for copy-only access on the private room listener.

use entity_access::domain::models::{AccessError, OwnerAccessLevel};
use macro_sync_service_jwt::folder_copy::verify;
use uuid::Uuid;

use super::{User, Workspace};

impl Workspace {
    /// Verify the purpose-bound permit and authorize the same human owner in
    /// the current workspace. No room data crosses the response boundary.
    pub(crate) async fn stage_folder_copy(
        &self,
        source: Uuid,
        permit: &str,
    ) -> Result<Option<Uuid>, AccessError> {
        let (binding, expires) = verify(permit, &self.document_key)
            .filter(|(binding, _)| binding.source == source.to_string())
            .ok_or(AccessError::Unauthorized)?;
        let user = User::try_from(binding.caller.clone()).map_err(|_| AccessError::Unauthorized)?;
        let root = Uuid::parse_str(&binding.root).map_err(|_| AccessError::Unauthorized)?;
        let subject = self
            .active_profile(&user)
            .await?
            .ok_or(AccessError::Unauthorized)?;
        self.folder_receipt::<OwnerAccessLevel>(&user, root).await?;
        self.receipt::<OwnerAccessLevel>(&user, source).await?;
        crate::store::folder_copy::stage(&self.pool, &binding, subject, expires)
            .await
            .map_err(|_| AccessError::internal("private note staging unavailable"))
    }
}
