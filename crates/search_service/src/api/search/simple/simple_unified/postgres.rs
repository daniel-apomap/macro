//! Project the document-title slice into the two existing search responses.

use super::{
    DEFAULT_PAGE_SIZE, QueryClock, SearchError, SearchHandlerState, SearchPaginationParams,
    draw_search_allowance, draws_api_key_allowance, drop_wordless_terms, read_query, search_caller,
    split_search_terms, take_search_turn, time_zone, trimmed_query,
};
use crate::domain::document_titles::{TitlePage, TitleQuery, TitleSearchError};
use macro_authorization::MacroUserAuthentication;
use models_opensearch::SearchEntityType;
use models_search::document::{
    DocumentMetadata, DocumentSearchResponseItem, DocumentSearchResponseItemWithMetadata,
    DocumentSearchResult,
};
use models_search::unified::{
    SearchEntityFilters, UnifiedSearchRequest, UnifiedSearchResponse, UnifiedSearchResponseItem,
};
use models_search::{
    Highlight, MatchType, SearchHighlight, SearchOn, SimpleSearchResponse, SimpleSearchResponseItem,
};
use uuid::Uuid;

const MAX_QUERY_BYTES: usize = 512;
const MAX_FILTER_VALUES: usize = 100;
const CURSOR_PREFIX: &str = "pg-title-v1:";

#[derive(Default)]
pub(in crate::api::search) struct PostgresSearchPage {
    page: TitlePage,
    highlight_term: String,
}

impl PostgresSearchPage {
    pub(in crate::api::search) fn into_unified(self) -> UnifiedSearchResponse {
        UnifiedSearchResponse {
            next_cursor: self
                .page
                .next_after
                .map(|id| format!("{CURSOR_PREFIX}{id}")),
            results: self
                .page
                .documents
                .into_iter()
                .map(|doc| {
                    let highlight = name_search::highlight_name(&doc.name, &self.highlight_term);
                    UnifiedSearchResponseItem::Document(DocumentSearchResponseItemWithMetadata {
                        metadata: Some(DocumentMetadata {
                            created_at: doc.created_at,
                            updated_at: doc.updated_at,
                            viewed_at: None,
                            project_id: doc.project_id,
                            deleted_at: None,
                        }),
                        properties: None,
                        extra: DocumentSearchResponseItem {
                            id: doc.id,
                            name: doc.name.clone(),
                            owner_id: doc.owner,
                            document_id: doc.id,
                            document_name: doc.name,
                            file_type: doc.file_type,
                            sub_type: doc.sub_type,
                            document_search_results: vec![DocumentSearchResult {
                                node_id: None,
                                highlight: SearchHighlight {
                                    name: highlight,
                                    ..Default::default()
                                },
                                raw_content: None,
                                score: None,
                            }],
                        },
                    })
                })
                .collect(),
            query_filters: None,
        }
    }

    pub(super) fn into_simple(self) -> SimpleSearchResponse {
        SimpleSearchResponse {
            results: self
                .page
                .documents
                .into_iter()
                .map(|doc| SimpleSearchResponseItem {
                    entity_id: doc.id,
                    entity_type: SearchEntityType::Documents.to_string(),
                    score: None,
                    highlight: Highlight {
                        name: name_search::highlight_name(&doc.name, &self.highlight_term),
                        content: Vec::new(),
                    },
                    goto: None,
                })
                .collect(),
        }
    }
}

#[tracing::instrument(
    name = "search.postgres.document_titles",
    skip_all,
    fields(
        search.backend = "postgres",
        search.search_on = %req.search_on,
        search.match_type = %req.match_type,
        search.lane = tracing::field::Empty,
        search.lane_wait_ms = tracing::field::Empty,
        search.lane_outcome = tracing::field::Empty,
        search.rate_limit = tracing::field::Empty,
        search.rate_limit_remaining = tracing::field::Empty,
        search.rate_limit_wait_ms = tracing::field::Empty,
    ),
    err(level = "debug")
)]
pub(in crate::api::search) async fn search(
    ctx: &SearchHandlerState,
    user: &MacroUserAuthentication,
    paging: SearchPaginationParams,
    req: UnifiedSearchRequest,
) -> Result<PostgresSearchPage, SearchError> {
    let page_size = paging.page_size.unwrap_or(DEFAULT_PAGE_SIZE);
    if page_size > 100 {
        return Err(SearchError::InvalidPageSize);
    }
    let after = match paging.cursor {
        Some(cursor) => cursor
            .strip_prefix(CURSOR_PREFIX)
            .and_then(|id| Uuid::parse_str(id).ok())
            .ok_or(SearchError::InvalidCursor)?,
        None => Uuid::nil(),
    };
    if req.query.len() > MAX_QUERY_BYTES {
        return Err(SearchError::PostgresQueryTooLong(MAX_QUERY_BYTES));
    }
    let query = trimmed_query(&req.query)?.to_string();
    if matches!(req.search_on, SearchOn::Content)
        || !matches!(req.match_type, MatchType::Exact | MatchType::Partial)
    {
        return Err(SearchError::UnsupportedInPostgres(
            "only exact and partial document title search is available",
        ));
    }

    let viewer = &user.macro_user_id.0;
    let terms = drop_wordless_terms(split_search_terms(&[query]), req.match_type);
    let clock = QueryClock {
        now: chrono::Utc::now(),
        zone: time_zone(req.time_zone.as_deref()).ok_or(SearchError::InvalidTimeZone)?,
    };
    let docs = &req.filters.document_filters;
    if [
        &docs.document_ids,
        &docs.owners,
        &docs.file_types,
        &docs.sub_types,
    ]
    .iter()
    .any(|values| values.len() > MAX_FILTER_VALUES)
    {
        return Err(SearchError::InvalidPostgresDocumentFilter);
    }

    let requested_property_filters = !req.filters.property_filters.is_empty();
    let requested_tags = !req.filters.tag_option_ids.is_empty();
    let requested_file_types = !req.filters.document_filters.file_types.is_empty();
    let favorites_only = req.filters.favorites_only == Some(true);
    let mut filters = SearchEntityFilters::from(req.filters);
    let read = read_query(
        &mut filters,
        req.include_crm,
        terms,
        req.match_type,
        clock,
        viewer.as_ref(),
    )?;
    if !filters.should_include_documents || read.email_query.is_some() {
        return Err(SearchError::UnsupportedInPostgres(
            "the request does not search document titles",
        ));
    }

    let docs = filters.document_filters;
    if requested_property_filters
        || !read.conditions.property_filters.is_empty()
        || requested_tags
        || !read.typed.names().is_empty()
        || favorites_only
        || !docs.project_ids.is_empty()
        || !docs.notification_filters.is_empty()
        || docs.task_filters.include_cbm_atm_nc == Some(true)
    {
        return Err(SearchError::UnsupportedInPostgres(
            "a document filter is unavailable in title search",
        ));
    }
    let ids = docs
        .document_ids
        .iter()
        .map(|id| Uuid::parse_str(id))
        .collect::<Result<Vec<_>, _>>()
        .map_err(|_| SearchError::InvalidPostgresDocumentFilter)?;
    let Some(highlight_term) = read.terms.first().cloned() else {
        return Err(SearchError::OperatorsNeedAWord);
    };
    if page_size == 0
        || docs.importance == Some(false)
        || (requested_file_types && docs.file_types.is_empty())
    {
        return Ok(PostgresSearchPage::default());
    }

    if draws_api_key_allowance(user) {
        draw_search_allowance(ctx, viewer).await?;
    }
    let _turn = take_search_turn(&ctx.search_lanes, search_caller(user)).await?;
    let page = ctx
        .document_title_search()
        .search(
            viewer,
            TitleQuery {
                terms: read.terms,
                excluded_terms: read.excluded_terms,
                case_sensitive: req.match_type == MatchType::Exact,
                ids,
                owners: docs.owners,
                file_types: docs.file_types,
                sub_types: docs.sub_types,
                excluded_sub_types: read.conditions.excluded_sub_types,
                is_email_attachment: docs.is_email_attachment,
            },
            after,
            page_size as usize,
        )
        .await
        .map_err(|error| match error {
            TitleSearchError::ScopeTooLarge => SearchError::PostgresAccessScopeTooLarge,
            TitleSearchError::Database(report) => {
                tracing::error!(error = %report, "document title search failed");
                SearchError::InternalError(anyhow::anyhow!("document title search failed"))
            }
        })?;
    Ok(PostgresSearchPage {
        page,
        highlight_term,
    })
}
