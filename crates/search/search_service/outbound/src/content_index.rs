//! OpenSearch behind the content source of unified search.

use opensearch_client::OpensearchClient;
use opensearch_client::error::OpensearchClientError;
use opensearch_types::search::model::SearchHit;
use opensearch_types::search::unified::UnifiedSearchArgs;
use search_cursor_types::SearchCursorOption;
use search_service_core::content::ContentIndex;

/// The unified OpenSearch query, borrowed from the service's client. Without
/// one (self-hosted PostgreSQL search) every query fails.
pub struct OpensearchContentIndex<'a>(pub Option<&'a OpensearchClient>);

impl ContentIndex for OpensearchContentIndex<'_> {
    type Error = OpensearchClientError;

    async fn search_unified(
        &self,
        args: UnifiedSearchArgs,
    ) -> Result<(Vec<SearchHit>, SearchCursorOption), OpensearchClientError> {
        match self.0 {
            Some(client) => client.search_unified(args).await,
            None => Err(OpensearchClientError::ValidationFailed {
                details: "full-text search requires OpenSearch".to_owned(),
            }),
        }
    }
}
