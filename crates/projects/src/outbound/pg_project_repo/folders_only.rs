use std::collections::HashMap;

use entity_registry::BotFacts;
use macro_user_id::user_id::MacroUserIdStr;
use model::project::Project;
use model_owner::Owner;
use models_permissions::share_permission::{LinkShareState, SharePermissionV2};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use super::{PgProjectRepo, create};
use crate::domain::{
    duplicate::folders_only::{FolderOnlyCopyRepo, FolderSnapshot},
    models::{CreateProjectArgs, ProjectError},
};

impl<B: BotFacts + 'static> FolderOnlyCopyRepo for PgProjectRepo<B> {
    async fn folder_snapshot(
        &self,
        source: Uuid,
        limit: usize,
    ) -> Result<Vec<FolderSnapshot>, ProjectError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(tx.as_mut())
            .await?;
        let folders = self.folder_snapshot_in(&mut tx, source, limit).await?;
        tx.commit().await?;
        Ok(folders)
    }

    #[tracing::instrument(name = "project.insert_folder_copy", skip_all, fields(folders = folders.len() as i64), err)]
    async fn insert_folder_copy(
        &self,
        owner: &MacroUserIdStr<'static>,
        folders: Vec<FolderSnapshot>,
    ) -> Result<Vec<Project>, ProjectError> {
        let mut tx = self.pool.begin().await?;
        sqlx::query!("SET LOCAL statement_timeout = '5s'")
            .execute(tx.as_mut())
            .await?;
        let (_, inserted) = self.insert_folders_in(&mut tx, owner, folders).await?;
        tx.commit().await?;
        Ok(inserted)
    }
}

impl<B: BotFacts + 'static> PgProjectRepo<B> {
    /// Read a bounded tree in a caller-owned primary transaction.
    pub async fn folder_snapshot_in(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        source: Uuid,
        limit: usize,
    ) -> Result<Vec<FolderSnapshot>, ProjectError> {
        let limit = i64::try_from(limit)
            .map_err(|_| ProjectError::BadRequest("invalid folder limit".into()))?;
        Ok(sqlx::query_file_as!(
            FolderSnapshot,
            "src/outbound/pg_project_repo/folders_only.sql",
            source.to_string(),
            limit,
        )
        .fetch_all(tx.as_mut())
        .await?)
    }

    /// Lock the observed folders against moves, ownership changes and trash
    /// while the copy publishes. The next snapshot checks their actual state.
    pub async fn lock_copy_source_folders(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        ids: &[String],
    ) -> Result<(), ProjectError> {
        sqlx::query!(
            r#"SELECT id FROM "Project" WHERE id = ANY($1) ORDER BY id FOR UPDATE NOWAIT"#,
            ids,
        )
        .fetch_all(tx.as_mut())
        .await?;
        Ok(())
    }

    /// Insert a validated parent-first copy with fresh owner grants and no
    /// link access. The caller commits the whole tree with its contents.
    pub async fn insert_folders_in(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        owner: &MacroUserIdStr<'static>,
        folders: Vec<FolderSnapshot>,
    ) -> Result<(HashMap<String, String>, Vec<Project>), ProjectError> {
        let owner = Owner::User(owner.clone());
        let mut copy_ids = HashMap::with_capacity(folders.len());
        let mut inserted = Vec::with_capacity(folders.len());

        // Every parent below is newly inserted and private to the same owner.
        // Normal parent creation's inherited-grant propagation would add no
        // grants here. Do not call it or any other post-commit write.
        for folder in folders {
            let parent_id = if folder.depth == 0 {
                None
            } else {
                Some(
                    folder
                        .parent_id
                        .and_then(|id| copy_ids.get(&id).cloned())
                        .ok_or_else(|| {
                            ProjectError::BadRequest("invalid folder hierarchy".into())
                        })?,
                )
            };
            let project = create::create_project(
                tx,
                &self.registrar,
                &CreateProjectArgs {
                    owner: owner.clone(),
                    name: folder.name,
                    parent_id,
                    share_permission: SharePermissionV2::from_link_share_state(LinkShareState::Off),
                    updated_at: None,
                },
            )
            .await?;
            copy_ids.insert(folder.id, project.id.clone());
            inserted.push(project);
        }

        Ok((copy_ids, inserted))
    }
}
