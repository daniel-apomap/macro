//! Wire the company-only PostgreSQL request to the CRM search service.

use macro_authorization_core::models::MacroUserAuthentication;
use search_types::{
    SearchOn,
    unified::{SearchEntityFilters, UnifiedSearchRequest, UnifiedSearchResponse},
};
use search_cursor_types::{SearchCursorOption, SearchMethodCursor};

use super::{
    QueryClock, SearchError, SearchHandlerState, SearchPaginationParams, check_filter_lengths,
    draw_search_allowance, draws_api_key_allowance, drop_wordless_terms, page_size, read_query,
    search_caller, split_operator_terms, take_search_turn, time_zone, validated_query,
};
use search_service_core::adapters::SearchAdapters;
use crate::api::search::{
    crm_company::{enrich_crm_companies, resolve_crm_team_receipt, search_company_names},
    search_operators::reaches_beyond_email,
};

pub(super) fn requested(req: &UnifiedSearchRequest) -> bool {
    if !req.include_crm || matches!(req.search_on, SearchOn::Content) {
        return false;
    }
    let filters = SearchEntityFilters::from(req.filters.clone());
    !filters.should_include_emails && !reaches_beyond_email(&filters, false, false, false)
}

#[tracing::instrument(
    name = "search.postgres.companies",
    skip_all,
    fields(
        search.backend = "postgres",
        search.lane = tracing::field::Empty,
        search.lane_wait_ms = tracing::field::Empty,
        search.lane_outcome = tracing::field::Empty,
        search.rate_limit = tracing::field::Empty,
        search.rate_limit_remaining = tracing::field::Empty,
        search.rate_limit_wait_ms = tracing::field::Empty,
    ),
    err(level = "debug")
)]
pub(super) async fn search<Adapters: SearchAdapters>(
    ctx: &SearchHandlerState<Adapters>,
    user: &MacroUserAuthentication,
    paging: SearchPaginationParams,
    req: UnifiedSearchRequest,
) -> Result<UnifiedSearchResponse, SearchError> {
    let limit = page_size(&paging)?;
    let cursor = match paging.cursor.as_deref() {
        Some(cursor) => SearchCursorOption::NotDone(Some(
            SearchMethodCursor::decode(cursor).ok_or(SearchError::InvalidCursor)?,
        )),
        None => SearchCursorOption::NotDone(None),
    };
    let input = validated_query(&req)?.to_owned();
    if !req.filters.property_filters.is_empty() || !req.filters.tag_option_ids.is_empty() {
        return Err(SearchError::UnsupportedInPostgres(
            "company search does not support property or tag filters",
        ));
    }
    let viewer = &user.macro_user_id.0;
    let terms = drop_wordless_terms(
        split_operator_terms(std::slice::from_ref(&input)),
        req.match_type,
    );
    let clock = QueryClock {
        now: chrono::Utc::now(),
        zone: time_zone(req.time_zone.as_deref()).ok_or(SearchError::InvalidTimeZone)?,
    };
    let companies = req.filters.crm_company_filters.clone();
    check_filter_lengths(&[&companies.company_ids])?;
    let mut filters = SearchEntityFilters::from(req.filters);
    let read = read_query(
        &mut filters,
        true,
        terms,
        req.match_type,
        clock,
        viewer.as_ref(),
    )?;
    if !read.include_crm || limit == 0 {
        return Ok(UnifiedSearchResponse::default());
    }
    let term = read.name_search_term(&input);
    if draws_api_key_allowance(user) {
        draw_search_allowance(ctx, viewer).await?;
    }
    let _turn = take_search_turn(&ctx.search_lanes, search_caller(user)).await?;
    let Some(access) = resolve_crm_team_receipt(ctx, &user.user_context, true).await? else {
        return Ok(UnifiedSearchResponse::default());
    };
    let (hits, next) = search_company_names(
        ctx,
        &access,
        &companies,
        term,
        &read.excluded_terms,
        limit,
        cursor,
    )
    .await?;
    let results = enrich_crm_companies(ctx, Some(&access), hits).await?;
    let next_cursor = match next {
        SearchCursorOption::NotDone(Some(cursor)) => cursor.encode(),
        SearchCursorOption::NotDone(None) | SearchCursorOption::Done => None,
    };
    Ok(UnifiedSearchResponse {
        results,
        next_cursor,
        query_filters: None,
    })
}
