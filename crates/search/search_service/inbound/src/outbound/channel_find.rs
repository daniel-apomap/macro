//! Read one complete bounded channel and its current grants on the primary.

#[cfg(test)]
mod test;

use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use rootcause::{Report, report};
use sqlx::PgPool;

use crate::domain::channel_find::{
    ChannelFindError, ChannelFindMatch, ChannelFindMatches, ChannelFindQuery, ChannelFindSource,
    FoundChannel, MAX_CHANNEL_ROWS, MAX_CHANNEL_TEXT_BYTES,
};

pub(crate) struct PgChannelFind(pub PgPool);

impl ChannelFindSource for PgChannelFind {
    #[tracing::instrument(
        name = "search.channel_find.snapshot",
        skip_all,
        fields(
            channel.id = %query.channel_id,
            search.channel_rows = tracing::field::Empty,
            search.channel_bytes = tracing::field::Empty,
            search.total_count = tracing::field::Empty,
        ),
        err(level = "debug")
    )]
    async fn read(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        query: &ChannelFindQuery<'_>,
    ) -> Result<ChannelFindMatches, ChannelFindError> {
        let mut tx = self
            .0
            .begin_with("BEGIN READ ONLY")
            .await
            .map_err(database_error)?;
        sqlx::query!("SET LOCAL statement_timeout = '2s'")
            .execute(&mut *tx)
            .await
            .map_err(database_error)?;
        let rows = sqlx::query_file!(
            "src/outbound/channel_find/read.sql",
            viewer.as_ref(),
            query.channel_id,
            query.text,
            query.case_sensitive,
            query.before.map(|key| key.root_id),
            query.before.map(|key| key.message_id),
            MAX_CHANNEL_ROWS,
            MAX_CHANNEL_TEXT_BYTES,
            i64::from(query.page_size) + 1,
        )
        .fetch_all(&mut *tx)
        .await
        .map_err(database_error)?;
        tx.commit().await.map_err(database_error)?;

        let first = rows.first().ok_or(ChannelFindError::NotMember)?;
        let span = tracing::Span::current();
        span.record("search.channel_rows", first.channel_rows);
        span.record("search.channel_bytes", first.channel_bytes);
        if first.over_limit {
            return Err(ChannelFindError::TooLarge);
        }
        span.record("search.total_count", first.total_count);
        let channel = FoundChannel {
            owner_id: first.owner_id.clone(),
            channel_type: first.channel_type.clone(),
            created_at: first.channel_created_at,
            updated_at: first.channel_updated_at,
        };
        let total_count = first.total_count;
        let mut matches = Vec::new();
        for row in rows {
            let Some(id) = row.message_id else { continue };
            let (Some(sender_id), Some(created_at), Some(updated_at), Some(excerpt)) =
                (row.sender_id, row.created_at, row.updated_at, row.excerpt)
            else {
                return Err(ChannelFindError::Database(report!(
                    "channel Find returned an incomplete match"
                )));
            };
            matches.push(ChannelFindMatch {
                id,
                thread_id: row.thread_id,
                sender_id,
                created_at,
                updated_at,
                excerpt,
            });
        }
        Ok(ChannelFindMatches {
            channel,
            matches,
            total_count,
        })
    }
}

fn database_error(error: sqlx::Error) -> ChannelFindError {
    if error
        .as_database_error()
        .and_then(|e| e.code())
        .is_some_and(|code| code == "57014")
    {
        return ChannelFindError::TimedOut;
    }
    ChannelFindError::Database(Report::new(error).into_dynamic())
}
