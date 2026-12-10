//! Channel thread message content, scoped by current membership and bounded
//! by the existing per-channel timeline index.

use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use sqlx::PgConnection;

use super::{MAX_SOURCES, database_error};
use crate::domain::postgres::{
    Item, ItemDetails, MessageKey, MessageStart, PostgresSearchError, ScannedItem, SearchText,
    ThreadFilter, Window,
};

const MESSAGE_WINDOW: i64 = 128;
const REPLY_WINDOW: i64 = 128;
const MAX_MESSAGE_CHARS: i32 = 16_000;

#[tracing::instrument(name = "search.postgres.channel_threads", skip_all, err)]
pub(super) async fn read_messages(
    tx: &mut PgConnection,
    viewer: &MacroUserId<Lowercase<'_>>,
    filter: &ThreadFilter,
    text: &SearchText,
    start: MessageStart,
    end: Option<MessageKey>,
    window: &mut Window,
) -> Result<(), PostgresSearchError> {
    let start = match start {
        MessageStart::First => None,
        MessageStart::Before(key) => Some(key),
        MessageStart::Done => return Ok(()),
    };
    let rows = sqlx::query_file!(
        "src/outbound/postgres/channel_threads.sql",
        viewer.as_ref(),
        start.map(|key| key.created_at),
        start.map(|key| key.id),
        end.map(|key| key.created_at),
        end.map(|key| key.id),
        &filter.channel_ids,
        &filter.thread_channel_ids,
        &filter.channel_types,
        &filter.root_ids,
        &filter.root_senders,
        &filter.participants,
        &text.terms,
        &text.excluded_terms,
        text.case_sensitive,
        MAX_SOURCES,
        MESSAGE_WINDOW + 1,
        REPLY_WINDOW + 1,
        MAX_MESSAGE_CHARS,
        &filter.message_root_ids,
        &filter.senders,
        &filter.mentions,
    )
    .fetch_all(tx)
    .await
    .map_err(database_error)?;
    if let Some(first) = rows.first() {
        if first.too_many_channels {
            return Err(PostgresSearchError::ScopeTooLarge);
        }
        window.bounds.message_end = first
            .bound_id
            .zip(first.bound_time)
            .map(|(id, created_at)| MessageKey { id, created_at });
        window.bounds.more_messages = first.more;
    }
    for row in rows {
        let (
            Some(id),
            Some(channel_id),
            Some(channel_type),
            Some(sender_id),
            Some(created_at),
            Some(updated_at),
            Some(excerpt),
        ) = (
            row.id,
            row.channel_id,
            row.channel_type,
            row.sender_id,
            row.created_at,
            row.updated_at,
            row.excerpt,
        )
        else {
            continue;
        };
        if row.participant_scope_exhausted {
            return Err(PostgresSearchError::ScopeTooLarge);
        }
        window.items.push(ScannedItem {
            item: Item {
                id,
                name: String::new(),
                owner: sender_id,
                project_id: None,
                created_at,
                updated_at,
                details: ItemDetails::ChannelMessage {
                    channel_id,
                    channel_type,
                    thread_id: row.thread_id,
                },
            },
            body_excerpt: Some(excerpt),
            body_excluded: false,
            properties: Vec::new(),
        });
    }
    Ok(())
}
