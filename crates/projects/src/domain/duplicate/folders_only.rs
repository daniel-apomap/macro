//! Copy the names and hierarchy of one wholly owned, live folder-only tree.

use std::future::Future;

use entity_access::domain::models::{EntityAccessReceipt, OwnerAccessLevel};
use entity_mutation::{EntityMutationEffect, EntityMutationErrorCode};
use futures::future::BoxFuture;
use macro_event_broker::MacroEventBroker;
use macro_user_id::user_id::MacroUserIdStr;
use model::project::Project;
use model_entity::EntityType;
use rootcause::report;
use uuid::Uuid;

use super::MAX_PROJECT_DUPLICATE_ENTRIES;
use crate::domain::{
    events::{ProjectCreatedMetadata, ProjectMacroEvent},
    models::ProjectError,
    service::validate_project_name,
};

/// Folder metadata from a single bounded source snapshot.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct FolderSnapshot {
    /// Source folder ID.
    pub id: String,
    /// Source parent ID.
    pub parent_id: Option<String>,
    /// Display name at read time.
    pub name: String,
    /// Recorded owner principal.
    pub owner: String,
    /// Distance from the root being copied.
    pub depth: i32,
    /// An archive upload has not finished yet.
    pub pending: bool,
    /// The folder contains a document (including one still filed in Trash).
    pub has_documents: bool,
    /// The folder contains an item or link other than a document.
    pub has_other_items: bool,
}

/// Snapshot source metadata and store a folder-only copy atomically.
pub trait FolderOnlyCopyRepo: Send + Sync {
    /// Read a live source tree, including the root, in one snapshot.
    fn folder_snapshot(
        &self,
        source: Uuid,
        limit: usize,
    ) -> impl Future<Output = Result<Vec<FolderSnapshot>, ProjectError>> + Send;

    /// Insert the validated parent-first copy at the top level and give only
    /// the requesting owner access. Commit every folder or none.
    fn insert_folder_copy(
        &self,
        owner: &MacroUserIdStr<'static>,
        folders: Vec<FolderSnapshot>,
    ) -> impl Future<Output = Result<Vec<Project>, ProjectError>> + Send;
}

/// Owner-only copy for the private profile. No hosted purge fallback.
pub trait PrivateFolderCopy: Send + Sync {
    /// Duplicate the checked tree under the caller's ownership.
    fn copy(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
        name: Option<String>,
    ) -> BoxFuture<'_, Result<Vec<EntityMutationEffect>, EntityMutationErrorCode>>;
}

/// Folder-only policy over an atomic repository.
pub struct FolderOnlyCopyService<R, B> {
    repo: R,
    broker: B,
}

impl<R, B> FolderOnlyCopyService<R, B> {
    /// Compose a primary repository and the ordinary project event broker.
    pub fn new(repo: R, broker: B) -> Self {
        Self { repo, broker }
    }
}

impl<R: FolderOnlyCopyRepo, B: MacroEventBroker> PrivateFolderCopy for FolderOnlyCopyService<R, B> {
    fn copy(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
        name: Option<String>,
    ) -> BoxFuture<'_, Result<Vec<EntityMutationEffect>, EntityMutationErrorCode>> {
        Box::pin(self.copy_owned_tree(receipt, name))
    }
}

impl<R: FolderOnlyCopyRepo, B: MacroEventBroker> FolderOnlyCopyService<R, B> {
    #[tracing::instrument(name = "project.duplicate_folders_only", skip_all, fields(project_id = %receipt.entity().entity_id), err(Debug))]
    async fn copy_owned_tree(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
        name: Option<String>,
    ) -> Result<Vec<EntityMutationEffect>, EntityMutationErrorCode> {
        let (owner, source) = private_copy_principal(&receipt)?;
        let max_folders = MAX_PROJECT_DUPLICATE_ENTRIES + 1; // includes the root
        let folders = self.repo.folder_snapshot(source, max_folders + 1).await?;
        if folders.iter().any(|folder| folder.has_documents) {
            return Err(unsupported_tree());
        }
        let folders = prepare_private_folders(owner, source, folders, name)?;
        let copies = self.repo.insert_folder_copy(owner, folders).await?;
        publish_private_folders(&self.broker, &copies)
    }
}

/// Resolve the principal and UUID shared by the private copy modes.
pub fn private_copy_principal(
    receipt: &EntityAccessReceipt<OwnerAccessLevel>,
) -> Result<(&MacroUserIdStr<'static>, Uuid), ProjectError> {
    let owner = receipt
        .get_authenticated_user()
        .map_err(|_| ProjectError::Unauthorized)?;
    if receipt.entity().entity_type != EntityType::Project {
        return Err(ProjectError::Unauthorized);
    }
    let source = Uuid::parse_str(&receipt.entity().entity_id)
        .map_err(|_| ProjectError::BadRequest("invalid folder ID".into()))?;
    Ok((owner, source))
}

/// Reject unsupported trees without describing individual nested items.
pub fn unsupported_tree() -> EntityMutationErrorCode {
    EntityMutationErrorCode::unsupported(report!(
        "only wholly owned, live trees with supported contents can be copied here".to_string()
    ))
}

/// Check the folder portion and return a parent-first copy plan.
pub fn prepare_private_folders(
    owner: &MacroUserIdStr<'_>,
    source: Uuid,
    mut folders: Vec<FolderSnapshot>,
    name: Option<String>,
) -> Result<Vec<FolderSnapshot>, EntityMutationErrorCode> {
    if folders.is_empty() {
        return Err(ProjectError::NotFound(source.to_string()).into());
    }
    if folders.len() > MAX_PROJECT_DUPLICATE_ENTRIES + 1
        || folders.iter().any(|folder| {
            folder.owner != owner.as_ref() || folder.pending || folder.has_other_items
        })
    {
        return Err(unsupported_tree());
    }
    folders.sort_unstable_by(|a, b| (a.depth, &a.id).cmp(&(b.depth, &b.id)));
    folders[0].name = name.unwrap_or_else(|| format!("{} copy", folders[0].name));
    for folder in &folders {
        validate_project_name(&folder.name)?;
    }
    Ok(folders)
}

/// Publish the ordinary folder events only after the entire copy commits.
pub fn publish_private_folders(
    broker: &impl MacroEventBroker,
    copies: &[Project],
) -> Result<Vec<EntityMutationEffect>, EntityMutationErrorCode> {
    let root = copies.first().ok_or_else(|| {
        EntityMutationErrorCode::internal(report!("folder copy inserted no root".to_string()))
    })?;
    for folder in copies {
        let event = ProjectMacroEvent::created(
            folder.id.clone(),
            ProjectCreatedMetadata {
                project_id: folder.id.clone(),
                owner: folder.user_id.clone(),
                name: folder.name.clone(),
                parent_project_id: folder.parent_id.clone(),
                created_at: folder.created_at,
            },
        );
        let _ = broker.send_event(&event).inspect_err(|error| {
            tracing::error!(?error, project_id = %folder.id, "failed to publish folder copy event");
        });
    }
    Ok(vec![EntityMutationEffect::updated(
        EntityType::Project.with_entity_string(root.id.clone()),
    )])
}

#[cfg(test)]
mod test;
