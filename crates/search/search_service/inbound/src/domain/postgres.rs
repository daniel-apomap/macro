//! Unified search over bounded windows of the viewer's current discovery scope.

mod mail;
mod properties;

use std::{cmp::Reverse, future::Future};

use chrono::{DateTime, Utc};
use document_sub_type::DocumentSubType;
use item_filters::NotificationState;
use macro_user_id::{lowercased::Lowercase, user_id::MacroUserId};
use properties_types::shared::EntityType as PropertyEntityType;
use rootcause::Report;
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub(crate) use mail::{MailFilter, MailMessage};
pub(crate) use properties::{PropertyCondition, PropertyFilters, SearchProperty, TASK_PROPERTIES};

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Kind {
    Document,
    Chat,
    Project,
    Channel,
    AgentSession,
    ChannelMessage,
    Email,
}

impl Kind {
    pub(crate) const ALL: [Self; 5] = [
        Self::Document,
        Self::Chat,
        Self::Project,
        Self::Channel,
        Self::AgentSession,
    ];

    pub(crate) const fn as_str(self) -> &'static str {
        match self {
            Self::Document => "document",
            Self::Chat => "chat",
            Self::Project => "project",
            Self::Channel => "channel",
            Self::AgentSession => "agent_session",
            Self::ChannelMessage => "channel_message",
            Self::Email => "email",
        }
    }

    pub(crate) fn parse(value: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|kind| kind.as_str() == value)
    }
}

pub(crate) enum ItemDetails {
    Document {
        file_type: Option<String>,
        sub_type: Option<DocumentSubType>,
    },
    Chat,
    Project,
    Channel {
        channel_type: String,
    },
    AgentSession {
        bot_id: Uuid,
    },
    Email(Box<MailMessage>),
    ChannelMessage {
        channel_id: Uuid,
        channel_type: String,
        thread_id: Option<Uuid>,
    },
}

impl ItemDetails {
    pub(crate) fn kind(&self) -> Kind {
        match self {
            Self::Document { .. } => Kind::Document,
            Self::Chat => Kind::Chat,
            Self::Project => Kind::Project,
            Self::Channel { .. } => Kind::Channel,
            Self::AgentSession { .. } => Kind::AgentSession,
            Self::ChannelMessage { .. } => Kind::ChannelMessage,
            Self::Email(_) => Kind::Email,
        }
    }
}

pub(crate) struct Item {
    pub id: Uuid,
    pub name: String,
    pub owner: String,
    pub project_id: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub details: ItemDetails,
}

impl Item {
    pub(crate) fn property_entity_type(&self) -> Option<PropertyEntityType> {
        match &self.details {
            ItemDetails::Document { sub_type, .. } => {
                Some(sub_type.map_or(PropertyEntityType::Document, Into::into))
            }
            ItemDetails::Project => Some(PropertyEntityType::Project),
            _ => None,
        }
    }
}

/// Filters on one source. The route validates the request before enabling a source.
#[derive(Default)]
pub(crate) struct KindFilter {
    pub ids: Vec<Uuid>,
    pub owners: Vec<String>,
    pub parent_ids: Vec<String>,
    pub include_root: bool,
    pub states: Vec<NotificationState>,
    pub file_types: Vec<String>,
    pub sub_types: Vec<String>,
    pub excluded_sub_types: Vec<String>,
    pub is_email_attachment: Option<bool>,
    pub channel_types: Vec<String>,
}

impl KindFilter {
    pub(crate) fn matches(&self, item: &Item) -> bool {
        if (!self.ids.is_empty() && !self.ids.contains(&item.id))
            || (!self.owners.is_empty() && !self.owners.contains(&item.owner))
        {
            return false;
        }
        if !self.parent_ids.is_empty()
            && !item
                .project_id
                .as_ref()
                .is_some_and(|id| self.parent_ids.contains(id))
            && !(self.include_root && self.parent_ids.contains(&item.id.to_string()))
        {
            return false;
        }
        match &item.details {
            ItemDetails::Document {
                file_type,
                sub_type,
            } => {
                let sub_type = sub_type.map(|kind| kind.to_string());
                (self.file_types.is_empty()
                    || file_type
                        .as_ref()
                        .is_some_and(|kind| self.file_types.contains(kind)))
                    && (self.sub_types.is_empty()
                        || sub_type
                            .as_ref()
                            .is_some_and(|kind| self.sub_types.contains(kind)))
                    && !sub_type
                        .as_ref()
                        .is_some_and(|kind| self.excluded_sub_types.contains(kind))
            }
            ItemDetails::Channel { channel_type } => {
                self.channel_types.is_empty() || self.channel_types.contains(channel_type)
            }
            _ => true,
        }
    }
}

pub(crate) struct SearchQuery {
    pub filters: Vec<(Kind, KindFilter)>,
    pub threads: Option<ThreadFilter>,
    pub mail: Option<MailFilter>,
    pub text: SearchText,
    pub properties: PropertyFilters,
}

pub(crate) struct ThreadFilter {
    pub channel_ids: Vec<Uuid>,
    pub thread_channel_ids: Vec<Uuid>,
    pub channel_types: Vec<String>,
    pub root_ids: Vec<Uuid>,
    pub root_senders: Vec<String>,
    pub participants: Vec<String>,
    pub message_root_ids: Vec<Uuid>,
    pub senders: Vec<String>,
    pub mentions: Vec<String>,
}

impl SearchQuery {
    pub(crate) fn is_empty(&self) -> bool {
        self.filters.is_empty() && self.threads.is_none() && self.mail.is_none()
    }
}

pub(crate) struct SearchText {
    pub terms: Vec<String>,
    pub excluded_terms: Vec<String>,
    pub case_sensitive: bool,
    pub names: bool,
    pub bodies: bool,
}

impl SearchText {
    pub(crate) fn name_matches(&self, name: &str) -> (bool, bool) {
        if !self.names {
            return (false, false);
        }
        let folded;
        let name = if self.case_sensitive {
            name
        } else {
            folded = name.to_lowercase();
            &folded
        };
        (
            self.terms.iter().all(|term| name.contains(term)),
            self.excluded_terms.iter().any(|term| name.contains(term)),
        )
    }
}

pub(crate) struct ScannedItem {
    pub item: Item,
    pub body_excerpt: Option<String>,
    pub body_excluded: bool,
    pub properties: Vec<SearchProperty>,
}

impl ScannedItem {
    /// For a text match, whether the name matched as well as or instead of the body.
    pub(crate) fn text_match(&self, text: &SearchText) -> Option<bool> {
        let (name_match, name_excluded) = text.name_matches(&self.item.name);
        (!self.body_excluded && !name_excluded && (name_match || self.body_excerpt.is_some()))
            .then_some(name_match)
    }
}

pub(crate) struct SearchHit {
    pub item: Item,
    pub name_match: bool,
    pub body_excerpt: Option<String>,
    pub properties: Vec<SearchProperty>,
}

impl SearchHit {
    fn rank(&self) -> Rank {
        Rank {
            updated_at: Reverse(self.item.updated_at),
            kind: self.item.details.kind(),
            id: self.item.id,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
pub(crate) struct Rank {
    pub updated_at: Reverse<DateTime<Utc>>,
    pub kind: Kind,
    pub id: Uuid,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Position {
    pub starts: Starts,
    pub within: Option<WithinWindow>,
}

impl Default for Position {
    fn default() -> Self {
        Self {
            starts: Starts {
                items: Some(Uuid::nil()),
                messages: MessageStart::First,
                mail: MessageStart::First,
            },
            within: None,
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub(crate) struct Starts {
    /// The last scanned entity id, or None once this source is exhausted.
    pub items: Option<Uuid>,
    pub messages: MessageStart,
    pub mail: MessageStart,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum MessageStart {
    First,
    Before(MessageKey),
    Done,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Deserialize, Serialize)]
pub(crate) struct MessageKey {
    pub created_at: DateTime<Utc>,
    pub id: Uuid,
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
pub(crate) struct Bounds {
    pub item_end: Option<Uuid>,
    pub more_items: bool,
    pub message_end: Option<MessageKey>,
    pub more_messages: bool,
    pub mail_end: Option<MessageKey>,
    pub more_mail: bool,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub(crate) struct WithinWindow {
    pub bounds: Bounds,
    pub last_hit: Rank,
}

#[derive(Default)]
pub(crate) struct Window {
    pub items: Vec<ScannedItem>,
    pub bounds: Bounds,
}

#[derive(Default)]
pub(crate) struct SearchPage {
    pub hits: Vec<SearchHit>,
    pub next: Option<Position>,
}

#[derive(Debug, thiserror::Error)]
pub(crate) enum PostgresSearchError {
    #[error("search access scope is too large")]
    ScopeTooLarge,
    #[error("PostgreSQL search read failed")]
    Database(Report),
}

pub(crate) trait SearchSource: Send + Sync {
    /// Read one fixed window of authorized IDs and their current data.
    /// `within` fixes the ends of a partially emitted window on resume.
    fn window(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        query: &SearchQuery,
        starts: Starts,
        within: Option<Bounds>,
    ) -> impl Future<Output = Result<Window, PostgresSearchError>> + Send;
}

pub(crate) struct PostgresSearch<S>(pub S);

// NameSearch and ContentSearch don't page through empty windows. For a
// mail-only request, try up to 256 threads without holding a snapshot
// between windows or multiplying the cost of the other search sources.
const MAIL_WINDOWS_PER_PAGE: usize = 4;

impl<S: SearchSource> PostgresSearch<S> {
    #[tracing::instrument(skip_all, fields(search.terms = query.text.terms.len() as i64), err)]
    pub(crate) async fn search(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        mut query: SearchQuery,
        mut position: Position,
        limit: usize,
    ) -> Result<SearchPage, PostgresSearchError> {
        if query.is_empty() || limit == 0 {
            return Ok(SearchPage::default());
        }
        if !query.text.case_sensitive {
            for term in query
                .text
                .terms
                .iter_mut()
                .chain(&mut query.text.excluded_terms)
            {
                *term = term.to_lowercase();
            }
        }

        let mail_only = query.mail.is_some() && query.filters.is_empty() && query.threads.is_none();
        let windows = if mail_only { MAIL_WINDOWS_PER_PAGE } else { 1 };
        for _ in 1..windows {
            let page = self.read_page(viewer, &query, position, limit).await?;
            match page.next {
                Some(next) if page.hits.is_empty() => position = next,
                _ => return Ok(page),
            }
        }
        self.read_page(viewer, &query, position, limit).await
    }

    async fn read_page(
        &self,
        viewer: &MacroUserId<Lowercase<'_>>,
        query: &SearchQuery,
        position: Position,
        limit: usize,
    ) -> Result<SearchPage, PostgresSearchError> {
        let window = self
            .0
            .window(
                viewer,
                query,
                position.starts,
                position.within.map(|window| window.bounds),
            )
            .await?;
        // Re-read permissions and notification state on every page, but keep
        // the same window boundary until all of its ranked hits are emitted.
        // A revocation must not pull a hit from the next window past our rank key.
        let bounds = position
            .within
            .map_or(window.bounds, |within| within.bounds);
        let mut hits: Vec<_> = window
            .items
            .into_iter()
            .filter_map(|row| {
                let name_match = row.text_match(&query.text)?;
                if !query.properties.matches(&row.item, &row.properties) {
                    return None;
                }
                let hit = SearchHit {
                    item: row.item,
                    name_match,
                    body_excerpt: row.body_excerpt,
                    properties: row.properties,
                };
                position
                    .within
                    .is_none_or(|w| hit.rank() > w.last_hit)
                    .then_some(hit)
            })
            .collect();
        hits.sort_unstable_by_key(SearchHit::rank);

        let next = if hits.len() > limit {
            hits.truncate(limit);
            hits.last().map(|hit| Position {
                starts: position.starts,
                within: Some(WithinWindow {
                    bounds,
                    last_hit: hit.rank(),
                }),
            })
        } else {
            let items = bounds.item_end.filter(|_| bounds.more_items);
            let message = bounds.message_end.filter(|_| bounds.more_messages);
            let mail = bounds.mail_end.filter(|_| bounds.more_mail);
            (items.is_some() || message.is_some() || mail.is_some()).then_some(Position {
                starts: Starts {
                    items,
                    messages: message.map_or(MessageStart::Done, MessageStart::Before),
                    mail: mail.map_or(MessageStart::Done, MessageStart::Before),
                },
                within: None,
            })
        };
        Ok(SearchPage { hits, next })
    }
}
