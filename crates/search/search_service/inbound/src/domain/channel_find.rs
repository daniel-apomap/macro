//! Exact Find within one joined channel. A successful page counts the whole
//! live search scope, not just the rows after its cursor.

use std::future::Future;

use chrono::{DateTime, Utc};
use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use rootcause::Report;
use uuid::Uuid;

pub(crate) const MAX_CHANNEL_ROWS: i64 = 2_048;
pub(crate) const MAX_CHANNEL_TEXT_BYTES: i64 = 4 * 1024 * 1024;

#[derive(Clone, Copy)]
pub(crate) struct ThreadPosition {
    pub root_id: Uuid,
    pub message_id: Uuid,
}

pub(crate) struct ChannelFindQuery<'a> {
    pub channel_id: Uuid,
    pub text: &'a str,
    pub case_sensitive: bool,
    pub before: Option<ThreadPosition>,
    pub page_size: u32,
}

pub(crate) struct ChannelFindMatch {
    pub id: Uuid,
    pub thread_id: Option<Uuid>,
    pub sender_id: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub excerpt: String,
}

impl ChannelFindMatch {
    fn position(&self) -> ThreadPosition {
        ThreadPosition {
            root_id: self.thread_id.unwrap_or(self.id),
            message_id: self.id,
        }
    }
}

pub(crate) struct FoundChannel {
    pub owner_id: String,
    pub channel_type: String,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

pub(crate) struct ChannelFindMatches {
    pub channel: FoundChannel,
    pub matches: Vec<ChannelFindMatch>,
    pub total_count: i64,
}

pub(crate) struct ChannelFindPage {
    pub found: ChannelFindMatches,
    pub next: Option<ThreadPosition>,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum ChannelFindError {
    #[error("viewer is not a current channel member")]
    NotMember,
    #[error("channel exceeds the exact Find budget")]
    TooLarge,
    #[error("channel Find timed out")]
    TimedOut,
    #[error("channel Find read failed")]
    Database(Report),
}

pub(crate) trait ChannelFindSource: Send + Sync {
    /// Check current membership, bound the complete channel history and
    /// count exact matches in the same snapshot. Return at most one extra hit
    /// in descending `(root id, message id)` order for keyset pagination.
    fn read(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        query: &ChannelFindQuery<'_>,
    ) -> impl Future<Output = Result<ChannelFindMatches, ChannelFindError>> + Send;
}

pub(crate) struct ChannelFind<S>(pub S);

impl<S: ChannelFindSource> ChannelFind<S> {
    #[tracing::instrument(
        name = "search.channel_find",
        skip_all,
        fields(channel.id = %query.channel_id, search.page_size = i64::from(query.page_size)),
        err(level = "debug")
    )]
    pub(crate) async fn search(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        query: &ChannelFindQuery<'_>,
    ) -> Result<ChannelFindPage, ChannelFindError> {
        let mut found = self.0.read(viewer, query).await?;
        let limit = query.page_size as usize;
        let next = if found.matches.len() > limit {
            found.matches.truncate(limit);
            found.matches.last().map(ChannelFindMatch::position)
        } else {
            None
        };
        Ok(ChannelFindPage { found, next })
    }
}
