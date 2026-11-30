//! PostgreSQL staging and atomic publication for private folder copies.

use std::{collections::HashMap, sync::Arc};

use anyhow::{Context, ensure};
use documents_hex::{
    domain::private_file::{
        PrivateFileType, WrittenVersion,
        copy::{NativeCopySource, PrivateCopyEntry, PrivateCopySource},
    },
    outbound::pg_document_repo::{PgDocumentRepo, PrivateFileStore},
};
use entity_access::domain::{
    models::{OwnerAccessLevel, ViewAccessLevel},
    ports::EntityAccessService,
};
use entity_mutation::EntityMutationErrorCode;
use entity_registry::BotFacts;
use futures::future::BoxFuture;
use macro_sync_service_jwt::folder_copy::{CopyBinding, issue};
use macro_user_id::user_id::MacroUserIdStr;
use model_entity::EntityType;
use projects_hex::{
    domain::duplicate::{MAX_PROJECT_DUPLICATE_ENTRIES, folders_only::unsupported_tree},
    outbound::PgProjectRepo,
};
use sqlx::{PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::service::private_folder_copy::{
    CopyPublication, CopySnapshot, MAX_FILES, PrivateCopyAccess, PrivateFolderCopyRepo,
    PublishedCopy, StageNativeCopy,
    cleanup::{CopyCleanupQueue, StagedObject},
};

#[cfg(test)]
mod test;

#[derive(Clone)]
pub(crate) struct PgPrivateFolderCopy<B> {
    pool: PgPool,
    projects: PgProjectRepo<B>,
    documents: PgDocumentRepo<B>,
    store: PrivateFileStore,
}

impl<B: BotFacts + 'static> PgPrivateFolderCopy<B> {
    pub(crate) fn new(
        pool: PgPool,
        projects: PgProjectRepo<B>,
        documents: PgDocumentRepo<B>,
        store: PrivateFileStore,
    ) -> Self {
        Self {
            pool,
            projects,
            documents,
            store,
        }
    }

    async fn load_snapshot(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        source: Uuid,
        owner: &MacroUserIdStr<'_>,
    ) -> anyhow::Result<CopySnapshot> {
        let mut folders = self
            .projects
            .folder_snapshot_in(tx, source, MAX_PROJECT_DUPLICATE_ENTRIES + 2)
            .await?;
        folders.sort_unstable_by(|a, b| (a.depth, &a.id).cmp(&(b.depth, &b.id)));
        let ids: Vec<_> = folders
            .iter()
            .filter(|folder| folder.has_documents)
            .map(|folder| folder.id.clone())
            .collect();
        let entries = if ids.is_empty() {
            Vec::new()
        } else {
            self.documents
                .private_copy_sources(tx, &ids, owner, &self.store, (MAX_FILES + 1) as i64)
                .await?
        };
        let (mut files, mut notes) = (Vec::new(), Vec::new());
        for entry in entries {
            match entry {
                Some(PrivateCopyEntry::Binary(file)) => files.push(Some(file)),
                Some(PrivateCopyEntry::Native(note)) => notes.push(note),
                None => files.push(None),
            }
        }
        files.sort_unstable_by_key(|file| file.as_ref().map(|file| file.id));
        notes.sort_unstable_by_key(|note| note.id);
        Ok(CopySnapshot {
            folders,
            files,
            notes,
        })
    }

    async fn human_recipient(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        owner: &MacroUserIdStr<'_>,
    ) -> sqlx::Result<bool> {
        Ok(sqlx::query_scalar!(
            r#"SELECT id FROM "User" WHERE id = $1 AND "isAgent" IS FALSE"#,
            owner.as_ref(),
        )
        .fetch_optional(tx.as_mut())
        .await?
        .is_some())
    }

    async fn retire_intents(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        plan: &CopyPublication,
    ) -> anyhow::Result<bool> {
        // A claimed, missing, expired, or unconfirmed object invalidates the
        // entire publish, even if all of the bytes previously existed.
        let retired: HashMap<_, _> = sqlx::query!(
            r#"DELETE FROM private_drive_copy_objects
               WHERE copy_id = $1 AND store_origin = $2 AND bucket = $3
                 AND version_id IS NOT NULL AND attempt = 0 AND available_at > clock_timestamp()
               RETURNING object_key, version_id AS "version_id!""#,
            plan.id,
            self.store.origin,
            self.store.bucket,
        )
        .fetch_all(tx.as_mut())
        .await?
        .into_iter()
        .map(|row| (row.object_key, row.version_id))
        .collect();
        let expected: HashMap<_, _> = plan
            .destinations
            .iter()
            .flat_map(|file| std::iter::once(&file.original).chain(file.preview.iter()))
            .map(|object| (object.key.clone(), object.version_id.clone()))
            .collect();
        Ok(retired == expected)
    }
}

impl<B: BotFacts + 'static> PrivateFolderCopyRepo for PgPrivateFolderCopy<B> {
    #[tracing::instrument(name = "private_drive_copy.snapshot", skip_all, fields(project.source_id = %source), err)]
    async fn snapshot(
        &self,
        source: Uuid,
        owner: &MacroUserIdStr<'_>,
    ) -> anyhow::Result<CopySnapshot> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            .execute(tx.as_mut())
            .await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(tx.as_mut())
            .await?;
        ensure!(
            self.human_recipient(&mut tx, owner).await?,
            "private Drive copy requires a human recipient"
        );
        let snapshot = self.load_snapshot(&mut tx, source, owner).await?;
        tx.commit().await?;
        Ok(snapshot)
    }

    async fn reserve_version(&self, kind: PrivateFileType) -> anyhow::Result<i64> {
        Ok(self.documents.reserve_private_copy_version(kind).await?)
    }

    async fn record_intent(&self, copy: Uuid, key: &str) -> anyhow::Result<()> {
        sqlx::query!(
            r#"INSERT INTO private_drive_copy_objects
                   (copy_id, object_key, store_origin, bucket, available_at)
               VALUES ($1, $2, $3, $4, now() + interval '2 minutes')"#,
            copy,
            key,
            self.store.origin,
            self.store.bucket,
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    async fn record_written(&self, copy: Uuid, version: &WrittenVersion) -> anyhow::Result<()> {
        let result = sqlx::query!(
            r#"UPDATE private_drive_copy_objects SET version_id = $3
               WHERE copy_id = $1 AND object_key = $2 AND version_id IS NULL
                 AND attempt = 0 AND available_at > clock_timestamp()"#,
            copy,
            version.key,
            version.version_id,
        )
        .execute(&self.pool)
        .await?;
        ensure!(
            result.rows_affected() == 1,
            "private Drive copy intent expired"
        );
        Ok(())
    }

    #[tracing::instrument(name = "private_drive_copy.publish", skip_all, fields(copy_id = %plan.id), err)]
    async fn publish(
        &self,
        owner: &MacroUserIdStr<'static>,
        plan: CopyPublication,
    ) -> anyhow::Result<Option<PublishedCopy>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(tx.as_mut())
            .await?;
        // The recipient is the requesting human owner, not the source
        // parent's grantees or an agent account with a session.
        if !self.human_recipient(&mut tx, owner).await? {
            return Ok(None);
        }
        if plan.native.is_some() {
            entity_access_db_utils::team_share::acquire_guard(&mut tx).await?;
        }
        let folders: Vec<_> = plan
            .snapshot
            .folders
            .iter()
            .map(|folder| folder.id.clone())
            .collect();
        let mut files: Vec<_> = plan
            .snapshot
            .files
            .iter()
            .flatten()
            .map(|file| file.id.to_string())
            .collect();
        files.extend(plan.snapshot.notes.iter().map(|note| note.id.to_string()));
        self.projects
            .lock_copy_source_folders(&mut tx, &folders)
            .await?;
        self.documents
            .lock_private_copy_sources(&mut tx, &files)
            .await?;
        let current = self.load_snapshot(&mut tx, plan.source_id, owner).await?;
        if current != plan.snapshot || !self.retire_intents(&mut tx, &plan).await? {
            return Ok(None);
        }
        ensure!(
            plan.snapshot.files.len() == plan.destinations.len()
                && plan.snapshot.notes.len() == usize::from(plan.native.is_some()),
            "incomplete private Drive copy plan"
        );
        let (ids, folders) = self
            .projects
            .insert_folders_in(&mut tx, owner, plan.folders)
            .await?;
        let mut documents = Vec::with_capacity(files.len());
        for (file, destination) in plan.snapshot.files.iter().flatten().zip(plan.destinations) {
            let target = ids
                .get(&file.project_id)
                .context("source folder not in copy plan")?;
            documents.push(
                self.documents
                    .insert_private_copy(
                        &mut tx,
                        owner,
                        Uuid::parse_str(target)?,
                        &self.store,
                        file,
                        destination,
                    )
                    .await?,
            );
        }
        if let (Some(note), Some(staged)) = (plan.snapshot.notes.first(), plan.native) {
            let target = ids
                .get(&note.project_id)
                .context("note's folder not in copy plan")?;
            let metadata = self
                .documents
                .insert_private_note_copy(
                    &mut tx,
                    owner,
                    Uuid::parse_str(target)?,
                    note,
                    staged.destination,
                )
                .await?;
            let installed = sqlx::query_scalar!(
                r#"SELECT workspace_sync.install_folder_copy_room($1,$2,$3,$4,$5,$6) AS "installed!""#,
                staged.ticket, plan.id, owner.as_ref(), plan.source_id, note.id, staged.destination,
            ).fetch_one(tx.as_mut()).await?;
            if !installed {
                return Ok(None);
            }
            documents.push(metadata);
        }
        tx.commit().await?;
        Ok(Some(PublishedCopy { folders, documents }))
    }
}

pub(crate) struct RoomCopyStager {
    pub(crate) client: sync_service_client::FolderCopyClient,
    pub(crate) key: String,
}

impl StageNativeCopy for RoomCopyStager {
    #[tracing::instrument(name = "private_drive_copy.stage_note", skip_all, fields(copy_id = %copy, document.id = %source.id), err)]
    fn stage<'a>(
        &'a self,
        owner: &'a MacroUserIdStr<'static>,
        root: Uuid,
        source: &'a NativeCopySource,
        destination: Uuid,
        copy: Uuid,
    ) -> BoxFuture<'a, anyhow::Result<Option<Uuid>>> {
        Box::pin(async move {
            let permit = issue(
                CopyBinding {
                    caller: owner.to_string(),
                    root: root.to_string(),
                    source: source.id.to_string(),
                    source_folder: source.project_id.clone(),
                    destination: destination.to_string(),
                    copy: copy.to_string(),
                },
                &self.key,
            )
            .context("could not issue the private room copy permit")?;
            let mut trace_headers = reqwest::header::HeaderMap::new();
            macro_tower_layers::inject_trace_headers(&mut trace_headers);
            self.client
                .stage_folder_copy(source.id, &permit, trace_headers)
                .await
        })
    }
}

pub(crate) struct EntityPrivateCopyAccess<A>(pub(crate) Arc<A>);

impl<A: EntityAccessService> PrivateCopyAccess for EntityPrivateCopyAccess<A> {
    async fn check(
        &self,
        owner: &MacroUserIdStr<'static>,
        source: Uuid,
        files: &[&PrivateCopySource],
    ) -> Result<(), EntityMutationErrorCode> {
        self.0
            .generate_entity_access_receipt::<OwnerAccessLevel>(
                owner,
                None,
                &source.to_string(),
                EntityType::Project,
            )
            .await
            .map_err(|error| EntityMutationErrorCode::forbidden(rootcause::report!(error)))?;
        for file in files {
            self.0
                .generate_entity_access_receipt::<ViewAccessLevel>(
                    owner,
                    None,
                    &file.id.to_string(),
                    EntityType::Document,
                )
                .await
                .map_err(|_| unsupported_tree())?;
        }
        Ok(())
    }
}

impl<B: BotFacts + 'static> CopyCleanupQueue for PgPrivateFolderCopy<B> {
    async fn claim(&self) -> anyhow::Result<Option<StagedObject>> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(tx.as_mut())
            .await?;
        let job = sqlx::query_file_as!(
            StagedObject,
            "src/outbound/private_folder_copy/claim.sql",
            self.store.origin,
            self.store.bucket,
        )
        .fetch_optional(tx.as_mut())
        .await?;
        tx.commit().await?;
        Ok(job)
    }

    async fn remember(&self, job: &StagedObject, version: &WrittenVersion) -> anyhow::Result<()> {
        ensure!(
            job.object_key == version.key,
            "unrelated object is not private copy cleanup work"
        );
        let result = sqlx::query!(
            r#"UPDATE private_drive_copy_objects SET version_id = $4
               WHERE copy_id = $1 AND object_key = $2 AND attempt = $3 AND version_id IS NULL"#,
            job.copy_id,
            job.object_key,
            job.attempt,
            version.version_id,
        )
        .execute(&self.pool)
        .await?;
        ensure!(
            result.rows_affected() == 1,
            "private Drive copy cleanup lease expired"
        );
        Ok(())
    }

    async fn acknowledge(&self, job: &StagedObject) -> anyhow::Result<()> {
        sqlx::query!(
            r#"DELETE FROM private_drive_copy_objects
               WHERE copy_id = $1 AND object_key = $2 AND attempt = $3 AND version_id IS NOT NULL"#,
            job.copy_id,
            job.object_key,
            job.attempt,
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }
}
