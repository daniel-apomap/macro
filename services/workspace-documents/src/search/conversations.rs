//! Bounded private channel and message reads. Cursors follow the rows we
//! scanned, including active memberships and messages that did not match.
use super::{SearchBatch, SearchText};
use crate::service::User;
use axum::http::StatusCode;
use channels::{domain::models::ChannelType, outbound::channel_name::batch_resolve_channel_names};
use models_search::{
    SearchHighlight,
    channel::{ChannelMessageSearchResponseItem, ChannelMetadata, ChannelNameSearchResponseItem},
    unified::{SearchEntityFilters, UnifiedSearchResponseItem},
};
use serde::{Deserialize, Serialize};
use sqlx::{
    PgPool,
    types::chrono::{DateTime, Utc},
};
use uuid::Uuid;

const NAME_WINDOW: usize = 64;
const MESSAGE_CHANNEL_WINDOW: usize = 8;
const MESSAGE_WINDOW: usize = 128;

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct MessageCursor {
    channel_id: Uuid,
    /// An absent message key means this channel was scanned completely.
    before: Option<MessageKey>,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct MessageKey {
    created_at: DateTime<Utc>,
    id: Uuid,
}

struct ChannelRow {
    id: Uuid,
    channel_type: ChannelType,
    created_at: DateTime<Utc>,
    updated_at: DateTime<Utc>,
}

impl ChannelRow {
    fn searchable(&self, filters: &SearchEntityFilters) -> bool {
        let filters = &filters.channel_filters;
        matches!(
            self.channel_type,
            ChannelType::DirectMessage | ChannelType::Private
        ) && (filters.channel_ids.is_empty() || filters.channel_ids.contains(&self.id.to_string()))
            && (filters.channel_types.is_empty()
                || filters
                    .channel_types
                    .contains(&self.channel_type.to_string()))
    }
}

#[tracing::instrument(skip_all, err)]
async fn memberships(
    pool: &PgPool,
    user: &User,
    after: Uuid,
    include_boundary: bool,
    limit: i64,
) -> Result<Vec<ChannelRow>, StatusCode> {
    sqlx::query_as!(
        ChannelRow,
        r#"
        SELECT p.channel_id AS "id!", c.channel_type AS "channel_type!: ChannelType",
               c.created_at AS "created_at!", c.updated_at AS "updated_at!"
        FROM (
            SELECT channel_id
            FROM comms_channel_participants
            WHERE user_id = $1 AND left_at IS NULL AND channel_id >= $2
              AND ($3 OR channel_id <> $2)
            ORDER BY channel_id
            LIMIT $4
        ) AS p
        CROSS JOIN LATERAL (
            SELECT channel_type, created_at, updated_at
            FROM comms_channels WHERE id = p.channel_id
            OFFSET 0
        ) AS c
        ORDER BY p.channel_id
        "#,
        user.as_ref(),
        after,
        include_boundary,
        limit,
    )
    .fetch_all(pool)
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)
}

#[tracing::instrument(skip_all, err)]
pub(super) async fn names(
    pool: &PgPool,
    user: &User,
    text: &SearchText,
    filters: &SearchEntityFilters,
    after: Uuid,
) -> Result<SearchBatch<Uuid>, StatusCode> {
    let mut rows = memberships(pool, user, after, false, NAME_WINDOW as i64 + 1).await?;
    let scanned_through = (rows.len() > NAME_WINDOW).then(|| rows[NAME_WINDOW - 1].id);
    rows.truncate(NAME_WINDOW);
    rows.retain(|row| row.searchable(filters));
    let ids: Vec<_> = rows.iter().map(|row| row.id).collect();
    let mut names = batch_resolve_channel_names(pool, &ids, user.clone())
        .await
        .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let hits = rows
        .into_iter()
        .filter_map(|row| {
            let id = row.id;
            let name = text.highlight(&names.remove(&id)?)?;
            let item = ChannelNameSearchResponseItem {
                id,
                channel_id: id,
                channel_type: row.channel_type.to_string(),
                owner_id: None,
                metadata: Some(ChannelMetadata {
                    created_at: row.created_at,
                    updated_at: row.updated_at,
                    viewed_at: None,
                    interacted_at: None,
                }),
                highlight: SearchHighlight {
                    name: Some(name),
                    ..Default::default()
                },
                score: None,
            };
            Some((id, UnifiedSearchResponseItem::Channel(item)))
        })
        .collect();
    Ok(SearchBatch {
        hits,
        scanned_through,
    })
}

#[tracing::instrument(skip_all, err)]
pub(super) async fn messages(
    pool: &PgPool,
    user: &User,
    text: &SearchText,
    filters: &SearchEntityFilters,
    after: MessageCursor,
) -> Result<SearchBatch<MessageCursor>, StatusCode> {
    let channels = memberships(
        pool,
        user,
        after.channel_id,
        after.before.is_some(),
        MESSAGE_CHANNEL_WINDOW as i64 + 1,
    )
    .await?;
    let more_channels = (channels.len() > MESSAGE_CHANNEL_WINDOW).then(|| MessageCursor {
        channel_id: channels[MESSAGE_CHANNEL_WINDOW - 1].id,
        before: None,
    });
    let ids: Vec<_> = channels
        .into_iter()
        .take(MESSAGE_CHANNEL_WINDOW)
        .filter(|row| row.searchable(filters))
        .map(|row| row.id)
        .collect();
    if ids.is_empty() {
        return Ok(SearchBatch {
            hits: Vec::new(),
            scanned_through: more_channels,
        });
    }

    let rows = sqlx::query_file!(
        "src/search/conversation_messages.sql",
        &ids,
        user.as_ref(),
        after.channel_id,
        after.before.map(|key| key.created_at),
        after.before.map(|key| key.id),
        MESSAGE_WINDOW as i64 + 1,
        &text.needle,
        text.partial,
    )
    .fetch_all(pool)
    .await
    .map_err(|_| StatusCode::SERVICE_UNAVAILABLE)?;
    let cursor_at = |channel_id, created_at, id| MessageCursor {
        channel_id,
        before: Some(MessageKey { created_at, id }),
    };
    let scanned_through = if rows.len() > MESSAGE_WINDOW {
        let last = &rows[MESSAGE_WINDOW - 1];
        Some(cursor_at(last.channel_id, last.created_at, last.id))
    } else {
        more_channels
    };
    let channels = &filters.channel_filters;
    let hits = rows
        .into_iter()
        .take(MESSAGE_WINDOW)
        .filter_map(|row| {
            if (!channels.sender_ids.is_empty() && !channels.sender_ids.contains(&row.sender_id))
                || (!channels.thread_ids.is_empty()
                    && !channels
                        .thread_ids
                        .contains(&row.thread_id.unwrap_or(row.id).to_string()))
            {
                return None;
            }
            let excerpt = text.highlight(row.excerpt.as_deref()?)?;
            let item = ChannelMessageSearchResponseItem {
                id: row.channel_id,
                channel_id: row.channel_id,
                channel_type: row.channel_type,
                channel_name: None,
                owner_id: None,
                message_id: row.id,
                thread_id: row.thread_id,
                sender_id: row.sender_id,
                created_at: row.created_at,
                updated_at: row.updated_at,
                deleted_at: None,
                highlight: SearchHighlight {
                    content: vec![excerpt],
                    ..Default::default()
                },
                score: None,
            };
            let cursor = cursor_at(item.channel_id, item.created_at, item.message_id);
            Some((cursor, UnifiedSearchResponseItem::ChannelMessage(item)))
        })
        .collect();
    Ok(SearchBatch {
        hits,
        scanned_through,
    })
}
