//! Adapt the browser's existing Find request and response to bounded PostgreSQL.

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use macro_authorization_core::models::MacroUserAuthentication;
use search_types::{
    MatchType, SearchHighlight, SearchOn,
    channel::{
        ChannelMetadata, ChannelSearchRequest, ChannelSearchResponse, ChannelSearchResponseItem,
        ChannelSearchResponseItemWithMetadata, ChannelSearchResult, ChannelSortTimestamp,
    },
};
use search_service_core::adapters::SearchAdapters;
use uuid::Uuid;

use super::{SearchError, SearchHandlerState, SearchPaginationParams, trimmed_query};
use crate::api::search::{
    caller::search_caller, simple::simple_unified::postgres::take_search_turn,
};
use crate::domain::channel_find::{
    ChannelFindError, ChannelFindMatches, ChannelFindPage, ChannelFindQuery, ThreadPosition,
};

#[cfg(test)]
mod test;

const CURSOR_PREFIX: &str = "pg-find-v1:";
const MAX_CURSOR_PAYLOAD_LEN: usize = 160;
const MAX_QUERY_BYTES: usize = 512;

#[tracing::instrument(
    name = "search.postgres.channel_find",
    skip_all,
    fields(
        search.match_type = %req.match_type,
        search.lane = tracing::field::Empty,
        search.lane_wait_ms = tracing::field::Empty,
        search.lane_outcome = tracing::field::Empty,
    ),
    err(level = "debug")
)]
pub(super) async fn find<Adapters: SearchAdapters>(
    ctx: &SearchHandlerState<Adapters>,
    user: &MacroUserAuthentication,
    pagination: SearchPaginationParams,
    req: ChannelSearchRequest,
) -> Result<ChannelSearchResponse, SearchError> {
    if !ctx.postgres_channel_find {
        return Err(SearchError::UnsupportedInPostgres(
            "channel search is unavailable",
        ));
    }
    if !user.is_human_session() || user.routine_id.is_some() {
        return Err(SearchError::ChannelFindSessionRequired);
    }
    let query = parse_request(&req, pagination)?;
    let _turn = take_search_turn(&ctx.search_lanes, search_caller(user)).await?;
    let page = ctx
        .channel_find()
        .search(&user.macro_user_id.0, &query)
        .await
        .map_err(|error| match error {
            ChannelFindError::NotMember => SearchError::ChannelFindNotMember,
            ChannelFindError::TooLarge => SearchError::ChannelFindTooLarge,
            ChannelFindError::TimedOut => SearchError::ChannelFindTimedOut,
            ChannelFindError::Database(report) => {
                tracing::error!(error = %report, "PostgreSQL channel Find failed");
                SearchError::InternalError(anyhow::anyhow!("PostgreSQL channel Find failed"))
            }
        })?;

    response(query.channel_id, page)
}

fn parse_request(
    req: &ChannelSearchRequest,
    paging: SearchPaginationParams,
) -> Result<ChannelFindQuery<'_>, SearchError> {
    let mut filters = req.filters.clone().unwrap_or_default();
    let channels = std::mem::take(&mut filters.channel_ids);
    let [channel_id] = channels.as_slice() else {
        return Err(SearchError::UnsupportedInPostgres(
            "channel Find needs exactly one channel",
        ));
    };
    if filters != Default::default()
        || req.sort != ChannelSortTimestamp::Thread
        || !matches!(req.search_on, SearchOn::Content)
        || req.collapse == Some(true)
        || req.terms.is_some()
        || paging.page.is_some()
        || !matches!(req.match_type, MatchType::Partial | MatchType::Exact)
    {
        return Err(SearchError::UnsupportedInPostgres(
            "channel Find supports only literal content in thread order",
        ));
    }
    let channel_id = Uuid::parse_str(channel_id).map_err(|_| SearchError::InvalidPostgresFilter)?;
    let page_size = paging.page_size.unwrap_or(10);
    if page_size > 100 {
        return Err(SearchError::InvalidPageSize);
    }
    let text = req.query.as_deref().ok_or(SearchError::EmptyQuery)?;
    if text.len() > MAX_QUERY_BYTES {
        return Err(SearchError::PostgresQueryTooLong(MAX_QUERY_BYTES));
    }
    if text.contains('\0') {
        return Err(SearchError::PostgresNullCharacter);
    }
    // Find matches the submitted text literally, not the tokenizer or
    // operator grammar used for workspace search.
    let text = trimmed_query(text)?;
    let before = paging
        .cursor
        .as_deref()
        .map(|cursor| decode_cursor(cursor, channel_id).ok_or(SearchError::InvalidCursor))
        .transpose()?;
    Ok(ChannelFindQuery {
        channel_id,
        text,
        case_sensitive: req.match_type == MatchType::Exact,
        before,
        page_size,
    })
}

fn decode_cursor(cursor: &str, channel_id: Uuid) -> Option<ThreadPosition> {
    let encoded = cursor.strip_prefix(CURSOR_PREFIX)?;
    if encoded.len() > MAX_CURSOR_PAYLOAD_LEN {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD.decode(encoded).ok()?;
    let [scope, root_id, message_id]: [Uuid; 3] = serde_json::from_slice(&bytes).ok()?;
    (scope == channel_id).then_some(ThreadPosition {
        root_id,
        message_id,
    })
}

fn response(channel_id: Uuid, page: ChannelFindPage) -> Result<ChannelSearchResponse, SearchError> {
    let ChannelFindMatches {
        channel,
        matches,
        total_count,
    } = page.found;
    let next_cursor = if let Some(key) = page.next {
        let bytes = serde_json::to_vec(&[channel_id, key.root_id, key.message_id])
            .map_err(|error| SearchError::InternalError(error.into()))?;
        Some(format!("{CURSOR_PREFIX}{}", URL_SAFE_NO_PAD.encode(bytes)))
    } else {
        None
    };
    let results = if matches.is_empty() {
        Vec::new()
    } else {
        vec![ChannelSearchResponseItemWithMetadata {
            metadata: Some(ChannelMetadata {
                created_at: channel.created_at,
                updated_at: channel.updated_at,
                viewed_at: None,
                interacted_at: None,
            }),
            extra: ChannelSearchResponseItem {
                id: channel_id,
                owner_id: Some(channel.owner_id),
                channel_type: channel.channel_type,
                channel_id,
                channel_message_search_results: matches
                    .into_iter()
                    .map(|hit| ChannelSearchResult {
                        message_id: Some(hit.id),
                        thread_id: hit.thread_id,
                        sender_id: Some(hit.sender_id),
                        created_at: Some(hit.created_at),
                        updated_at: Some(hit.updated_at),
                        deleted_at: None,
                        highlight: SearchHighlight {
                            content: vec![hit.excerpt],
                            ..Default::default()
                        },
                        score: None,
                    })
                    .collect(),
            },
        }]
    };
    Ok(ChannelSearchResponse {
        results,
        next_cursor,
        total_count,
    })
}
