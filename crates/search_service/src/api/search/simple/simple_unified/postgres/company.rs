//! Wire the company-only PostgreSQL request to the CRM search service.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, Utc};
use crm::domain::search_repo::{CrmCompanyPageError, CrmCompanyPageQuery, CrmCompanySearchCursor};
use macro_authorization::MacroUserAuthentication;
use models_search::{
    SearchOn,
    unified::{
        SearchEntityFilters, UnifiedSearchRequest, UnifiedSearchResponse, UnifiedSearchResponseItem,
    },
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{
    QueryClock, SearchError, SearchHandlerState, SearchPaginationParams, check_filter_lengths,
    draw_search_allowance, draws_api_key_allowance, drop_wordless_terms, page_size, read_query,
    search_caller, split_search_terms, take_search_turn, time_zone, validated_query,
};
use crate::api::search::{
    crm_company::{resolve_crm_team_receipt, search_service, to_response_item},
    search_operators::reaches_beyond_email,
};

const CURSOR_PREFIX: &str = "pg-company-v1:";

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct CompanyCursor {
    team_id: Uuid,
    last_updated_at: DateTime<Utc>,
    last_id: Uuid,
}

pub(super) fn requested(req: &UnifiedSearchRequest) -> bool {
    if !req.include_crm || matches!(req.search_on, SearchOn::Content) {
        return false;
    }
    let filters = SearchEntityFilters::from(req.filters.clone());
    !filters.should_include_emails && !reaches_beyond_email(&filters, false, false)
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
pub(super) async fn search(
    ctx: &SearchHandlerState,
    user: &MacroUserAuthentication,
    paging: SearchPaginationParams,
    req: UnifiedSearchRequest,
) -> Result<UnifiedSearchResponse, SearchError> {
    let limit = page_size(&paging)?;
    let after = paging.cursor.as_deref().map(decode_cursor).transpose()?;
    let input = validated_query(&req)?.to_owned();
    if !req.filters.property_filters.is_empty() || !req.filters.tag_option_ids.is_empty() {
        return Err(SearchError::UnsupportedInPostgres(
            "company search does not support property or tag filters",
        ));
    }
    let viewer = &user.macro_user_id.0;
    let terms = drop_wordless_terms(
        split_search_terms(std::slice::from_ref(&input)),
        req.match_type,
    );
    let clock = QueryClock {
        now: chrono::Utc::now(),
        zone: time_zone(req.time_zone.as_deref()).ok_or(SearchError::InvalidTimeZone)?,
    };
    let companies = req.filters.crm_company_filters.clone();
    check_filter_lengths(&[&companies.company_ids])?;
    let ids = companies
        .company_ids
        .into_iter()
        .map(|id| Uuid::parse_str(&id).map_err(|_| SearchError::InvalidCrmCompanyId(id)))
        .collect::<Result<Vec<_>, _>>()?;
    let mut filters = SearchEntityFilters::from(req.filters);
    let read = read_query(
        &mut filters,
        true,
        terms,
        req.match_type,
        clock,
        viewer.as_ref(),
    )?;
    if !read.include_crm || ids.iter().any(Uuid::is_nil) || limit == 0 {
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
    let team_id = access.team_id();
    let after = match after {
        Some(cursor) if cursor.team_id != team_id => return Ok(UnifiedSearchResponse::default()),
        Some(cursor) => Some(CrmCompanySearchCursor {
            last_updated_at: cursor.last_updated_at,
            last_id: cursor.last_id,
        }),
        None => None,
    };
    let page = search_service(ctx)
        .search_company_page(
            &access,
            CrmCompanyPageQuery {
                term: &term,
                excluded_terms: &read.excluded_terms,
                company_ids: &ids,
                hidden: companies.hidden.unwrap_or(false),
                limit,
                after,
            },
        )
        .await
        .map_err(|error| match error {
            CrmCompanyPageError::TooManyDomains => SearchError::PostgresAccessScopeTooLarge,
            CrmCompanyPageError::Read(error) => SearchError::InternalError(error.into()),
        })?;
    let next_cursor = page.next.and_then(|cursor| {
        encode_cursor(CompanyCursor {
            team_id,
            last_updated_at: cursor.last_updated_at,
            last_id: cursor.last_id,
        })
    });
    let results = page
        .hits
        .into_iter()
        .map(|hit| {
            UnifiedSearchResponseItem::Company(to_response_item(
                hit.company,
                Some(hit.name_highlighted),
            ))
        })
        .collect();
    Ok(UnifiedSearchResponse {
        results,
        next_cursor,
        query_filters: None,
    })
}

fn decode_cursor(value: &str) -> Result<CompanyCursor, SearchError> {
    let decoded = value
        .strip_prefix(CURSOR_PREFIX)
        .filter(|value| value.len() <= 256)
        .and_then(|value| URL_SAFE_NO_PAD.decode(value).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok());
    decoded.ok_or(SearchError::InvalidCursor)
}

fn encode_cursor(cursor: CompanyCursor) -> Option<String> {
    let bytes = serde_json::to_vec(&cursor).ok()?;
    Some(format!("{CURSOR_PREFIX}{}", URL_SAFE_NO_PAD.encode(bytes)))
}
