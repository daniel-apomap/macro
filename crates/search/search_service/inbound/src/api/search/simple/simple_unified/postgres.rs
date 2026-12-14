//! Adapt both unified routes to the primary PostgreSQL search service.

mod company;
mod response;

use super::{
    DEFAULT_PAGE_SIZE, QueryClock, SearchError, SearchHandlerState, SearchPaginationParams,
    draws_api_key_allowance, drop_wordless_terms, read_query, search_caller, split_operator_terms,
    time_zone, trimmed_query,
};
use crate::domain::postgres::{
    Kind, KindFilter, MailFilter, MessageStart, Position, PostgresSearchError, PropertyCondition,
    PropertyFilters, SearchPage, SearchQuery, SearchText, ThreadFilter,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use item_filters::{EmailFilters, TagFilterMode, ast::document::resolve_file_types};
use macro_authorization_core::models::MacroUserAuthentication;
use macro_user_id::user_id::MacroUserIdStr;
use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use properties_types::shared::EntityType as PropertyEntityType;
use search_service_core::adapters::SearchAdapters;
use search_service_core::search_lanes::{LaneTurn, SearchCaller, SearchLanes};
use search_types::unified::{SearchEntityFilters, UnifiedSearchRequest, UnifiedSearchResponse};
use search_types::{MatchType, SearchOn};
use uuid::Uuid;

/// Wait for the caller's turn in its search lane.
pub(in crate::api::search) async fn take_search_turn(
    lanes: &SearchLanes,
    caller: SearchCaller,
) -> Result<LaneTurn, SearchError> {
    Ok(search_service_core::admission::take_search_turn(lanes, caller).await?)
}

/// Draw an API-key search from its account's shared allowance.
async fn draw_search_allowance<Adapters: SearchAdapters>(
    ctx: &SearchHandlerState<Adapters>,
    account: &MacroUserId<Lowercase<'_>>,
) -> Result<(), SearchError> {
    Ok(search_service_core::admission::draw_search_allowance(
        ctx.api_key_search_buckets.as_ref(),
        account,
    )
    .await?)
}

const MAX_QUERY_BYTES: usize = 512;
const MAX_FILTER_VALUES: usize = 100;
const MAX_PROPERTY_CONDITIONS: usize = 16;
const MAX_TAG_IDS: usize = 32;
const CURSOR_PREFIX: &str = "pg-search-v4:";

pub(in crate::api::search) struct PostgresSearchPage {
    page: SearchPage,
    terms: Vec<String>,
}

pub(in crate::api::search) async fn search_unified<Adapters: SearchAdapters>(
    ctx: &SearchHandlerState<Adapters>,
    user: &MacroUserAuthentication,
    paging: SearchPaginationParams,
    req: UnifiedSearchRequest,
    headers: &axum::http::HeaderMap,
) -> Result<UnifiedSearchResponse, SearchError> {
    if company::requested(&req) {
        return company::search(ctx, user, paging, req).await;
    }
    let drive = ctx.private_drive_search_store.as_ref().filter(|_| {
        user.is_human_session()
            && !macro_authorization_inbound::is_program_run(user.attribution(), headers)
    });
    Ok(search(ctx, user, paging, req, drive).await?.into_unified())
}

#[tracing::instrument(
    name = "search.postgres.unified",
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
pub(in crate::api::search) async fn search<Adapters: SearchAdapters>(
    ctx: &SearchHandlerState<Adapters>,
    user: &MacroUserAuthentication,
    paging: SearchPaginationParams,
    req: UnifiedSearchRequest,
    drive: Option<&crate::PrivateDriveSearchStore>,
) -> Result<PostgresSearchPage, SearchError> {
    let limit = page_size(&paging)?;
    let position = match paging.cursor {
        Some(cursor) => decode_cursor(&cursor).ok_or(SearchError::InvalidCursor)?,
        None => Position::default(),
    };
    let viewer = &user.macro_user_id.0;
    let query = search_query(req, viewer.as_ref())?;
    let terms = query.text.terms.clone();
    if query.is_empty() || limit == 0 {
        return Ok(PostgresSearchPage {
            page: SearchPage::default(),
            terms,
        });
    }

    if draws_api_key_allowance(user) {
        draw_search_allowance(ctx, viewer).await?;
    }
    let _turn = take_search_turn(&ctx.search_lanes, search_caller(user)).await?;
    let page = ctx
        .postgres_search(drive)
        .search(viewer, query, position, limit as usize)
        .await
        .map_err(|error| match error {
            PostgresSearchError::ScopeTooLarge => SearchError::PostgresAccessScopeTooLarge,
            PostgresSearchError::Database(report) => {
                tracing::error!(error = %report, "PostgreSQL search failed");
                SearchError::InternalError(anyhow::anyhow!("PostgreSQL search failed"))
            }
        })?;
    Ok(PostgresSearchPage { page, terms })
}

fn page_size(paging: &SearchPaginationParams) -> Result<u32, SearchError> {
    let limit = paging.page_size.unwrap_or(DEFAULT_PAGE_SIZE);
    if limit > 100 {
        return Err(SearchError::InvalidPageSize);
    }
    Ok(limit)
}

fn validated_query(req: &UnifiedSearchRequest) -> Result<&str, SearchError> {
    if req.query.len() > MAX_QUERY_BYTES {
        return Err(SearchError::PostgresQueryTooLong(MAX_QUERY_BYTES));
    }
    if req.query.contains('\0') {
        return Err(SearchError::PostgresNullCharacter);
    }
    let query = trimmed_query(&req.query)?;
    if !matches!(req.match_type, MatchType::Exact | MatchType::Partial) {
        return Err(SearchError::UnsupportedInPostgres(
            "only exact and partial text matching are available",
        ));
    }

    if req.filters.favorites_only == Some(true) {
        return Err(SearchError::UnsupportedInPostgres(
            "favorites filters are unavailable",
        ));
    }
    Ok(query)
}

fn search_query(req: UnifiedSearchRequest, viewer: &str) -> Result<SearchQuery, SearchError> {
    let query = validated_query(&req)?.to_string();
    let names = !matches!(req.search_on, SearchOn::Content);
    let bodies = !matches!(req.search_on, SearchOn::Name);
    let terms = drop_wordless_terms(split_operator_terms(&[query]), req.match_type);
    let clock = QueryClock {
        now: chrono::Utc::now(),
        zone: time_zone(req.time_zone.as_deref()).ok_or(SearchError::InvalidTimeZone)?,
    };
    let foreign = &req.filters.foreign_entity_filters;
    let foreign_excluded = foreign
        .ids
        .iter()
        .any(|id| Uuid::parse_str(id).is_ok_and(|id| id.is_nil()));
    let unsupported_home_types = req.filters.initiative_filters != Default::default()
        || (!foreign_excluded && *foreign != Default::default());
    let requested_file_types = &req.filters.document_filters.file_types;
    check_filter_lengths(&[requested_file_types])?;
    // PostgreSQL reads live filenames, not just the extensions with an
    // OpenSearch text producer. Keep the same association expansion as Drive.
    let file_types = requested_file_types
        .iter()
        .flat_map(|value| resolve_file_types(value))
        .map(|file_type| file_type.as_str().to_owned())
        .collect::<Vec<_>>();
    let wants_file_types = !requested_file_types.is_empty();
    let mut properties = property_filters(&req.filters)?;
    let threads = req.filters.channel_thread_filters.clone();
    let thread_search_requested = bodies
        && !threads
            .thread_ids
            .iter()
            .chain(&threads.channel_ids)
            .any(|id| Uuid::parse_str(id).is_ok_and(|id| id.is_nil()));
    let mut filters = SearchEntityFilters::from(req.filters);
    let read = read_query(
        &mut filters,
        req.include_crm,
        terms,
        req.match_type,
        clock,
        viewer,
    )?;
    if !read.typed.names_reaching(&filters).is_empty() {
        return Err(SearchError::UnsupportedInPostgres(
            "a typed search operator is unavailable",
        ));
    }
    for filter in read.conditions.property_filters {
        properties.document_conditions.push(PropertyCondition {
            definition_id: parse_filter_id(&filter.definition_id)?,
            entity_type: Some(PropertyEntityType::Task),
            values: filter.values,
            date_range: None,
            has_date: None,
        });
    }
    if properties.document_conditions.len() > MAX_PROPERTY_CONDITIONS {
        return Err(SearchError::InvalidPostgresFilter);
    }
    let other_source = filters.should_include_documents
        || thread_search_requested && filters.should_include_channels
        || names
            && (filters.should_include_chats
                || filters.should_include_projects
                || filters.should_include_channels
                || filters.should_include_agent_sessions);
    let mail = if filters.should_include_emails && properties.tag_ids.is_empty() {
        let mut email = filters.email_filters;
        check_filter_lengths(&[
            &email.senders,
            &email.recipients,
            &email.cc,
            &email.bcc,
            &email.include_labels,
            &email.exclude_labels,
        ])?;
        if email.label_names.len() > MAX_FILTER_VALUES {
            return Err(SearchError::InvalidPostgresFilter);
        }
        let fields = EmailFilters {
            project_ids: project_ids(&std::mem::take(&mut email.project_ids))?,
            senders: std::mem::take(&mut email.senders),
            recipients: std::mem::take(&mut email.recipients),
            cc: std::mem::take(&mut email.cc),
            bcc: std::mem::take(&mut email.bcc),
            include_labels: std::mem::take(&mut email.include_labels),
            exclude_labels: std::mem::take(&mut email.exclude_labels),
            text_matches: std::mem::take(&mut email.text_matches),
            label_names: std::mem::take(&mut email.label_names),
            sent_after: email.sent_after.take(),
            sent_before: email.sent_before.take(),
            has_attachment: email.has_attachment.take(),
            ..Default::default()
        };
        let scope = MailFilter {
            links: filter_ids(&std::mem::take(&mut email.link_ids))?,
            threads: filter_ids(&std::mem::take(&mut email.email_thread_ids))?,
            important: email.importance.take(),
            read: email.is_read.take(),
            done: email.done.take(),
            fields,
        };
        // Never substitute an unrestricted inbox for an unsupported scope.
        if email != Default::default()
            || read.from_me.is_some()
            || !read.conditions.mail_from.is_empty()
        {
            if !other_source {
                return Err(SearchError::UnsupportedInPostgres(
                    "unsupported email scope",
                ));
            }
            None
        } else {
            Some(scope)
        }
    } else {
        None
    };
    if !other_source
        && mail.is_none()
        && (bodies && !names
            || filters.should_include_emails
            || filters.should_include_call_records
            || filters.should_include_calendar_events
            || read.include_crm
            || (unsupported_home_types && read.typed.operators == 0))
    {
        return Err(SearchError::UnsupportedInPostgres(
            "the request has no supported search source",
        ));
    }
    if read.terms.is_empty()
        && (mail.is_none()
            || other_source
            || (read.email_query.is_none() && !read.conditions.names_senders))
    {
        return Err(SearchError::OperatorsNeedAWord);
    }

    let mut kinds = Vec::new();
    if filters.should_include_documents {
        let docs = filters.document_filters;
        if docs.task_filters.include_cbm_atm_nc == Some(true) {
            return Err(SearchError::UnsupportedInPostgres(
                "this task scope is unavailable",
            ));
        }
        let ids = filter_ids(&docs.document_ids)?;
        check_filter_lengths(&[&docs.owners, &docs.sub_types])?;
        if docs.importance != Some(false) && (!wants_file_types || !file_types.is_empty()) {
            kinds.push((
                Kind::Document,
                KindFilter {
                    ids,
                    owners: docs.owners,
                    parent_ids: project_ids(&docs.project_ids)?,
                    states: docs.notification_filters.states,
                    file_types,
                    sub_types: docs.sub_types,
                    excluded_sub_types: read.conditions.excluded_sub_types,
                    is_email_attachment: docs.is_email_attachment,
                    ..Default::default()
                },
            ));
        }
    }
    if names && filters.should_include_projects {
        let projects = filters.project_filters;
        check_filter_lengths(&[&projects.owners])?;
        if projects.importance != Some(false) {
            kinds.push((
                Kind::Project,
                KindFilter {
                    owners: projects.owners,
                    parent_ids: project_ids(&projects.project_ids)?,
                    include_root: projects.include_root,
                    states: projects.notification_filters.states,
                    ..Default::default()
                },
            ));
        }
    }
    if names && properties.tag_ids.is_empty() && filters.should_include_chats {
        let chats = filters.chat_filters;
        if !chats.role.is_empty() {
            return Err(SearchError::UnsupportedInPostgres(
                "a chat scope filter is unavailable",
            ));
        }
        // Folder search names chats alongside files. That deferred scope is
        // not a reason to fail the folder request or return unscoped chats.
        if chats.importance != Some(false) && chats.project_ids.is_empty() {
            let ids = filter_ids(&chats.chat_ids)?;
            check_filter_lengths(&[&chats.owners])?;
            kinds.push((
                Kind::Chat,
                KindFilter {
                    ids,
                    owners: chats.owners,
                    states: chats.notification_filters.states,
                    ..Default::default()
                },
            ));
        }
    }
    if names && properties.tag_ids.is_empty() && filters.should_include_agent_sessions {
        let sessions = filters.agent_session_filters;
        check_filter_lengths(&[&sessions.owners])?;
        kinds.push((
            Kind::AgentSession,
            KindFilter {
                ids: filter_ids(&sessions.ids)?,
                owners: sessions.owners,
                ..Default::default()
            },
        ));
    }
    let mut thread_filter = None;
    if (names || thread_search_requested)
        && properties.tag_ids.is_empty()
        && filters.should_include_channels
    {
        let channels = filters.channel_filters;
        if channels.team_id.is_some()
            || channels.org_id.is_some()
            || channels.is_participant == Some(false)
        {
            return Err(SearchError::UnsupportedInPostgres(
                "a channel scope filter is unavailable",
            ));
        }
        let ids = filter_ids(&channels.channel_ids)?;
        check_filter_lengths(&[&channels.channel_types])?;
        for channel_type in &channels.channel_types {
            channel_type
                .parse::<channels_core::models::ChannelType>()
                .map_err(|_| SearchError::InvalidChannelType(channel_type.clone()))?;
        }
        if channels.importance != Some(false) {
            let message_scope = read.conditions.names_senders
                || !channels.thread_ids.is_empty()
                || !channels.sender_ids.is_empty()
                || !channels.mentions.is_empty();
            if thread_search_requested {
                // The thread filter in Home is independent of the channel's
                // notification state. Threads have their own participation rule.
                thread_filter = Some(ThreadFilter {
                    channel_ids: ids.clone(),
                    thread_channel_ids: filter_ids(&threads.channel_ids)?,
                    channel_types: channels.channel_types.clone(),
                    root_ids: filter_ids(&threads.thread_ids)?,
                    root_senders: filter_users(&threads.root_sender_ids)?,
                    participants: filter_users(&threads.participant_ids)?,
                    message_root_ids: filter_ids(&channels.thread_ids)?,
                    senders: filter_users(&channels.sender_ids)?,
                    mentions: filter_users(&channels.mentions)?,
                });
            }
            if names && !message_scope {
                kinds.push((
                    Kind::Channel,
                    KindFilter {
                        ids,
                        states: channels.notification_filters.states,
                        channel_types: channels.channel_types,
                        ..Default::default()
                    },
                ));
            }
        }
    }

    Ok(SearchQuery {
        filters: kinds,
        threads: thread_filter,
        mail,
        text: SearchText {
            terms: read.terms,
            excluded_terms: read.excluded_terms,
            case_sensitive: req.match_type == MatchType::Exact,
            names,
            bodies,
        },
        properties,
    })
}

fn property_filters(filters: &item_filters::EntityFilters) -> Result<PropertyFilters, SearchError> {
    if filters.property_filters.len() > MAX_PROPERTY_CONDITIONS
        || filters.tag_option_ids.len() > MAX_TAG_IDS
    {
        return Err(SearchError::InvalidPostgresFilter);
    }
    let document_conditions = filters
        .property_filters
        .iter()
        .filter(|filter| {
            !filter.option_ids.is_empty()
                || !filter.entity_ids.is_empty()
                || filter.date_range.is_some()
                || filter.has_date.is_some()
        })
        .map(|filter| {
            if filter.option_ids.len() + filter.entity_ids.len() > MAX_FILTER_VALUES
                || filter.entity_ids.iter().any(|value| value.contains('\0'))
            {
                return Err(SearchError::InvalidPostgresFilter);
            }
            let entity_type = filter
                .entity_type
                .as_deref()
                .map(str::parse)
                .transpose()
                .map_err(|_| SearchError::InvalidPostgresFilter)?;
            let values = filter_ids(&filter.option_ids)?
                .into_iter()
                .map(|id| id.to_string())
                .chain(filter.entity_ids.iter().cloned())
                .collect();
            Ok(PropertyCondition {
                definition_id: parse_filter_id(&filter.property_definition_id)?,
                entity_type,
                values,
                date_range: filter.date_range.clone(),
                has_date: filter.has_date,
            })
        })
        .collect::<Result<_, _>>()?;
    Ok(PropertyFilters {
        document_conditions,
        tag_ids: filter_ids(&filters.tag_option_ids)?,
        all_tags: filters.tag_filter_mode == TagFilterMode::All,
    })
}

fn project_ids(ids: &[String]) -> Result<Vec<String>, SearchError> {
    Ok(filter_ids(ids)?
        .into_iter()
        .map(|id| id.to_string())
        .collect())
}

fn check_filter_lengths(filters: &[&[String]]) -> Result<(), SearchError> {
    if filters
        .iter()
        .any(|values| values.len() > MAX_FILTER_VALUES)
    {
        return Err(SearchError::InvalidPostgresFilter);
    }
    Ok(())
}

fn filter_ids(ids: &[String]) -> Result<Vec<Uuid>, SearchError> {
    check_filter_lengths(&[ids])?;
    ids.iter().map(|id| parse_filter_id(id)).collect()
}

fn parse_filter_id(id: &str) -> Result<Uuid, SearchError> {
    Uuid::parse_str(id).map_err(|_| SearchError::InvalidPostgresFilter)
}

fn filter_users(ids: &[String]) -> Result<Vec<String>, SearchError> {
    check_filter_lengths(&[ids])?;
    ids.iter()
        .map(|id| {
            MacroUserIdStr::parse_from_str(id)
                .map(|id| id.to_string())
                .map_err(|_| SearchError::InvalidPostgresFilter)
        })
        .collect()
}

fn decode_cursor(encoded: &str) -> Option<Position> {
    if encoded.len() > 2048 {
        return None;
    }
    let bytes = URL_SAFE_NO_PAD
        .decode(encoded.strip_prefix(CURSOR_PREFIX)?)
        .ok()?;
    let position: Position = serde_json::from_slice(&bytes).ok()?;
    (position.starts.items.is_some()
        || !matches!(position.starts.messages, MessageStart::Done)
        || !matches!(position.starts.mail, MessageStart::Done))
    .then_some(position)
}

fn encode_cursor(position: Position) -> Option<String> {
    let bytes = serde_json::to_vec(&position).ok()?;
    Some(format!("{CURSOR_PREFIX}{}", URL_SAFE_NO_PAD.encode(bytes)))
}
