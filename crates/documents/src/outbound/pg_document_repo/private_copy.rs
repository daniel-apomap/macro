use std::str::FromStr;

use entity_registry::BotFacts;
use macro_user_id::user_id::MacroUserIdStr;
use model::document::{DocumentMetadata, FileType};
use model_owner::Owner;
use models_permissions::share_permission::{InitialLinkShare, LinkShareState, SharePermissionV2};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use super::{PgDocumentRepo, PrivateFileStore, create, private_file::record_private_publication};
use crate::domain::{
    models::{CreateDocumentRepoArgs, EMPTY_SHA256, NewDocument},
    private_file::{
        PrivateFileType,
        copy::{NativeCopySource, PrivateCopyDestination, PrivateCopyEntry, PrivateCopySource},
    },
};

impl<B: BotFacts + 'static> PgDocumentRepo<B> {
    /// Classify every filed document by its publication evidence. A native
    /// candidate still needs a checked seed; unsupported rows appear as `None`.
    pub async fn private_copy_sources(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        folders: &[String],
        owner: &MacroUserIdStr<'_>,
        store: &PrivateFileStore,
        limit: i64,
    ) -> anyhow::Result<Vec<Option<PrivateCopyEntry>>> {
        Ok(sqlx::query_file!(
            "src/outbound/pg_document_repo/private_copy_sources.sql",
            folders,
            owner.as_ref(),
            store.origin,
            store.bucket,
            limit,
        )
        .fetch_all(tx.as_mut())
        .await?
        .into_iter()
        .map(|row| {
            let id = Uuid::parse_str(&row.id).ok()?;
            if row.native_candidate {
                return Some(PrivateCopyEntry::Native(NativeCopySource {
                    id,
                    project_id: row.project_id,
                    name: row.name,
                }));
            }
            let kind = PrivateFileType::from_file_type(FileType::from_str(&row.file_type?).ok())?;
            Some(PrivateCopyEntry::Binary(PrivateCopySource {
                id,
                project_id: row.project_id,
                name: row.name,
                kind,
                revision: row.document_version?,
                sha: row.sha?,
                original_version: row.original_version?,
                preview_version: row.preview_version,
            }))
        })
        .collect())
    }

    /// Leave the destination pending until room installation in this same
    /// transaction. A stored room is required before the caller commits.
    pub async fn insert_private_note_copy(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        owner: &MacroUserIdStr<'static>,
        project_id: Uuid,
        source: &NativeCopySource,
        destination: Uuid,
    ) -> anyhow::Result<DocumentMetadata> {
        let share = SharePermissionV2::from_link_share_state(LinkShareState::Off);
        Ok(create::insert_new_document(
            tx,
            &self.registrar,
            CreateDocumentRepoArgs {
                owner: Owner::User(owner.clone()),
                document: NewDocument {
                    id: Some(destination),
                    sha: EMPTY_SHA256.into(),
                    document_name: source.name.clone(),
                    file_type: Some(FileType::Md),
                    project_id: Some(project_id),
                    team_id: None,
                    share_with_team: false,
                    created_at: None,
                    updated_at: None,
                    sub_type: None,
                    skip_history: false,
                    initial_link_share: InitialLinkShare::Exact(LinkShareState::Off),
                },
            },
            &share,
        )
        .await?)
    }

    /// Order publication against deletion, moves, and ownership changes.
    pub async fn lock_private_copy_sources(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        ids: &[String],
    ) -> sqlx::Result<()> {
        sqlx::query!(
            r#"SELECT id FROM "Document" WHERE id = ANY($1) ORDER BY id FOR UPDATE NOWAIT"#,
            ids,
        )
        .fetch_all(tx.as_mut())
        .await?;
        Ok(())
    }

    /// Reserve a version ID without creating any visible document or holding
    /// a transaction over an object request. Sequence gaps are harmless.
    pub async fn reserve_private_copy_version(&self, kind: PrivateFileType) -> sqlx::Result<i64> {
        sqlx::query_scalar!(
            r#"SELECT nextval(CASE WHEN $1 THEN pg_get_serial_sequence('"DocumentBom"', 'id')
                 ELSE pg_get_serial_sequence('"DocumentInstance"', 'id') END::regclass) AS "version!""#,
            kind == PrivateFileType::Docx,
        )
        .fetch_one(&self.pool)
        .await
    }

    /// Use the ordinary document creation and owner-grant transaction with the
    /// pre-reserved version. Publish the exact copy receipt with readiness.
    pub async fn insert_private_copy(
        &self,
        tx: &mut Transaction<'_, Postgres>,
        owner: &MacroUserIdStr<'static>,
        project_id: Uuid,
        store: &PrivateFileStore,
        source: &PrivateCopySource,
        destination: PrivateCopyDestination,
    ) -> anyhow::Result<DocumentMetadata> {
        let args = CreateDocumentRepoArgs {
            owner: Owner::User(owner.clone()),
            document: NewDocument {
                id: Some(destination.id),
                sha: source.sha.clone(),
                document_name: source.name.clone(),
                file_type: Some(source.kind.file_type()),
                project_id: Some(project_id),
                team_id: None,
                share_with_team: false,
                created_at: None,
                updated_at: None,
                sub_type: None,
                skip_history: false,
                initial_link_share: InitialLinkShare::Exact(LinkShareState::Off),
            },
        };
        let share = SharePermissionV2::from_link_share_state(LinkShareState::Off);
        let metadata = create::insert_document_with_version(
            tx,
            &self.registrar,
            args,
            &share,
            Some(destination.revision),
        )
        .await?;
        let receipt = super::private_file::ReceiptTarget {
            store: store.clone(),
            user_id: owner.as_ref().to_owned(),
            file_type: source.kind.file_type().as_str(),
            revision: destination.revision,
            sha: source.sha.clone(),
            enqueue_search_text: self
                .private_file_publication
                .as_ref()
                .is_some_and(|profile| profile.indexes(source.kind)),
        };
        record_private_publication(
            tx,
            &metadata.document_id,
            Some(&receipt),
            &destination.original,
            destination.preview.as_ref(),
            Some(source.kind.location()),
        )
        .await?;
        Ok(metadata)
    }
}
