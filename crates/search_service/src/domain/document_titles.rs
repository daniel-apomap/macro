//! Bounded document title search over the viewer's current discovery grants.

use chrono::{DateTime, Utc};
use document_sub_type::DocumentSubType;
use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use rootcause::Report;
use std::future::Future;
use uuid::Uuid;

pub(crate) struct DocumentTitle {
    pub id: Uuid,
    pub name: String,
    pub owner: String,
    pub file_type: Option<String>,
    pub project_id: Option<String>,
    pub sub_type: Option<DocumentSubType>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

pub(crate) struct TitleQuery {
    pub terms: Vec<String>,
    pub excluded_terms: Vec<String>,
    pub case_sensitive: bool,
    pub ids: Vec<Uuid>,
    pub owners: Vec<String>,
    pub file_types: Vec<String>,
    pub sub_types: Vec<String>,
    pub excluded_sub_types: Vec<String>,
    pub is_email_attachment: Option<bool>,
}

impl TitleQuery {
    fn matches(&self, document: &DocumentTitle) -> bool {
        let sub_type = document.sub_type.map(|sub_type| sub_type.to_string());
        if (!self.ids.is_empty() && !self.ids.contains(&document.id))
            || (!self.owners.is_empty() && !self.owners.contains(&document.owner))
            || (!self.file_types.is_empty()
                && !document
                    .file_type
                    .as_ref()
                    .is_some_and(|kind| self.file_types.contains(kind)))
            || (!self.sub_types.is_empty()
                && !sub_type
                    .as_ref()
                    .is_some_and(|kind| self.sub_types.contains(kind)))
            || sub_type
                .as_ref()
                .is_some_and(|kind| self.excluded_sub_types.contains(kind))
        {
            return false;
        }

        let folded;
        let title = if self.case_sensitive {
            &document.name
        } else {
            folded = document.name.to_lowercase();
            &folded
        };
        self.terms.iter().all(|term| title.contains(term))
            && !self.excluded_terms.iter().any(|term| title.contains(term))
    }
}

#[derive(Default)]
pub(crate) struct TitlePage {
    pub documents: Vec<DocumentTitle>,
    pub next_after: Option<Uuid>,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum TitleSearchError {
    #[error("document title search access scope is too large")]
    ScopeTooLarge,
    #[error("document title search database read failed")]
    Database(Report),
}

pub(crate) trait DocumentTitleSource: Send + Sync {
    /// A fixed window of unique IDs from the viewer's live discovery grants.
    /// The page holds only uploaded, non-trashed documents. Its continuation
    /// can point past the last document (or advance even with no documents).
    fn window(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        after: Uuid,
        is_email_attachment: Option<bool>,
    ) -> impl Future<Output = Result<TitlePage, TitleSearchError>> + Send;
}

pub(crate) struct DocumentTitleSearch<S>(pub S);

impl<S: DocumentTitleSource> DocumentTitleSearch<S> {
    #[tracing::instrument(skip_all, fields(search.terms = query.terms.len() as i64), err)]
    pub(crate) async fn search(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        mut query: TitleQuery,
        after: Uuid,
        limit: usize,
    ) -> Result<TitlePage, TitleSearchError> {
        if !query.case_sensitive {
            for term in query.terms.iter_mut().chain(&mut query.excluded_terms) {
                *term = term.to_lowercase();
            }
        }

        let mut page = self
            .0
            .window(viewer, after, query.is_email_attachment)
            .await?;
        page.documents.retain(|document| query.matches(document));
        if page.documents.len() > limit {
            page.documents.truncate(limit);
            page.next_after = page.documents.last().map(|document| document.id);
        }
        Ok(page)
    }
}
