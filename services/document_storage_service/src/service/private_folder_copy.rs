//! Bounded private folder copy. The published tree never exists while bytes
//! are being copied. Abandoned work is reclaimed by a separate cleanup lane.

use std::{future::Future, sync::Arc, time::Duration};

use documents_hex::domain::{
    events::{DocumentCreatedMetadata, DocumentMacroEvent},
    private_file::{
        PrivateFileType, WrittenVersion,
        copy::{
            CopyObjectSource, NativeCopySource, PrivateCopyDestination, PrivateCopyObjects,
            PrivateCopySource, copy_object_key,
        },
    },
};
use entity_access::domain::models::{EntityAccessReceipt, OwnerAccessLevel};
use entity_mutation::{EntityMutationEffect, EntityMutationErrorCode};
use futures::future::BoxFuture;
use macro_event_broker::MacroEventBroker;
use macro_user_id::user_id::MacroUserIdStr;
use model::{document::DocumentMetadata, project::Project};
use model_owner::Owner;
use projects_hex::domain::duplicate::{
    MAX_PROJECT_DUPLICATE_ENTRIES,
    folders_only::{
        FolderSnapshot, PrivateFolderCopy, prepare_private_folders, private_copy_principal,
        publish_private_folders, unsupported_tree,
    },
};
use tokio::sync::Semaphore;
use uuid::Uuid;

pub(crate) mod cleanup;
#[cfg(test)]
mod test;

/// Separate ceilings for network work. Keep the upstream combined entry limit.
pub(crate) const MAX_FILES: usize = 8;
const MAX_COPY_BYTES: usize = 64 * 1024 * 1024;
const COPY_TIMEOUT: Duration = Duration::from_secs(45);

/// Raw primary snapshot; an unsupported file must not disappear from the plan.
#[derive(PartialEq, Eq)]
pub(crate) struct CopySnapshot {
    pub(crate) folders: Vec<FolderSnapshot>,
    pub(crate) files: Vec<Option<PrivateCopySource>>,
    pub(crate) notes: Vec<NativeCopySource>,
}

/// A validated plan and all staged destination receipts.
pub(crate) struct CopyPublication {
    pub(crate) id: Uuid,
    pub(crate) source_id: Uuid,
    pub(crate) snapshot: CopySnapshot,
    pub(crate) folders: Vec<FolderSnapshot>,
    pub(crate) destinations: Vec<PrivateCopyDestination>,
    pub(crate) native: Option<StagedNote>,
}

pub(crate) struct StagedNote {
    pub(crate) destination: Uuid,
    pub(crate) ticket: Uuid,
}

/// Ask the private room service to stage a new room. The caller cannot read
/// the source state or the new seed, only a short-lived install ticket.
pub(crate) trait StageNativeCopy: Send + Sync {
    fn stage<'a>(
        &'a self,
        owner: &'a MacroUserIdStr<'static>,
        root: Uuid,
        source: &'a NativeCopySource,
        destination: Uuid,
        copy: Uuid,
    ) -> BoxFuture<'a, anyhow::Result<Option<Uuid>>>;
}

pub(crate) struct PublishedCopy {
    pub(crate) folders: Vec<Project>,
    pub(crate) documents: Vec<DocumentMetadata>,
}

/// Persistence must guard the journal and publish the entire tree atomically.
pub(crate) trait PrivateFolderCopyRepo: Send + Sync {
    fn snapshot(
        &self,
        source: Uuid,
        owner: &MacroUserIdStr<'_>,
    ) -> impl Future<Output = anyhow::Result<CopySnapshot>> + Send;

    fn reserve_version(
        &self,
        kind: PrivateFileType,
    ) -> impl Future<Output = anyhow::Result<i64>> + Send;

    fn record_intent(
        &self,
        copy: Uuid,
        key: &str,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;

    fn record_written(
        &self,
        copy: Uuid,
        version: &WrittenVersion,
    ) -> impl Future<Output = anyhow::Result<()>> + Send;

    /// Return `None` if the source changed or staging is no longer valid.
    fn publish(
        &self,
        owner: &MacroUserIdStr<'static>,
        publication: CopyPublication,
    ) -> impl Future<Output = anyhow::Result<Option<PublishedCopy>>> + Send;
}

/// Check the current recipient account, root ownership, and every file read.
pub(crate) trait PrivateCopyAccess: Send + Sync {
    fn check(
        &self,
        owner: &MacroUserIdStr<'static>,
        source: Uuid,
        files: &[&PrivateCopySource],
    ) -> impl Future<Output = Result<(), EntityMutationErrorCode>> + Send;
}

/// Private policy over the storage ports; no hosted duplication fallback.
pub(crate) struct BinaryFolderCopy<R, O, A, B> {
    repo: R,
    objects: O,
    access: A,
    broker: B,
    lane: Semaphore,
    native: Option<Arc<dyn StageNativeCopy>>,
}

impl<R, O, A, B> BinaryFolderCopy<R, O, A, B> {
    pub(crate) fn new(repo: R, objects: O, access: A, broker: B) -> Self {
        Self {
            repo,
            objects,
            access,
            broker,
            lane: Semaphore::new(1),
            native: None,
        }
    }

    pub(crate) fn with_optional_native(mut self, native: Option<Arc<dyn StageNativeCopy>>) -> Self {
        self.native = native;
        self
    }
}

fn internal(error: anyhow::Error) -> EntityMutationErrorCode {
    EntityMutationErrorCode::internal(rootcause::report!(error))
}

impl<R: PrivateFolderCopyRepo, O: PrivateCopyObjects, A: PrivateCopyAccess, B: MacroEventBroker>
    PrivateFolderCopy for BinaryFolderCopy<R, O, A, B>
{
    fn copy(
        &self,
        receipt: EntityAccessReceipt<OwnerAccessLevel>,
        name: Option<String>,
    ) -> BoxFuture<'_, Result<Vec<EntityMutationEffect>, EntityMutationErrorCode>> {
        Box::pin(async move {
            let (owner, source) = private_copy_principal(&receipt)?;
            let _lane = self.lane.try_acquire().map_err(|_| {
                EntityMutationErrorCode::conflict(rootcause::report!(
                    "private copy is busy".to_owned()
                ))
            })?;
            tokio::time::timeout(COPY_TIMEOUT, self.copy_tree(owner, source, name))
                .await
                .map_err(|error| EntityMutationErrorCode::internal(rootcause::report!(error)))?
        })
    }
}

impl<R: PrivateFolderCopyRepo, O: PrivateCopyObjects, A: PrivateCopyAccess, B: MacroEventBroker>
    BinaryFolderCopy<R, O, A, B>
{
    #[tracing::instrument(name = "private_drive_copy", skip_all, fields(project.source_id = %source, copy_id = tracing::field::Empty), err(Debug))]
    async fn copy_tree(
        &self,
        owner: &MacroUserIdStr<'static>,
        source: Uuid,
        name: Option<String>,
    ) -> Result<Vec<EntityMutationEffect>, EntityMutationErrorCode> {
        let snapshot = self.repo.snapshot(source, owner).await.map_err(internal)?;
        let folders = prepare_private_folders(owner, source, snapshot.folders.clone(), name)?;
        let contents = snapshot.files.len() + snapshot.notes.len();
        if contents > MAX_FILES
            || folders.len() + contents > MAX_PROJECT_DUPLICATE_ENTRIES + 1
            || snapshot.notes.len() > 1
        {
            return Err(unsupported_tree());
        }
        let files: Vec<_> = snapshot
            .files
            .iter()
            .map(Option::as_ref)
            .collect::<Option<_>>()
            .ok_or_else(unsupported_tree)?;
        self.access.check(owner, source, &files).await?;

        let copy_id = macro_uuid::generate_uuid_v7();
        tracing::Span::current().record("copy_id", tracing::field::display(copy_id));
        let native = if let Some(note) = snapshot.notes.first() {
            let stage = self.native.as_ref().ok_or_else(unsupported_tree)?;
            let destination = macro_uuid::generate_uuid_v7();
            let ticket = stage
                .stage(owner, source, note, destination, copy_id)
                .await
                .map_err(internal)?
                .ok_or_else(unsupported_tree)?;
            Some(StagedNote {
                destination,
                ticket,
            })
        } else {
            None
        };
        let mut destination_files = Vec::with_capacity(files.len());
        let mut budget = MAX_COPY_BYTES;
        let destination_owner = Owner::User(owner.clone());
        for file in &files {
            let id = macro_uuid::generate_uuid_v7();
            let revision = self
                .repo
                .reserve_version(file.kind)
                .await
                .map_err(internal)?;
            let (original, preview) = file.objects(&destination_owner);
            let key = copy_object_key(&destination_owner, id, revision, false);
            let original = self
                .stage_object(copy_id, key, original, &mut budget)
                .await?;
            let preview = if let Some(preview) = preview {
                let key = copy_object_key(&destination_owner, id, revision, true);
                Some(
                    self.stage_object(copy_id, key, preview, &mut budget)
                        .await?,
                )
            } else {
                None
            };
            destination_files.push(PrivateCopyDestination {
                id,
                revision,
                original,
                preview,
            });
        }

        // Do not deliver content to a principal whose access changed during
        // object I/O. The only recipient is the same owner at a fresh root.
        self.access.check(owner, source, &files).await?;
        let Some(published) = self
            .repo
            .publish(
                owner,
                CopyPublication {
                    id: copy_id,
                    source_id: source,
                    snapshot,
                    folders,
                    destinations: destination_files,
                    native,
                },
            )
            .await
            .map_err(internal)?
        else {
            return Err(EntityMutationErrorCode::conflict(rootcause::report!(
                "private copy source or staging changed".to_owned()
            )));
        };
        let effects = publish_private_folders(&self.broker, &published.folders)?;
        for document in published.documents {
            let event = DocumentMacroEvent::created(
                document.document_id.clone(),
                DocumentCreatedMetadata {
                    document_id: document.document_id,
                    owner: document.owner,
                    actor: None,
                    on_behalf_of: None,
                    document_name: document.document_name,
                    file_type: document
                        .file_type
                        .as_deref()
                        .and_then(|kind| kind.parse().ok()),
                    project_id: document.project_id,
                    sub_type: None,
                    created_at: document.created_at,
                },
            );
            let _ = self.broker.send_event(&event).inspect_err(|error| {
                tracing::error!(?error, "failed to publish copied document event");
            });
        }
        Ok(effects)
    }

    #[tracing::instrument(name = "private_drive_copy.stage", skip_all, fields(%copy_id), err(Debug))]
    async fn stage_object(
        &self,
        copy_id: Uuid,
        key: String,
        mut source: CopyObjectSource<'_>,
        budget: &mut usize,
    ) -> Result<WrittenVersion, EntityMutationErrorCode> {
        source.max_bytes = source.max_bytes.min(*budget);
        let media_type = source.media_type;
        let bytes = self.objects.read_for_copy(source).await.map_err(internal)?;
        *budget = budget
            .checked_sub(bytes.len())
            .ok_or_else(unsupported_tree)?;
        self.repo
            .record_intent(copy_id, &key)
            .await
            .map_err(internal)?;
        let destination = self
            .objects
            .write_for_copy(copy_id, key, media_type, bytes)
            .await
            .map_err(internal)?;
        self.repo
            .record_written(copy_id, &destination)
            .await
            .map_err(internal)?;
        Ok(destination)
    }
}
