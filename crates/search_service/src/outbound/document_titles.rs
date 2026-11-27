//! Primary Postgres adapter for document title search.

use crate::domain::document_titles::{
    DocumentTitle, DocumentTitleSource, TitlePage, TitleSearchError,
};
use chrono::{DateTime, Utc};
use document_sub_type::DocumentSubType;
use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use sqlx::PgPool;
use uuid::Uuid;

const GRANT_WINDOW: usize = 256;
const MAX_SOURCES: i64 = 128;

pub(crate) struct PgDocumentTitleSource(pub PgPool);

impl DocumentTitleSource for PgDocumentTitleSource {
    #[tracing::instrument(skip_all, err)]
    async fn window(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        after: Uuid,
        is_email_attachment: Option<bool>,
    ) -> Result<TitlePage, TitleSearchError> {
        let read = async {
            let mut tx = self.0.begin().await?;
            sqlx::query!("SET LOCAL statement_timeout = '2s'")
                .execute(&mut *tx)
                .await?;
            let rows = sqlx::query_file!(
                "src/outbound/document_titles.sql",
                viewer.as_ref(),
                after,
                GRANT_WINDOW as i64 + 1,
                MAX_SOURCES,
                is_email_attachment,
            )
            .fetch_all(&mut *tx)
            .await?;
            tx.commit().await?;
            Ok::<_, sqlx::Error>(rows)
        };
        let rows = read.await.map_err(|error| {
            TitleSearchError::Database(rootcause::Report::new(error).into_dynamic())
        })?;
        if rows.first().is_some_and(|row| row.too_many_sources) {
            return Err(TitleSearchError::ScopeTooLarge);
        }
        let more_grants =
            rows.len() > GRANT_WINDOW || rows.first().is_some_and(|row| row.more_grants);
        let mut page = TitlePage::default();
        for row in rows.into_iter().take(GRANT_WINDOW) {
            if more_grants {
                page.next_after = row.id;
            }
            if let (Some(id), Some(name), Some(owner), Some(created), Some(updated)) =
                (row.id, row.name, row.owner, row.created_at, row.updated_at)
            {
                page.documents.push(DocumentTitle {
                    id,
                    name,
                    owner,
                    file_type: row.file_type,
                    project_id: row.project_id,
                    sub_type: row.sub_type,
                    created_at: DateTime::<Utc>::from_naive_utc_and_offset(created, Utc),
                    updated_at: DateTime::<Utc>::from_naive_utc_and_offset(updated, Utc),
                });
            }
        }
        Ok(page)
    }
}
